"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { TimelineClipInspector } from './TimelineClipInspector';

type Take = { id: string; status: string; durationSec: number; shot: { id: string; stableId: string } };
type TimelineVersionSummary = { id: string; versionNo: number; createdAt: string; renders: { id: string; status: string }[] };
type Clip = {
  takeId: string;
  trimStartSec: number;
  durationSec: number;
  zoomStart?: number;
  zoomEnd?: number;
  volume?: number;
  muted?: boolean;
  volumePoints?: { atSec: number; volume: number }[];
};
type Subtitle = { startSec: number; endSec: number; text: string };
type Music = { storageKey: string; name: string; volume: number; volumePoints?: { atSec: number; volume: number }[] };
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
function clipVolumeAt(clip: Clip, atSec: number) {
  const points = [...(clip.volumePoints || [])].sort((a, b) => a.atSec - b.atSec);
  let previous = { atSec: 0, volume: clip.volume ?? 1 };
  for (const point of points) {
    if (point.atSec >= atSec) return point.atSec === previous.atSec ? point.volume : previous.volume + (point.volume - previous.volume) * (atSec - previous.atSec) / (point.atSec - previous.atSec);
    previous = point;
  }
  return previous.volume;
}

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
  const [checkedTakes, setCheckedTakes] = useState<string[]>([]);
  const [selectedVersionShot, setSelectedVersionShot] = useState('');
  const [takeVersions, setTakeVersions] = useState<Take[]>([]);
  const [timelineVersions, setTimelineVersions] = useState<TimelineVersionSummary[]>([]);
  const musicFileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const load = useCallback(async () => {
    const responses = await Promise.all(
      ["approved-takes", "timeline", "renders", "take-versions", "timeline/versions"].map((path) =>
        fetch(`/api/studio/projects/${projectId}/${path}`),
      ),
    );
    if (responses.some((response) => !response.ok))
      throw Error(
        "Không tải được timeline. Kiểm tra đăng nhập hoặc quyền dự án.",
      );
    const [available, version, jobs, allTakes, allTimelines] = (await Promise.all(
      responses.map((response) => response.json()),
    )) as [Take[], Timeline | null, Render[], Take[], TimelineVersionSummary[]];
    setTakes(available);
    setTakeVersions(allTakes);
    setTimelineVersions(allTimelines);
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
    } else {
      setTimeline(null); setClips([]); setSubtitles([]); setMusic(null); setSavedState('');
    }
  }, [projectId]);
  const refreshTakes = useCallback(async () => {
    const [response, versionsResponse] = await Promise.all([fetch(`/api/studio/projects/${projectId}/approved-takes`), fetch(`/api/studio/projects/${projectId}/take-versions`)]);
    if (!response.ok || !versionsResponse.ok) throw new Error('Không tải được các bản video');
    const list = await response.json() as Take[];
    setTakes(list);
    setTakeVersions(await versionsResponse.json());
    return list;
  }, [projectId]);
  async function deleteTimelineVersion(versionId: string) {
    if (!window.confirm('Xóa phiên bản timeline này? Bạn có thể xóa take cũ sau khi mọi timeline tham chiếu đến nó được gỡ.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/timeline/versions/${versionId}`, { method: 'DELETE' });
      const value = await response.json();
      if (!response.ok) throw new Error(value.message || `HTTP ${response.status}`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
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
  const versionShotId = selectedVersionShot || take?.shot.id || takeVersions[0]?.shot.id || '';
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
  function moveTo(index: number, target: number) {
    if (index === target || index < 0 || target < 0 || index >= clips.length || target >= clips.length) return;
    setClips(value => { const next = [...value]; const [item] = next.splice(index, 1); next.splice(target, 0, item!); return next; });
    setSelected(target);
  }
  function split() {
    if (!current || !take) return;
    const at = toSec(playhead, fps) - current.trimStartSec;
    if (at < 1 / fps || at > current.durationSec - 1 / fps) return;
    const cutVolume = clipVolumeAt(current, at);
    setClips(value => [...value.slice(0, selected), { ...current, durationSec: at, volumePoints: current.volumePoints ? [...current.volumePoints.filter(point => point.atSec < at), { atSec: at, volume: cutVolume }] : undefined }, { ...current, trimStartSec: current.trimStartSec + at, durationSec: current.durationSec - at, volumePoints: current.volumePoints ? [{ atSec: 0, volume: cutVolume }, ...current.volumePoints.filter(point => point.atSec > at).map(point => ({ ...point, atSec: point.atSec - at }))] : undefined }, ...value.slice(selected + 1)]);
    setSelected(selected + 1);
  }
  function addSubtitle() {
    if (total <= 0.1) return;
    const startSec = Math.max(0, Math.min(total - 0.1, toSec(playhead, fps)));
    setSubtitles(value => [...value, { startSec, endSec: Math.min(total, startSec + 3), text: '' }]);
  }
  async function deleteTakes() {
    if (!checkedTakes.length || !window.confirm(`Xóa ${checkedTakes.length} take đã chọn? Video đang dùng trong timeline đã lưu sẽ được bảo vệ.`)) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/takes`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ takeIds: checkedTakes }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setCheckedTakes(result.failed.map((entry: { id: string }) => entry.id));
      if (result.failed.length) setError(result.failed.map((entry: { message: string }) => entry.message).join('; '));
      await refreshTakes();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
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
              <div className="timeline-settings"><label>Âm lượng gốc {Math.round((current.muted ? 0 : current.volume ?? 1) * 100)}%<input type="range" min={0} max={2} step={0.05} value={current.volume ?? 1} disabled={current.muted} onChange={event => update(selected, { volume: Number(event.target.value) })} /></label><label><input type="checkbox" checked={!!current.muted} onChange={event => update(selected, { muted: event.target.checked })} /> Tắt tiếng clip</label></div>
              <div className="timeline-volume-points"><strong>Điểm âm lượng clip</strong><button type="button" className="outline" onClick={() => { const atSec = Math.max(0, Math.min(current.durationSec, toSec(playhead, fps) - current.trimStartSec)); update(selected, { volumePoints: [...(current.volumePoints || []).filter(point => Math.abs(point.atSec - atSec) > 1 / fps), { atSec, volume: current.volume ?? 1 }].sort((a, b) => a.atSec - b.atSec) }); }}>＋ Điểm tại frame hiện tại</button>{(current.volumePoints || []).map((point, index) => <div className="subtitle-row" key={`${point.atSec}-${index}`}><label>Giây<input type="number" min={0} max={current.durationSec} step={1 / fps} value={point.atSec} onChange={event => update(selected, { volumePoints: current.volumePoints!.map((entry, i) => i === index ? { ...entry, atSec: Number(event.target.value) } : entry) })} /></label><label>Âm lượng<input type="range" min={0} max={2} step={0.05} value={point.volume} onChange={event => update(selected, { volumePoints: current.volumePoints!.map((entry, i) => i === index ? { ...entry, volume: Number(event.target.value) } : entry) })} />{Math.round(point.volume * 100)}%</label><button type="button" aria-label="Xóa điểm âm lượng" onClick={() => update(selected, { volumePoints: current.volumePoints!.filter((_, i) => i !== index) })}>×</button></div>)}</div>
              <div className="inline-form">
                <button className="outline" type="button" onClick={split}>Cắt tại frame</button>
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
              <TimelineClipInspector projectId={projectId} takeId={current.takeId} onApproved={async id => { const list = await refreshTakes(); const newTake = list.find(item => item.id === id); update(selected, { takeId: id, trimStartSec: 0, durationSec: Math.min(current.durationSec, newTake?.durationSec || 5) }); }} />
            </>
          )}
        </div>
      </div>
      <div className="panel">
        <div className="section-head">
          <h3>Tracks</h3>
          <div className="inline-form"><button type="button" className="outline" onClick={() => musicFileRef.current?.click()}>＋ Nhạc nền</button><button type="button" className="outline" disabled={total <= 0.1} onClick={addSubtitle}>＋ Phụ đề</button><select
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
          </select></div>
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
                draggable
                onDragStart={event => event.dataTransfer.setData('text/plain', String(index))}
                onDragOver={event => event.preventDefault()}
                onDrop={event => { event.preventDefault(); moveTo(Number(event.dataTransfer.getData('text/plain')), index); }}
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
            <button type="button" className="timeline-lane-add" aria-label="Thêm nhạc nền trên track" onClick={() => musicFileRef.current?.click()}>＋</button>
            <span className="timeline-track-summary">
              {music
                ? `♫ ${music.name} · ${Math.round(music.volume * 100)}%`
                : "Chưa có nhạc nền"}
            </span>
          </div>
          <div className="timeline-lane subtitle-lane" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const source = Number(event.dataTransfer.getData('text/plain').split(':')[1]); if (!Number.isInteger(source) || !subtitles[source]) return; const rect = event.currentTarget.getBoundingClientRect(); const duration = subtitles[source]!.endSec - subtitles[source]!.startSec; const target = Math.max(0, Math.min(total - duration, ((event.clientX - rect.left) / rect.width) * total)); setSubtitles(value => value.map((entry, i) => i === source ? { ...entry, startSec: target, endSec: target + duration } : entry)); }}>
            <span className="lane-label">SUBTITLE</span>
            <button type="button" className="timeline-lane-add" aria-label="Thêm phụ đề trên track" disabled={total <= 0.1} onClick={addSubtitle}>＋</button>
            {subtitles.map((item, index) => <button type="button" key={index} className="timeline-subtitle-block" draggable onDragStart={event => event.dataTransfer.setData('text/plain', `subtitle:${index}`)} onClick={() => document.getElementById(`subtitle-${index}`)?.focus()}>{item.text || `Phụ đề ${index + 1}`} · {item.startSec.toFixed(1)}s</button>)}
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
            ref={musicFileRef}
            hidden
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
              <div className="timeline-volume-points"><strong>Điểm âm lượng nhạc nền</strong><button type="button" className="outline" onClick={() => setMusic({ ...music, volumePoints: [...(music.volumePoints || []).filter(point => Math.abs(point.atSec - toSec(playhead, fps)) > 1 / fps), { atSec: toSec(playhead, fps), volume: music.volume }].sort((a, b) => a.atSec - b.atSec) })}>＋ Điểm tại playhead</button>{(music.volumePoints || []).map((point, index) => <div key={`${point.atSec}-${index}`} className="subtitle-row"><input aria-label="Giây của điểm nhạc" type="number" min={0} max={total} step={1 / fps} value={point.atSec} onChange={event => setMusic({ ...music, volumePoints: music.volumePoints!.map((entry, i) => i === index ? { ...entry, atSec: Number(event.target.value) } : entry) })} /><input aria-label="Âm lượng tại điểm" type="range" min={0} max={2} step={0.05} value={point.volume} onChange={event => setMusic({ ...music, volumePoints: music.volumePoints!.map((entry, i) => i === index ? { ...entry, volume: Number(event.target.value) } : entry) })} /><button type="button" aria-label="Xóa điểm nhạc" onClick={() => setMusic({ ...music, volumePoints: music.volumePoints!.filter((_, i) => i !== index) })}>×</button></div>)}</div>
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
                id={`subtitle-${index}`}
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
          <button className="outline" disabled={total <= 0.1} onClick={addSubtitle}>
            ＋ Phụ đề
          </button>
        </div>
      </div>
      <div className="panel timeline-take-versions"><div className="section-head"><h3>Phiên bản video theo shot</h3><button type="button" className="outline" onClick={() => void refreshTakes()}>Tải lại</button></div><label>Shot<select value={versionShotId} onChange={event => { setSelectedVersionShot(event.target.value); setCheckedTakes([]); }}>{[...new Map(takeVersions.map(item => [item.shot.id, item.shot])).values()].map(shot => <option key={shot.id} value={shot.id}>{shot.stableId}</option>)}</select></label><p className="muted">Có thể xóa take đã duyệt hoặc từ chối nếu không còn timeline nào dùng nó. Take chờ duyệt cần được xử lý trước.</p>{takeVersions.filter(item => item.shot.id === versionShotId).map((item, index) => <label key={item.id} className="timeline-version-row"><input type="checkbox" checked={checkedTakes.includes(item.id)} onChange={event => setCheckedTakes(value => event.target.checked ? [...value, item.id] : value.filter(id => id !== item.id))} /><span>v{takeVersions.filter(candidate => candidate.shot.id === item.shot.id).length - index} · {item.status} · {item.id.slice(0, 12)} · {item.durationSec?.toFixed(1)}s {item.id === current?.takeId ? '· đang chọn' : ''}</span>{item.status === 'APPROVED' && <button type="button" className="outline" onClick={() => current ? update(selected, { takeId: item.id, trimStartSec: 0, durationSec: Math.min(current.durationSec, item.durationSec) }) : add(item.id)}>Chọn</button>}</label>)}<button type="button" className="danger-outline" disabled={busy || !checkedTakes.length} onClick={() => void deleteTakes()}>Xóa {checkedTakes.length} take đã chọn</button></div>
      <div className="panel timeline-take-versions"><h3>Phiên bản timeline</h3><p className="muted">Xóa bản dựng cũ chưa render để gỡ liên kết với take không còn dùng. Bản đã render được giữ làm lịch sử đầu vào.</p>{timelineVersions.map(version => <div className="timeline-version-row" key={version.id}><span>v{version.versionNo} · {new Date(version.createdAt).toLocaleString('vi-VN')} · {version.renders.length} render</span><button type="button" className="danger-outline" disabled={busy || version.renders.length > 0} onClick={() => void deleteTimelineVersion(version.id)}>Xóa</button></div>)}</div>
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
