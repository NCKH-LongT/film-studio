"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Take = { id: string; durationSec: number; shot: { stableId: string } };
type Clip = {
  takeId: string;
  trimStartSec: number;
  durationSec: number;
  zoomStart?: number;
  zoomEnd?: number;
};
type Subtitle = { startSec: number; endSec: number; text: string };
type Music = { storageKey: string; name: string; volume: number };
type Timeline = {
  id: string;
  versionNo: number;
  fps: number;
  aspectRatio: string;
  tracks: { clips: Clip[]; subtitles?: Subtitle[]; music?: Music | null };
};
type Render = {
  id: string;
  status: string;
  error?: string;
  durationSec?: number;
  subtitleKey?: string;
};
const toFrame = (value: number, fps: number) => Math.round(value * fps);
const toSec = (value: number, fps: number) => value / fps;

export function TimelineStudio({ projectId }: { projectId: string }) {
  const [takes, setTakes] = useState<Take[]>([]),
    [clips, setClips] = useState<Clip[]>([]),
    [subtitles, setSubtitles] = useState<Subtitle[]>([]);
  const [music, setMusic] = useState<Music | null>(null),
    [timeline, setTimeline] = useState<Timeline | null>(null),
    [renders, setRenders] = useState<Render[]>([]);
  const [fps, setFps] = useState(24),
    [ratio, setRatio] = useState("16:9"),
    [selected, setSelected] = useState(0),
    [playhead, setPlayhead] = useState(0);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [savedState, setSavedState] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const load = useCallback(async () => {
    const responses = await Promise.all(
      ["approved-takes", "timeline", "renders"].map((path) =>
        fetch(`/api/studio/projects/${projectId}/${path}`),
      ),
    );
    if (responses.some((response) => !response.ok))
      throw Error(
        "Không tải được timeline. Kiểm tra đăng nhập hoặc quyền dự án.",
      );
    const [available, version, jobs] = (await Promise.all(
      responses.map((response) => response.json()),
    )) as [Take[], Timeline | null, Render[]];
    setTakes(available);
    setRenders(jobs);
    if (version) {
      setTimeline(version);
      setClips(version.tracks.clips || []);
      setSubtitles(version.tracks.subtitles || []);
      setMusic(version.tracks.music || null);
      setFps(version.fps);
      setRatio(version.aspectRatio);
      setSavedState(
        JSON.stringify({
          clips: version.tracks.clips || [],
          subtitles: version.tracks.subtitles || [],
          music: version.tracks.music || null,
          fps: version.fps,
          ratio: version.aspectRatio,
        }),
      );
    }
  }, [projectId]);
  useEffect(() => {
    void load().catch((cause) => setError(String(cause)));
  }, [load]);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const response = await fetch(`/api/studio/projects/${projectId}/renders`);
      if (response.ok) setRenders(await response.json());
    }, 5000);
    return () => window.clearInterval(timer);
  }, [projectId]);
  const totalFrames = clips.reduce(
      (sum, clip) => sum + toFrame(clip.durationSec, fps),
      0,
    ),
    total = toSec(totalFrames, fps);
  const current = clips[selected],
    take = takes.find((item) => item.id === current?.takeId);
  const zoomProgress = current
    ? Math.max(
        0,
        Math.min(
          1,
          (toSec(playhead, fps) - current.trimStartSec) / current.durationSec,
        ),
      )
    : 0;
  const previewZoom = current
    ? (current.zoomStart ?? 1) +
      ((current.zoomEnd ?? 1) - (current.zoomStart ?? 1)) * zoomProgress
    : 1;
  const state = JSON.stringify({ clips, subtitles, music, fps, ratio }),
    dirty = state !== savedState;
  function add(id: string) {
    const item = takes.find((candidate) => candidate.id === id);
    if (!item) return;
    setClips((value) => [
      ...value,
      {
        takeId: id,
        trimStartSec: 0,
        durationSec: toSec(
          Math.min(toFrame(item.durationSec, fps), 10 * fps),
          fps,
        ),
      },
    ]);
    setSelected(clips.length);
  }
  function update(index: number, patch: Partial<Clip>) {
    setClips((value) =>
      value.map((clip, i) => (i === index ? { ...clip, ...patch } : clip)),
    );
  }
  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= clips.length) return;
    setClips((value) => {
      const next = [...value];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    setSelected(target);
  }
  function seek(frame: number) {
    const target = Math.max(
      0,
      Math.min(toFrame(take?.durationSec || 0, fps) - 1, frame),
    );
    setPlayhead(target);
    if (videoRef.current) videoRef.current.currentTime = toSec(target, fps);
  }
  useEffect(() => {
    if (videoRef.current && current)
      videoRef.current.currentTime = current.trimStartSec;
  }, [selected, current?.takeId, current?.trimStartSec, fps]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/studio/projects/${projectId}/timeline`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tracks: { clips, subtitles, music },
            fps,
            aspectRatio: ratio,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.message || "Không thể lưu timeline");
      setTimeline(result);
      setSavedState(state);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function uploadMusic(file: File) {
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(
        `/api/studio/projects/${projectId}/timeline/music`,
        { method: "POST", body },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.message || "Không thể tải nhạc nền");
      setMusic(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function render() {
    if (!timeline || dirty) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/studio/projects/${projectId}/renders`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            timelineVersionId: timeline.id,
            idempotencyKey: crypto.randomUUID(),
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.message || "Không thể render");
      setRenders((value) => [result, ...value]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="timeline-studio">
      <div className="section-head">
        <div>
          <p className="eyebrow">POST PRODUCTION</p>
          <h2>Timeline & exports</h2>
        </div>
        <span>
          {total.toFixed(2)}s · {totalFrames} frames
        </span>
      </div>
      <div className="timeline-workspace">
        <div className="panel timeline-preview-panel">
          <h3>Preview shot</h3>
          {current ? (
            <>
              <div className="timeline-video-frame">
                <video
                  ref={videoRef}
                  key={current.takeId}
                  playsInline
                  style={{ transform: `scale(${previewZoom})` }}
                  src={`/api/studio/takes/${current.takeId}/media`}
                  onLoadedMetadata={() =>
                    seek(toFrame(current.trimStartSec, fps))
                  }
                  onTimeUpdate={(event) => {
                    const frame = toFrame(event.currentTarget.currentTime, fps);
                    setPlayhead(frame);
                    if (
                      event.currentTarget.currentTime >=
                      current.trimStartSec + current.durationSec
                    )
                      event.currentTarget.pause();
                  }}
                />
              </div>
              <div className="frame-controls">
                <button onClick={() => seek(playhead - 1)}>← Frame</button>
                <button
                  onClick={() => {
                    if (videoRef.current?.paused) void videoRef.current.play();
                    else videoRef.current?.pause();
                  }}
                >
                  ▶ / ⏸
                </button>
                <span>
                  Frame {playhead} · {toSec(playhead, fps).toFixed(2)}s · zoom{" "}
                  {previewZoom.toFixed(2)}×
                </span>
                <button onClick={() => seek(playhead + 1)}>Frame →</button>
              </div>
              <input
                className="frame-scrubber"
                type="range"
                min={0}
                max={Math.max(0, toFrame(take?.durationSec || 0, fps) - 1)}
                value={playhead}
                onChange={(event) => seek(Number(event.target.value))}
                aria-label="Chọn frame để xem"
              />
            </>
          ) : (
            <p className="muted">Thêm take đã duyệt để bắt đầu dựng.</p>
          )}
        </div>
        <div className="panel timeline-inspector">
          <h3>Thiết lập</h3>
          <div className="timeline-settings">
            <label>
              Tỷ lệ
              <select
                value={ratio}
                onChange={(event) => setRatio(event.target.value)}
              >
                <option>16:9</option>
                <option>9:16</option>
              </select>
            </label>
            <label>
              FPS
              <select
                value={fps}
                onChange={(event) => setFps(Number(event.target.value))}
              >
                <option value={24}>24</option>
                <option value={30}>30</option>
              </select>
            </label>
          </div>
          {current && (
            <>
              <h4>{take?.shot.stableId || current.takeId}</h4>
              <div className="timeline-settings">
                <label>
                  Frame bắt đầu
                  <input
                    type="number"
                    min={0}
                    max={Math.max(
                      0,
                      toFrame(
                        (take?.durationSec || 0) - current.durationSec,
                        fps,
                      ),
                    )}
                    value={toFrame(current.trimStartSec, fps)}
                    onChange={(event) =>
                      update(selected, {
                        trimStartSec: toSec(
                          Math.max(0, Number(event.target.value)),
                          fps,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  Số frame
                  <input
                    type="number"
                    min={1}
                    max={toFrame(take?.durationSec || 0, fps)}
                    value={toFrame(current.durationSec, fps)}
                    onChange={(event) =>
                      update(selected, {
                        durationSec: toSec(
                          Math.max(1, Number(event.target.value)),
                          fps,
                        ),
                      })
                    }
                  />
                </label>
              </div>
              <p className="muted">
                Cắt chính xác đến 1/{fps} giây. Không vượt quá độ dài take gốc.
              </p>
              <div className="timeline-settings">
                <label>
                  Zoom frame đầu
                  <input
                    type="number"
                    min={1}
                    max={2}
                    step={0.05}
                    value={current.zoomStart ?? 1}
                    onChange={(event) =>
                      update(selected, {
                        zoomStart: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  Zoom frame cuối
                  <input
                    type="number"
                    min={1}
                    max={2}
                    step={0.05}
                    value={current.zoomEnd ?? 1}
                    onChange={(event) =>
                      update(selected, { zoomEnd: Number(event.target.value) })
                    }
                  />
                </label>
              </div>
              <p className="muted">
                Zoom được nội suy từng frame từ đầu đến cuối clip khi render.
              </p>
              <div className="inline-form">
                <button className="outline" onClick={() => move(selected, -1)}>
                  ← Trước
                </button>
                <button className="outline" onClick={() => move(selected, 1)}>
                  Sau →
                </button>
                <button
                  className="danger-outline"
                  onClick={() => {
                    setClips((value) => value.filter((_, i) => i !== selected));
                    setSelected(Math.max(0, selected - 1));
                  }}
                >
                  Xóa clip
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="panel">
        <div className="section-head">
          <h3>Tracks</h3>
          <select
            aria-label="Thêm take đã duyệt"
            defaultValue=""
            onChange={(event) => {
              add(event.target.value);
              event.target.value = "";
            }}
          >
            <option value="">＋ Take đã duyệt…</option>
            {takes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.shot.stableId} · {item.durationSec?.toFixed(1)}s
              </option>
            ))}
          </select>
        </div>
        <div className="timeline-scroll">
          <div
            className="timeline-ruler"
            style={{ minWidth: Math.max(600, total * 48) }}
          >
            {Array.from({ length: Math.ceil(total / 5) + 1 }, (_, i) => (
              <span
                key={i}
                style={{ left: `${total ? ((i * 5) / total) * 100 : 0}%` }}
              >
                {i * 5}s
              </span>
            ))}
          </div>
          <div
            className="timeline-lane"
            style={{ minWidth: Math.max(600, total * 48) }}
          >
            <span className="lane-label">VIDEO</span>
            {clips.map((clip, index) => (
              <button
                key={`${clip.takeId}-${index}`}
                className={`timeline-block ${index === selected ? "active" : ""}`}
                style={{
                  width: `${Math.max(8, (toFrame(clip.durationSec, fps) / Math.max(1, totalFrames)) * 100)}%`,
                }}
                onClick={() => setSelected(index)}
              >
                {takes.find((item) => item.id === clip.takeId)?.shot.stableId ||
                  "Take"}
                <small>{toFrame(clip.durationSec, fps)}f</small>
              </button>
            ))}
          </div>
          <div className="timeline-lane audio-lane">
            <span className="lane-label">AUDIO</span>
            <span>
              {music
                ? `♫ ${music.name} · ${Math.round(music.volume * 100)}%`
                : "Chưa có nhạc nền"}
            </span>
          </div>
          <div className="timeline-lane subtitle-lane">
            <span className="lane-label">SUBTITLE</span>
            <span>{subtitles.length} phụ đề</span>
          </div>
        </div>
        <div className="timeline-actions">
          <button
            className="primary"
            disabled={busy || !clips.length}
            onClick={() => void save()}
          >
            Lưu timeline
          </button>
          <span>
            {dirty
              ? "Có thay đổi chưa lưu"
              : timeline
                ? `Đã lưu v${timeline.versionNo}`
                : "Chưa lưu"}
          </span>
          <button
            className="outline"
            disabled={busy || !timeline || dirty}
            onClick={() => void render()}
          >
            Render MP4 Full HD
          </button>
        </div>
      </div>
      <div className="timeline-workspace">
        <div className="panel">
          <h3>Nhạc nền</h3>
          <p className="muted">
            MP3, WAV, M4A hoặc AAC; tối đa 30 MB. Âm thanh gốc của clip vẫn được
            giữ.
          </p>
          <input
            type="file"
            accept=".mp3,.wav,.m4a,.aac,audio/*"
            disabled={busy}
            aria-label="Tải nhạc nền"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadMusic(file);
            }}
          />
          {music && (
            <>
              <audio
                className="timeline-audio-preview"
                controls
                src={`/api/studio/projects/${projectId}/timeline/music?key=${encodeURIComponent(music.storageKey)}`}
              />
              <div className="timeline-settings">
                <label>
                  Âm lượng nhạc nền {Math.round(music.volume * 100)}%
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={music.volume}
                    onChange={(event) =>
                      setMusic({ ...music, volume: Number(event.target.value) })
                    }
                  />
                </label>
                <button
                  className="danger-outline"
                  onClick={() => setMusic(null)}
                >
                  Bỏ nhạc
                </button>
              </div>
            </>
          )}
        </div>
        <div className="panel">
          <h3>Phụ đề</h3>
          <p className="muted">
            Phụ đề được xuất dưới dạng tệp SRT đi cùng MP4.
          </p>
          {subtitles.map((item, index) => (
            <div className="subtitle-row" key={index}>
              <input
                aria-label="Bắt đầu"
                type="number"
                step={1 / fps}
                value={item.startSec}
                onChange={(event) =>
                  setSubtitles((value) =>
                    value.map((entry, i) =>
                      i === index
                        ? { ...entry, startSec: Number(event.target.value) }
                        : entry,
                    ),
                  )
                }
              />
              <input
                aria-label="Kết thúc"
                type="number"
                step={1 / fps}
                value={item.endSec}
                onChange={(event) =>
                  setSubtitles((value) =>
                    value.map((entry, i) =>
                      i === index
                        ? { ...entry, endSec: Number(event.target.value) }
                        : entry,
                    ),
                  )
                }
              />
              <input
                aria-label="Nội dung"
                value={item.text}
                onChange={(event) =>
                  setSubtitles((value) =>
                    value.map((entry, i) =>
                      i === index
                        ? { ...entry, text: event.target.value }
                        : entry,
                    ),
                  )
                }
              />
              <button
                onClick={() =>
                  setSubtitles((value) => value.filter((_, i) => i !== index))
                }
              >
                ×
              </button>
            </div>
          ))}
          <button
            className="outline"
            onClick={() =>
              setSubtitles((value) => [
                ...value,
                { startSec: 0, endSec: Math.min(total, 3), text: "" },
              ])
            }
          >
            ＋ Phụ đề
          </button>
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="section-head">
        <div>
          <p className="eyebrow">DELIVERABLES</p>
          <h2>Renders</h2>
        </div>
      </div>
      {renders.length === 0 ? (
        <div className="empty">Chưa có bản render.</div>
      ) : (
        renders.map((item) => (
          <div className="panel" key={item.id}>
            <div className="batch-head">
              <strong>{item.id}</strong>
              <span>
                {item.status}{" "}
                {item.durationSec ? `· ${item.durationSec.toFixed(1)}s` : ""}
              </span>
            </div>
            {item.error && <p className="error">{item.error}</p>}
            {item.status === "READY" && (
              <>
                <video
                  className="render-preview"
                  controls
                  src={`/api/studio/renders/${item.id}/media`}
                />
                <div className="inline-form">
                  <a
                    className="outline"
                    href={`/api/studio/renders/${item.id}/media`}
                    download={`film-${item.id}.mp4`}
                  >
                    Tải MP4
                  </a>
                  {item.subtitleKey && (
                    <a
                      className="outline"
                      href={`/api/studio/renders/${item.id}/subtitles`}
                      download={`film-${item.id}.srt`}
                    >
                      Tải SRT
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        ))
      )}
    </div>
  );
}
