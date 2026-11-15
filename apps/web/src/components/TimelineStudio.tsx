"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TimelineClipInspector } from './TimelineClipInspector';
import { readStudioJson } from '../lib/studio-json-response';
import { groupTakesByStoryOrder } from './timeline-take-order';

type Take = { id: string; status: string; durationSec: number; createdAt?: string; shot: { id: string; stableId: string; order?: number; scene?: { stableId: string; title: string; order?: number; episode: { number: number; title: string } }; frames?: { assetVersionId: string }[] } };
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
type AudioClip = Music & { startSec: number; trimStartSec: number; durationSec: number; sourceDurationSec: number };
type SharedAudio = { id: string; name: string; owner: string; durationSec: number | null; mine: boolean };
type Timeline = {
  id: string;
  versionNo: number;
  fps: number;
  aspectRatio: string;
  tracks: { clips: Clip[]; subtitles?: Subtitle[]; music?: Music | null; audioClips?: AudioClip[] };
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
function audioVolumeAt(clip: Pick<Music, 'volume' | 'volumePoints'>, atSec: number) {
  const points = [...(clip.volumePoints || [])].sort((a, b) => a.atSec - b.atSec);
  let previous = { atSec: 0, volume: clip.volume };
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
    [audioClips, setAudioClips] = useState<AudioClip[]>([]),
    [timeline, setTimeline] = useState<Timeline | null>(null),
    [renders, setRenders] = useState<Render[]>([]);
  const [fps, setFps] = useState(24),
    [ratio, setRatio] = useState("16:9"),
    [selected, setSelected] = useState(0),
    [playhead, setPlayhead] = useState(0),
    [timelinePlayhead, setTimelinePlayhead] = useState(0),
    [pixelsPerSecond, setPixelsPerSecond] = useState(48),
    [selectedAudio, setSelectedAudio] = useState<number | null>(null),
    [inspectorOpen, setInspectorOpen] = useState(false),
    [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [error, setError] = useState(""),
    [takeLoadError, setTakeLoadError] = useState(""),
    [takesLoading, setTakesLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [savedState, setSavedState] = useState("");
  const [checkedTakes, setCheckedTakes] = useState<string[]>([]);
  const [checkedImportTakes, setCheckedImportTakes] = useState<string[]>([]);
  const [showTakePicker, setShowTakePicker] = useState(false);
  const [trackSelection, setTrackSelection] = useState<string[]>([]);
  const selectionAnchor = useRef<{ kind: 'video' | 'audio' | 'subtitle'; index: number } | null>(null);
  const deleteSelectionRef = useRef<() => boolean>(() => false);
  const [sharedAudio, setSharedAudio] = useState<SharedAudio[]>([]);
  const [showSharedAudio, setShowSharedAudio] = useState(false);
  const [sharedAudioQuery, setSharedAudioQuery] = useState('');
  const [audioNotice, setAudioNotice] = useState('');
  const [subtitleNotice, setSubtitleNotice] = useState('');
  const [subtitleJobId, setSubtitleJobId] = useState<string | null>(null);
  const clipsForTranscription = useRef<Clip[]>([]);
  clipsForTranscription.current = clips;
  const [selectedVersionShot, setSelectedVersionShot] = useState('');
  const [takeVersions, setTakeVersions] = useState<Take[]>([]);
  const [timelineVersions, setTimelineVersions] = useState<TimelineVersionSummary[]>([]);
  const musicFileRef = useRef<HTMLInputElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef(new Map<number, HTMLAudioElement>());
  const previewPlaying = useRef(false);
  const changingClip = useRef(false);
  const pendingPlayElement = useRef<HTMLVideoElement | null>(null);
  const lastPreviewPaint = useRef(0);
  const loadApprovedTakes = useCallback(async () => {
    setTakesLoading(true);
    setTakeLoadError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/approved-takes`);
      const available = await readStudioJson<Take[]>(response);
      if (!Array.isArray(available)) throw new Error('Danh sách take đã duyệt không hợp lệ.');
      setTakes(available);
      return available;
    } catch (cause) {
      setTakeLoadError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally { setTakesLoading(false); }
  }, [projectId]);
  const load = useCallback(async () => {
    const read = async <T,>(path: string, optional = false) => readStudioJson<T>(await fetch(`/api/studio/projects/${projectId}/${path}`), optional);
    const approvedRequest = loadApprovedTakes().catch(() => undefined);
    const [versionResult, rendersResult, takesResult, versionsResult] = await Promise.allSettled([
      read<Timeline>('timeline', true),
      read<Render[]>('renders'),
      read<Take[]>('take-versions'),
      read<TimelineVersionSummary[]>('timeline/versions'),
    ]);
    await approvedRequest;
    if (rendersResult.status === 'fulfilled' && rendersResult.value) setRenders(rendersResult.value);
    if (takesResult.status === 'fulfilled' && takesResult.value) setTakeVersions(takesResult.value);
    if (versionsResult.status === 'fulfilled' && versionsResult.value) setTimelineVersions(versionsResult.value);
    const failures = [versionResult, rendersResult, takesResult, versionsResult].flatMap((result, index) => result.status === 'rejected' ? [`${['timeline', 'renders', 'take-versions', 'timeline/versions'][index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
    setError(failures.length ? `Một số dữ liệu timeline chưa tải được: ${failures.join('; ')}` : '');
    if (versionResult.status !== 'fulfilled') return;
    const version = versionResult.value;
    if (version) {
      setTimeline(version);
      setClips(version.tracks.clips || []);
      setSubtitles(version.tracks.subtitles || []);
      setMusic(version.tracks.music || null);
      setAudioClips(version.tracks.audioClips || []);
      setFps(version.fps);
      setRatio(version.aspectRatio);
      setSavedState(
        JSON.stringify({
          clips: version.tracks.clips || [],
          subtitles: version.tracks.subtitles || [],
          music: version.tracks.music || null,
          audioClips: version.tracks.audioClips || [],
          fps: version.fps,
          ratio: version.aspectRatio,
        }),
      );
    } else {
      setTimeline(null); setClips([]); setSubtitles([]); setMusic(null); setAudioClips([]); setSavedState('');
    }
    const stored = window.localStorage.getItem(`film-transcription:${projectId}`);
    if (stored) { setSubtitleJobId(stored); setBusy(true); setSubtitleNotice(`Đang theo dõi tác vụ nhận dạng âm thanh ${stored}.`); }
  }, [projectId, loadApprovedTakes]);
  const refreshTakes = useCallback(async () => {
    const list = await loadApprovedTakes();
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/take-versions`);
      const versions = await readStudioJson<Take[]>(response);
      if (versions) setTakeVersions(versions);
    } catch (cause) { setError(`Không tải được lịch sử phiên bản take: ${cause instanceof Error ? cause.message : String(cause)}`); }
    return list;
  }, [projectId, loadApprovedTakes]);
  async function deleteTimelineVersion(versionId: string) {
    if (!window.confirm('Xóa phiên bản timeline này? Bạn có thể xóa take cũ sau khi mọi timeline tham chiếu đến nó được gỡ.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/timeline/versions/${versionId}`, { method: 'DELETE' });
      const value = await response.json();
      if (!response.ok) throw new Error(value.message || `HTTP ${response.status}`);
      setTimelineVersions(value => value.filter(item => item.id !== versionId));
      if (timeline?.id === versionId) setTimeline(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function deleteRender(renderId: string) {
    if (!window.confirm('Xóa bản render này khỏi dữ liệu và kho video? Hành động không thể hoàn tác.')) return;
    setBusy(true); setError('');
    try {
      await readStudioJson(await fetch(`/api/studio/projects/${projectId}/renders/${renderId}`, { method: 'DELETE' }));
      setRenders(value => value.filter(item => item.id !== renderId));
      setTimelineVersions(value => value.map(version => ({ ...version, renders: version.renders.filter(render => render.id !== renderId) })));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    void load().catch((cause) => setError(String(cause)));
  }, [load]);
  useEffect(() => {
    if (!inspectorOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setInspectorOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [inspectorOpen]);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const response = await fetch(`/api/studio/projects/${projectId}/renders`);
      if (response.ok) { const next = await response.json() as Render[]; setRenders(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next); }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [projectId]);
  const { totalFrames, clipStartFrames } = useMemo(() => {
    const starts: number[] = [];
    let length = 0;
    for (const clip of clips) { starts.push(length); length += toFrame(clip.durationSec, fps); }
    return { totalFrames: length, clipStartFrames: starts };
  }, [clips, fps]);
  const total = toSec(totalFrames, fps);
  const takeById = useMemo(() => new Map(takes.map(item => [item.id, item])), [takes]);
  const takeGroups = useMemo(() => groupTakesByStoryOrder(takes), [takes]);
  const current = clips[selected],
    take = takeById.get(current?.takeId || '');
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
  const state = JSON.stringify({ clips, subtitles, music, audioClips, fps, ratio }),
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
    setTimelinePlayhead(totalFrames);
    setPlayhead(0);
  }
  function addCheckedTakes() {
    const chosen = takeGroups.flatMap(([, items]) => items).filter(item => checkedImportTakes.includes(item.id));
    if (!chosen.length) return;
    if (clips.length + chosen.length > 100) { setError('Timeline tối đa 100 clip. Hãy chọn ít take hơn.'); return; }
    setClips(value => [...value, ...chosen.map(item => ({ takeId: item.id, trimStartSec: 0, durationSec: toSec(Math.min(toFrame(item.durationSec, fps), 10 * fps), fps) }))]);
    setSelected(clips.length);
    setCheckedImportTakes([]);
    setShowTakePicker(false);
    setError('');
  }
  function selectTrack(kind: 'video' | 'audio' | 'subtitle', index: number, event: React.MouseEvent) {
    const key = `${kind}:${index}`;
    const anchor = selectionAnchor.current;
    if (event.shiftKey && anchor?.kind === kind) {
      const range = Array.from({ length: Math.abs(index - anchor.index) + 1 }, (_, i) => `${kind}:${Math.min(index, anchor.index) + i}`);
      setTrackSelection(value => [...new Set([...value, ...range])]);
    } else if (event.ctrlKey || event.metaKey) {
      setTrackSelection(value => value.includes(key) ? value.filter(item => item !== key) : [...value, key]);
      selectionAnchor.current = { kind, index };
    } else {
      setTrackSelection([key]);
      selectionAnchor.current = { kind, index };
    }
    if (kind === 'video') setSelected(index);
    if (kind === 'audio') setSelectedAudio(index);
  }
  function removeTracks(keys: string[]) {
    if (!keys.length) return false;
    const removed = new Set(keys);
    const nextClips = clips.filter((_, index) => !removed.has(`video:${index}`));
    const nextAudio = audioClips.filter((_, index) => !removed.has(`audio:${index}`));
    const nextSubtitles = subtitles.filter((_, index) => !removed.has(`subtitle:${index}`));
    if (nextClips.length !== clips.length) {
      const selectedRemoved = removed.has(`video:${selected}`);
      if (selectedRemoved) stopPreview();
      const deletedBefore = clips.slice(0, selected).reduce((sum, clip, index) => sum + (removed.has(`video:${index}`) ? toFrame(clip.durationSec, fps) : 0), 0);
      const nextIndex = Math.max(0, Math.min(selected - clips.slice(0, selected).filter((_, index) => removed.has(`video:${index}`)).length, nextClips.length - 1));
      setClips(nextClips);
      setSelected(nextIndex);
      setTimelinePlayhead(Math.max(0, Math.min(timelinePlayhead - deletedBefore, nextClips.reduce((sum, clip) => sum + toFrame(clip.durationSec, fps), 0))));
      if (selectedRemoved) setPlayhead(nextClips[nextIndex] ? toFrame(nextClips[nextIndex]!.trimStartSec, fps) : 0);
    }
    if (nextAudio.length !== audioClips.length) { setAudioClips(nextAudio); setSelectedAudio(null); }
    if (nextSubtitles.length !== subtitles.length) setSubtitles(nextSubtitles);
    setTrackSelection([]);
    selectionAnchor.current = null;
    return true;
  }
  function deleteSelectedTracks() { return removeTracks(trackSelection); }
  deleteSelectionRef.current = deleteSelectedTracks;
  useEffect(() => {
    const onDelete = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace' || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
      if (deleteSelectionRef.current()) event.preventDefault();
    };
    window.addEventListener('keydown', onDelete);
    return () => window.removeEventListener('keydown', onDelete);
  }, []);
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
    setTrackSelection([]);
  }
  function moveTo(index: number, target: number) {
    if (index === target || index < 0 || target < 0 || index >= clips.length || target >= clips.length) return;
    setClips(value => { const next = [...value]; const [item] = next.splice(index, 1); next.splice(target, 0, item!); return next; });
    setSelected(target);
    setTrackSelection([]);
  }
  function resizeAudio(index: number, edge: 'start' | 'end', originX: number) {
    const original = audioClips[index];
    if (!original) return;
    const move = (event: PointerEvent) => {
      const delta = Math.round(((event.clientX - originX) / pixelsPerSecond) * fps) / fps;
      setAudioClips(value => value.map((clip, i) => {
        if (i !== index) return clip;
        if (edge === 'start') {
          const change = Math.max(-original.trimStartSec, -original.startSec, Math.min(original.durationSec - 1 / fps, delta));
          return { ...clip, startSec: Math.max(0, original.startSec + change), trimStartSec: Math.max(0, original.trimStartSec + change), durationSec: original.durationSec - change };
        }
        return { ...clip, durationSec: Math.max(1 / fps, Math.min(original.sourceDurationSec - original.trimStartSec, total - original.startSec, original.durationSec + delta)) };
      }));
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true });
  }
  function resizeSubtitle(index: number, edge: 'start' | 'end', originX: number) {
    const original = subtitles[index];
    if (!original) return;
    const move = (event: PointerEvent) => {
      const delta = Math.round(((event.clientX - originX) / pixelsPerSecond) * fps) / fps;
      setSubtitles(value => value.map((item, i) => i !== index ? item : edge === 'start'
        ? { ...item, startSec: Math.max(0, Math.min(original.endSec - 1 / fps, original.startSec + delta)) }
        : { ...item, endSec: Math.min(total, Math.max(original.startSec + 1 / fps, original.endSec + delta)) }));
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true });
  }
  function split() {
    if (!current || !take) return;
    const at = toSec(playhead, fps) - current.trimStartSec;
    if (at < 1 / fps || at > current.durationSec - 1 / fps) return;
    const cutVolume = clipVolumeAt(current, at);
    setClips(value => [...value.slice(0, selected), { ...current, durationSec: at, volumePoints: current.volumePoints ? [...current.volumePoints.filter(point => point.atSec < at), { atSec: at, volume: cutVolume }] : undefined }, { ...current, trimStartSec: current.trimStartSec + at, durationSec: current.durationSec - at, volumePoints: current.volumePoints ? [{ atSec: 0, volume: cutVolume }, ...current.volumePoints.filter(point => point.atSec > at).map(point => ({ ...point, atSec: point.atSec - at }))] : undefined }, ...value.slice(selected + 1)]);
    setSelected(selected + 1);
    setTrackSelection([]);
  }
  function splitAudio() {
    if (selectedAudio === null) return;
    const clip = audioClips[selectedAudio];
    if (!clip) return;
    const at = toSec(timelinePlayhead, fps) - clip.startSec;
    if (at < 1 / fps || at > clip.durationSec - 1 / fps) return;
    setAudioClips(value => [...value.slice(0, selectedAudio), { ...clip, durationSec: at, volumePoints: clip.volumePoints?.filter(point => point.atSec <= at) }, { ...clip, startSec: clip.startSec + at, trimStartSec: clip.trimStartSec + at, durationSec: clip.durationSec - at, volumePoints: clip.volumePoints?.filter(point => point.atSec >= at).map(point => ({ ...point, atSec: point.atSec - at })) }, ...value.slice(selectedAudio + 1)]);
    setSelectedAudio(selectedAudio + 1);
  }
  function addSubtitle() {
    if (total <= 0.1) return;
    const startSec = Math.max(0, Math.min(total - 0.1, toSec(timelinePlayhead, fps)));
    setSubtitles(value => [...value, { startSec, endSec: Math.min(total, startSec + 3), text: '' }]);
  }
  async function generateAudioSubtitles() {
    if (!clips.length || busy) return;
    if (subtitles.length && !window.confirm('Thay các phụ đề hiện có bằng kết quả nhận dạng từ âm thanh? Hãy lưu timeline trước nếu muốn giữ bản cũ.')) return;
    setBusy(true); setError(''); setSubtitleNotice('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/timeline/audio-subtitles`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clips }) });
      const job = await readStudioJson<{ id: string }>(response);
      if (!job?.id) throw new Error('Không tạo được tác vụ nhận dạng âm thanh.');
      window.localStorage.setItem(`film-transcription:${projectId}`, job.id);
      setSubtitleJobId(job.id);
      setSubtitleNotice(`Đang nhận dạng lời thoại từ âm thanh các take đã duyệt. Tác vụ ${job.id} có trong tab Tác vụ.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  }
  useEffect(() => {
    if (!subtitleJobId) return;
    let cancelled = false, polling = false;
    const poll = async () => {
      if (polling || cancelled) return;
      polling = true;
      try {
        const response = await fetch(`/api/studio/projects/${projectId}/timeline/audio-subtitles/${subtitleJobId}`);
        const job = await readStudioJson<{ status: string; error?: string; result?: { subtitles?: Subtitle[]; silentClips?: number }; input?: { clips?: Clip[] } }>(response);
        if (cancelled || !job) return;
        if (job.status === 'READY') {
          const compare = (items: Clip[]) => JSON.stringify(items.map(({ takeId, trimStartSec, durationSec, muted, volume }) => ({ takeId, trimStartSec, durationSec, muted, volume })));
          if (compare(job.input?.clips || []) !== compare(clipsForTranscription.current)) throw new Error('Timeline đã thay đổi trong lúc nhận dạng. Kết quả chưa được áp dụng; hãy chạy lại để khớp vị trí clip.');
          const result = job.result?.subtitles || [];
          if (!result.length) throw new Error('Không tìm thấy lời thoại trong âm thanh các clip. Có thể clip không có tiếng, bị tắt tiếng hoặc Whisper chưa nhận ra lời nói.');
          setSubtitles(result);
          setSubtitleNotice(`Đã tạo ${result.length} đoạn phụ đề theo thời điểm lời nói trong âm thanh. ${job.result?.silentClips ? `${job.result.silentClips} clip không có lời thoại. ` : ''}Hãy xem trước, sửa nếu cần rồi lưu timeline.`);
          window.localStorage.removeItem(`film-transcription:${projectId}`);
          setSubtitleJobId(null); setBusy(false);
        } else if (job.status === 'FAILED') { window.localStorage.removeItem(`film-transcription:${projectId}`); throw new Error(job.error || 'Nhận dạng âm thanh thất bại. Xem chi tiết trong tab Tác vụ.'); }
      } catch (cause) { if (!cancelled) { setError(cause instanceof Error ? cause.message : String(cause)); window.localStorage.removeItem(`film-transcription:${projectId}`); setSubtitleJobId(null); setBusy(false); } }
      finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [subtitleJobId, projectId]);
  function syncAudio(atSec: number, playing: boolean) {
    const background = musicRef.current;
    if (background) {
      if (!music || !playing || atSec >= total || (Number.isFinite(background.duration) && atSec >= background.duration)) background.pause();
      else {
        if (Math.abs(background.currentTime - atSec) > 0.25) background.currentTime = atSec;
        background.volume = Math.max(0, Math.min(1, audioVolumeAt(music, atSec)));
        if (background.paused) void background.play().catch(() => undefined);
      }
    }
    audioClips.forEach((clip, index) => {
      const element = audioRefs.current.get(index);
      if (!element) return;
      const offset = atSec - clip.startSec;
      if (offset < 0 || offset >= clip.durationSec || !playing) { element.pause(); return; }
      const sourceTime = clip.trimStartSec + offset;
      if (Math.abs(element.currentTime - sourceTime) > 0.25) element.currentTime = sourceTime;
      element.volume = Math.max(0, Math.min(1, audioVolumeAt(clip, offset)));
      if (element.paused) void element.play().catch(() => undefined);
    });
  }
  function stopPreview() {
    previewPlaying.current = false;
    changingClip.current = false;
    setIsPreviewPlaying(false);
    videoRef.current?.pause();
    syncAudio(toSec(timelinePlayhead, fps), false);
  }
  function startPreviewFromBeginning() {
    if (!clips.length) return;
    previewPlaying.current = true;
    changingClip.current = true;
    setIsPreviewPlaying(true);
    setSelected(0);
    setPlayhead(toFrame(clips[0]!.trimStartSec, fps));
    setTimelinePlayhead(0);
    if (videoRef.current && selected === 0) {
      videoRef.current.currentTime = clips[0]!.trimStartSec;
      playLoadedVideo(videoRef.current);
    }
  }
  function advancePreview() {
    if (!previewPlaying.current || changingClip.current) return;
    if (selected + 1 >= clips.length) {
      setTimelinePlayhead(totalFrames);
      stopPreview();
      return;
    }
    const next = selected + 1;
    changingClip.current = true;
    setSelected(next);
    setPlayhead(toFrame(clips[next]!.trimStartSec, fps));
    setTimelinePlayhead(clipStartFrames[next] || 0);
  }
  function playLoadedVideo(element: HTMLVideoElement) {
    if (!changingClip.current || !previewPlaying.current || pendingPlayElement.current === element) return;
    pendingPlayElement.current = element;
    void element.play().then(() => {
      if (pendingPlayElement.current === element) pendingPlayElement.current = null;
      if (videoRef.current === element) changingClip.current = false;
    }).catch(() => {
      if (pendingPlayElement.current === element) pendingPlayElement.current = null;
      if (videoRef.current !== element || !previewPlaying.current) return;
      stopPreview();
      setError('Không phát được clip xem trước. Kiểm tra tệp take và thử lại.');
    });
  }
  function seekTimeline(frame: number) {
    const target = Math.max(0, Math.min(Math.max(0, totalFrames - 1), frame));
    setTimelinePlayhead(target);
    let start = 0;
    for (let index = 0; index < clips.length; index++) {
      const length = toFrame(clips[index]!.durationSec, fps);
      if (target < start + length || index === clips.length - 1) {
        const source = toFrame(clips[index]!.trimStartSec, fps) + target - start;
        if (selected !== index && previewPlaying.current) changingClip.current = true;
        setSelected(index); setPlayhead(source);
        if (videoRef.current && selected === index) videoRef.current.currentTime = toSec(source, fps);
        syncAudio(toSec(target, fps), previewPlaying.current);
        break;
      }
      start += length;
    }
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
    const start = toFrame(current?.trimStartSec || 0, fps);
    const end = start + toFrame(current?.durationSec || 0, fps) - 1;
    const target = Math.max(
      start,
      Math.min(Math.max(start, end), frame),
    );
    setPlayhead(target);
    setTimelinePlayhead((clipStartFrames[selected] || 0) + target - toFrame(current?.trimStartSec || 0, fps));
    if (videoRef.current) videoRef.current.currentTime = toSec(target, fps);
    syncAudio(toSec((clipStartFrames[selected] || 0) + target - toFrame(current?.trimStartSec || 0, fps), fps), previewPlaying.current);
  }
  useEffect(() => {
    if (videoRef.current && current && videoRef.current.readyState >= HTMLMediaElement.HAVE_METADATA) {
      videoRef.current.currentTime = Math.max(current.trimStartSec, toSec(playhead, fps));
      if (changingClip.current && previewPlaying.current) playLoadedVideo(videoRef.current);
    }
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
            tracks: { clips, subtitles, music, audioClips },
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
      const objectUrl = URL.createObjectURL(file);
      let durationSec: number;
      try {
        durationSec = await new Promise<number>((resolve, reject) => {
          const probe = new Audio();
          probe.preload = 'metadata'; probe.src = objectUrl;
          probe.onloadedmetadata = () => resolve(probe.duration);
          probe.onerror = () => reject(new Error('Không đọc được thời lượng tệp âm thanh'));
        });
      } finally { URL.revokeObjectURL(objectUrl); }
      if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('Thời lượng nhạc không hợp lệ');
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(
        `/api/studio/projects/${projectId}/timeline/music`,
        { method: "POST", body },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.message || "Không thể tải nhạc nền");
      const startSec = Math.min(toSec(timelinePlayhead, fps), Math.max(0, total - 0.04));
      setAudioClips(value => [...value, { ...result, startSec, trimStartSec: 0, durationSec: Math.min(durationSec, total - startSec), sourceDurationSec: durationSec }]);
      setMusic(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function loadSharedAudio(query = sharedAudioQuery) {
    setError('');
    try { const response = await fetch(`/api/studio/shared-library?kind=AUDIO&q=${encodeURIComponent(query)}`); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setSharedAudio(result); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  async function importSharedAudio(item: SharedAudio) {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/shared-library/import/${item.id}`, { method: 'POST' });
      const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      const duration = Number(result.sourceDurationSec);
      const startSec = Math.min(toSec(timelinePlayhead, fps), Math.max(0, total - 1 / fps));
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('Tệp thư viện không có thời lượng hợp lệ');
      setAudioClips(value => [...value, { storageKey: result.storageKey, name: result.name, volume: result.volume, startSec, trimStartSec: 0, sourceDurationSec: duration, durationSec: Math.min(duration, total - startSec) }]);
      setMusic(null); setAudioNotice(`Đã thêm ${item.name} vào track âm thanh.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function publishSelectedAudio() {
    if (selectedAudio === null || !audioClips[selectedAudio] || !window.confirm('Chia sẻ tệp nhạc này cho mọi tài khoản Film Studio?')) return;
    const clip = audioClips[selectedAudio]!;
    setBusy(true); setError('');
    try { const response = await fetch(`/api/studio/projects/${projectId}/shared-library/audio`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ storageKey: clip.storageKey, name: clip.name, durationSec: clip.sourceDurationSec }) }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setAudioNotice(`Đã chia sẻ ${clip.name} vào thư viện âm thanh.`); if (showSharedAudio) await loadSharedAudio(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function unpublishAudio(item: SharedAudio) {
    if (!window.confirm(`Gỡ ${item.name} khỏi thư viện âm thanh? Các dự án đã dùng vẫn giữ bản sao.`)) return;
    setBusy(true); setError('');
    try { const response = await fetch(`/api/studio/shared-library/${item.id}`, { method: 'DELETE' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setAudioNotice('Đã gỡ chia sẻ âm thanh.'); await loadSharedAudio(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function exportLocalTrim() {
    const element = videoRef.current as (HTMLVideoElement & { captureStream?: () => MediaStream }) | null;
    if (!current || !element?.captureStream || typeof MediaRecorder === 'undefined') { setError('Trình duyệt này chưa hỗ trợ tạo clip tạm từ preview. Bạn vẫn có thể lưu điểm cắt và render trên server.'); return; }
    setBusy(true); setError('');
    try {
      element.pause();
      if (Math.abs(element.currentTime - current.trimStartSec) > 0.03) {
        const seeking = new Promise<void>(resolve => element.addEventListener('seeked', () => resolve(), { once: true }));
        element.currentTime = current.trimStartSec; await seeking;
      }
      const stream = element.captureStream();
      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(value => MediaRecorder.isTypeSupported(value));
      if (!mimeType) throw new Error('Trình duyệt không hỗ trợ ghi WebM');
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve, reject) => { recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error('Không ghi được clip tạm')); });
      recorder.start(); await element.play();
      await new Promise<void>(resolve => {
        const done = () => { element.removeEventListener('timeupdate', check); window.clearTimeout(timer); resolve(); };
        const check = () => { if (element.currentTime >= current.trimStartSec + current.durationSec) done(); };
        const timer = window.setTimeout(done, (current.durationSec + 5) * 1000);
        element.addEventListener('timeupdate', check);
      });
      recorder.stop(); element.pause(); await stopped;
      stream.getTracks().forEach(track => track.stop());
      const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      const link = document.createElement('a'); link.href = url; link.download = `film-${take?.shot.stableId || 'clip'}-${selected + 1}.webm`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function exportLocalAudioTrim() {
    const audioIndex = selectedAudio;
    const clip = audioIndex === null ? null : audioClips[audioIndex];
    const element = audioIndex === null ? null : audioRefs.current.get(audioIndex) as (HTMLAudioElement & { captureStream?: () => MediaStream }) | undefined;
    if (!clip || !element?.captureStream || typeof MediaRecorder === 'undefined') { setError('Trình duyệt này chưa hỗ trợ lưu đoạn nhạc cắt tạm. Điểm cắt vẫn được lưu cho bước render.'); return; }
    setBusy(true); setError('');
    try {
      element.pause();
      if (Math.abs(element.currentTime - clip.trimStartSec) > 0.03) {
        const seeking = new Promise<void>(resolve => element.addEventListener('seeked', () => resolve(), { once: true }));
        element.currentTime = clip.trimStartSec; await seeking;
      }
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(value => MediaRecorder.isTypeSupported(value));
      if (!mimeType) throw new Error('Trình duyệt không hỗ trợ ghi âm thanh tạm');
      const stream = element.captureStream(), recorder = new MediaRecorder(stream, { mimeType }), chunks: BlobPart[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve, reject) => { recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error('Không ghi được âm thanh tạm')); });
      recorder.start(); await element.play();
      await new Promise<void>(resolve => {
        const done = () => { element.removeEventListener('timeupdate', check); window.clearTimeout(timer); resolve(); };
        const check = () => { if (element.currentTime >= clip.trimStartSec + clip.durationSec) done(); };
        const timer = window.setTimeout(done, (clip.durationSec + 5) * 1000);
        element.addEventListener('timeupdate', check);
      });
      recorder.stop(); element.pause(); await stopped; stream.getTracks().forEach(track => track.stop());
      const url = URL.createObjectURL(new Blob(chunks, { type: mimeType }));
      const link = document.createElement('a'); link.href = url; link.download = `film-audio-${audioIndex! + 1}.${mimeType.includes('ogg') ? 'ogg' : 'webm'}`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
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
          <h3>Preview timeline</h3>
          {current ? (
            <>
              <div className="timeline-video-frame" style={{ aspectRatio: ratio === '9:16' ? '9 / 16' : '16 / 9', maxWidth: ratio === '9:16' ? 236 : '100%' }}>
                <video
                  ref={videoRef}
                  playsInline
                  style={{ transform: `scale(${previewZoom})` }}
                  src={`/api/studio/takes/${current.takeId}/media`}
                  onLoadedMetadata={event => { const element = event.currentTarget; if (element !== videoRef.current) return; element.currentTime = Math.max(current.trimStartSec, toSec(playhead, fps)); element.muted = !!current.muted; element.volume = Math.max(0, Math.min(1, clipVolumeAt(current, toSec(playhead, fps) - current.trimStartSec))); playLoadedVideo(element); }}
                  onPlay={event => { if (event.currentTarget !== videoRef.current) return; if (!previewPlaying.current) { event.currentTarget.pause(); return; } setIsPreviewPlaying(true); syncAudio(toSec(timelinePlayhead, fps), true); }}
                  onPause={event => { if (event.currentTarget !== videoRef.current || !previewPlaying.current || changingClip.current) return; if (event.currentTarget.ended || event.currentTarget.currentTime >= current.trimStartSec + current.durationSec - 1 / (2 * fps)) advancePreview(); else stopPreview(); }}
                  onTimeUpdate={(event) => {
                    if (event.currentTarget !== videoRef.current) return;
                    const frame = toFrame(Math.min(event.currentTarget.currentTime, current.trimStartSec + current.durationSec), fps);
                    event.currentTarget.muted = !!current.muted;
                    event.currentTarget.volume = Math.max(0, Math.min(1, clipVolumeAt(current, event.currentTarget.currentTime - current.trimStartSec)));
                    const globalFrame = (clipStartFrames[selected] || 0) + frame - toFrame(current.trimStartSec, fps);
                    if (performance.now() - lastPreviewPaint.current > 180 || globalFrame >= totalFrames - 1) {
                      lastPreviewPaint.current = performance.now();
                      setPlayhead(frame);
                      setTimelinePlayhead(globalFrame);
                    }
                    syncAudio(toSec(globalFrame, fps), !event.currentTarget.paused);
                    if (previewPlaying.current && event.currentTarget.currentTime >= current.trimStartSec + current.durationSec - 1 / (2 * fps)) advancePreview();
                  }}
                  onEnded={event => { if (event.currentTarget === videoRef.current) advancePreview(); }}
                  onError={event => { if (event.currentTarget === videoRef.current) { stopPreview(); setError('Không tải được video take trong timeline. Kiểm tra tệp và thử lại.'); } }}
                />
                {subtitles.filter(item => item.startSec <= toSec(timelinePlayhead, fps) && item.endSec > toSec(timelinePlayhead, fps)).slice(-1).map((item, index) => <div key={index} className="timeline-preview-subtitle">{item.text}</div>)}
              </div>
              <div className="frame-controls">
                <button onClick={() => seek(playhead - 1)}>← Frame</button>
                <button type="button" onClick={() => isPreviewPlaying ? stopPreview() : startPreviewFromBeginning()}>
                  {isPreviewPlaying ? '⏸ Tạm dừng' : '▶ Phát từ đầu'}
                </button>
                <span>
                  Frame {timelinePlayhead} · {toSec(timelinePlayhead, fps).toFixed(2)}s · zoom{" "}
                  {previewZoom.toFixed(2)}×
                </span>
                <button onClick={() => seek(playhead + 1)}>Frame →</button>
              </div>
              <input
                className="frame-scrubber"
                type="range"
                min={0}
                max={Math.max(0, totalFrames - 1)}
                value={Math.max(0, Math.min(totalFrames - 1, timelinePlayhead))}
                onChange={(event) => seekTimeline(Number(event.target.value))}
                aria-label="Playhead toàn timeline; kéo để xem và cắt"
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
                    removeTracks([`video:${selected}`]);
                  }}
                >
                  Xóa clip
                </button>
              </div>
              <button type="button" className="outline" onClick={() => setInspectorOpen(true)}>Mở gói prompt và ảnh</button>
              <button type="button" className="outline" disabled={busy} onClick={() => void exportLocalTrim()}>Lưu clip cắt tạm trên máy</button>
            </>
          )}
        </div>
      </div>
      <div className="panel">
        <div className="section-head">
          <h3>Tracks</h3>
          <div className="inline-form"><button type="button" className="outline" disabled={total <= 0.1} onClick={() => musicFileRef.current?.click()}>＋ Nhạc nền</button><button type="button" className="outline" disabled={total <= 0.1} onClick={addSubtitle}>＋ Phụ đề</button><select
            className="timeline-take-select"
            aria-label="Thêm take đã duyệt"
            defaultValue=""
            disabled={takesLoading || !takes.length}
            onChange={(event) => {
              add(event.target.value);
              event.target.value = "";
            }}
          >
            <option value="">＋ Take đã duyệt ({takes.length})…</option>
            {takeGroups.map(([episode, items]) => <optgroup key={episode} label={episode ? `Tập ${episode} · ${items.length} take` : `Chưa rõ tập · ${items.length} take`}>
              {items.map(item => <option key={item.id} value={item.id}>{item.shot.scene?.stableId || 'Cảnh'} · {item.shot.stableId} · {item.durationSec?.toFixed(1)}s · {item.id.slice(-6)}</option>)}
            </optgroup>)}
          </select><button type="button" className="outline" onClick={() => setShowTakePicker(value => !value)} disabled={takesLoading || !takes.length}>Chọn nhiều take</button><button type="button" className="outline" disabled={takesLoading} onClick={() => void refreshTakes().catch(() => undefined)}>{takesLoading ? 'Đang tải…' : 'Tải lại take'}</button></div>
        </div>
        {showTakePicker && <div className="timeline-take-picker"><div className="inline-form"><button type="button" className="outline" onClick={() => setCheckedImportTakes(takes.map(item => item.id))}>Chọn tất cả ({takes.length})</button><button type="button" className="outline" onClick={() => setCheckedImportTakes([])}>Bỏ chọn</button><button type="button" className="primary" disabled={!checkedImportTakes.length || clips.length + checkedImportTakes.length > 100} onClick={addCheckedTakes}>Thêm {checkedImportTakes.length} take vào timeline</button></div><div className="timeline-take-picker-list">{takeGroups.flatMap(([, items]) => items).map(item => <label key={item.id}><input type="checkbox" checked={checkedImportTakes.includes(item.id)} onChange={event => setCheckedImportTakes(value => event.target.checked ? [...value, item.id] : value.filter(id => id !== item.id))} /><span>{item.shot.stableId} · {item.durationSec.toFixed(1)}s</span></label>)}</div></div>}
        {takeLoadError ? <p className="error" role="alert">Không tải được take đã duyệt: {takeLoadError}</p> : !takesLoading && !takes.length ? <p className="muted" role="status">Dự án này chưa có take trạng thái APPROVED. Kiểm tra take đã duyệt trong Script Studio hoặc bấm “Tải lại take”.</p> : null}
        <label className="timeline-zoom-control">Tỷ lệ thời gian <input type="range" min={12} max={160} step={4} value={pixelsPerSecond} onChange={event => setPixelsPerSecond(Number(event.target.value))} />{pixelsPerSecond} px/giây</label>
        <div className="inline-form timeline-selection-actions"><span>{trackSelection.length ? `Đã chọn ${trackSelection.length} mục trên track` : 'Bấm clip để chọn; Ctrl/Cmd hoặc Shift để chọn nhiều'}</span><button type="button" className="danger-outline" disabled={!trackSelection.length} onClick={deleteSelectedTracks}>Xóa mục đã chọn</button></div>
        <div className="timeline-scroll" aria-label="Các track dựng phim">
          <div className="timeline-ruler timeline-track-row" style={{ width: Math.max(600, total * pixelsPerSecond + 68) }}><span className="lane-label">GIÂY</span><div className="timeline-track-content" style={{ width: Math.max(532, total * pixelsPerSecond) }} onClick={event => seekTimeline(toFrame((event.clientX - event.currentTarget.getBoundingClientRect().left) / pixelsPerSecond, fps))}>{Array.from({ length: Math.floor(total / (pixelsPerSecond >= 80 ? 1 : pixelsPerSecond >= 32 ? 5 : 10)) + 1 }, (_, i) => { const second = i * (pixelsPerSecond >= 80 ? 1 : pixelsPerSecond >= 32 ? 5 : 10); return <span key={second} style={{ left: second * pixelsPerSecond }}>{second}s</span>; })}<i className="timeline-playhead" style={{ left: toSec(timelinePlayhead, fps) * pixelsPerSecond }} /></div></div>
          <div className="timeline-lane timeline-track-row" style={{ width: Math.max(600, total * pixelsPerSecond + 68) }}><span className="lane-label">VIDEO</span><div className="timeline-track-content" style={{ width: Math.max(532, total * pixelsPerSecond) }}>
            {clips.map((clip, index) => { const item = takeById.get(clip.takeId); const frameId = item?.shot.frames?.[0]?.assetVersionId; return <button key={`${clip.takeId}-${index}`} type="button" aria-pressed={trackSelection.includes(`video:${index}`)} className={`timeline-block ${index === selected || trackSelection.includes(`video:${index}`) ? 'active' : ''}`} draggable onDragStart={event => event.dataTransfer.setData('text/plain', `video:${index}`)} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); moveTo(Number(event.dataTransfer.getData('text/plain').split(':')[1]), index); }} style={{ left: toSec(clipStartFrames[index] || 0, fps) * pixelsPerSecond, width: Math.max(1, clip.durationSec * pixelsPerSecond) }} onClick={event => { selectTrack('video', index, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) seekTimeline(clipStartFrames[index] || 0); }}>{frameId && <img src={`/api/studio/assets/versions/${frameId}/media?size=thumb`} alt="" loading="lazy" />}<span>{item?.shot.stableId || 'Take'}<small>{clip.durationSec.toFixed(2)}s</small></span></button>; })}
            <i className="timeline-playhead" style={{ left: toSec(timelinePlayhead, fps) * pixelsPerSecond }} />
          </div></div>
          <div className="timeline-lane audio-lane timeline-track-row" style={{ width: Math.max(600, total * pixelsPerSecond + 68) }}><span className="lane-label">AUDIO</span><div className="timeline-track-content" style={{ width: Math.max(532, total * pixelsPerSecond) }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const [kind, raw] = event.dataTransfer.getData('text/plain').split(':'); const index = Number(raw); if (kind !== 'audio' || !audioClips[index]) return; const rect = event.currentTarget.getBoundingClientRect(); const startSec = Math.round(Math.max(0, Math.min(total - audioClips[index]!.durationSec, (event.clientX - rect.left) / pixelsPerSecond)) * fps) / fps; setAudioClips(value => value.map((clip, i) => i === index ? { ...clip, startSec } : clip)); }}>
            {music && <span className="timeline-audio-block legacy" style={{ left: 0, width: total * pixelsPerSecond }}>♫ {music.name} · nhạc nền cũ</span>}
            {audioClips.map((clip, index) => <div key={`${clip.storageKey}-${index}`} tabIndex={0} role="group" aria-label={`Đoạn âm thanh ${clip.name}`} className={`timeline-audio-block ${selectedAudio === index || trackSelection.includes(`audio:${index}`) ? 'active' : ''}`} draggable onDragStart={event => event.dataTransfer.setData('text/plain', `audio:${index}`)} onClick={event => { event.currentTarget.focus(); selectTrack('audio', index, event); }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setTrackSelection([`audio:${index}`]); setSelectedAudio(index); } }} style={{ left: clip.startSec * pixelsPerSecond, width: Math.max(1, clip.durationSec * pixelsPerSecond) }} title={`${clip.name} · ${clip.durationSec.toFixed(1)}s`}><button className="timeline-trim-handle" type="button" aria-label={`Rút đầu ${clip.name}`} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); resizeAudio(index, 'start', event.clientX); }} /><span>♫ {clip.name}<small>{clip.durationSec.toFixed(1)}s</small></span><button className="timeline-trim-handle" type="button" aria-label={`Rút cuối ${clip.name}`} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); resizeAudio(index, 'end', event.clientX); }} /></div>)}
            <i className="timeline-playhead" style={{ left: toSec(timelinePlayhead, fps) * pixelsPerSecond }} />
          </div></div>
          <div className="timeline-lane subtitle-lane timeline-track-row" style={{ width: Math.max(600, total * pixelsPerSecond + 68) }}><span className="lane-label">PHỤ ĐỀ</span><div className="timeline-track-content" style={{ width: Math.max(532, total * pixelsPerSecond) }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const [kind, raw] = event.dataTransfer.getData('text/plain').split(':'); const index = Number(raw); if (kind !== 'subtitle' || !subtitles[index]) return; const rect = event.currentTarget.getBoundingClientRect(); const duration = subtitles[index]!.endSec - subtitles[index]!.startSec; const startSec = Math.round(Math.max(0, Math.min(total - duration, (event.clientX - rect.left) / pixelsPerSecond)) * fps) / fps; setSubtitles(value => value.map((entry, i) => i === index ? { ...entry, startSec, endSec: startSec + duration } : entry)); }}>
            {subtitles.map((item, index) => <div key={index} className={`timeline-subtitle-block ${trackSelection.includes(`subtitle:${index}`) ? 'active' : ''}`} draggable onDragStart={event => event.dataTransfer.setData('text/plain', `subtitle:${index}`)} style={{ left: item.startSec * pixelsPerSecond, width: Math.max(1, (item.endSec - item.startSec) * pixelsPerSecond) }}><button className="timeline-trim-handle" type="button" aria-label={`Kéo đầu phụ đề ${index + 1}`} onPointerDown={event => { event.preventDefault(); resizeSubtitle(index, 'start', event.clientX); }} /><button className="timeline-subtitle-label" type="button" onClick={event => selectTrack('subtitle', index, event)} onDoubleClick={() => document.getElementById(`subtitle-${index}`)?.focus()}>{item.text || `Phụ đề ${index + 1}`}</button><button className="timeline-trim-handle" type="button" aria-label={`Kéo cuối phụ đề ${index + 1}`} onPointerDown={event => { event.preventDefault(); resizeSubtitle(index, 'end', event.clientX); }} /></div>)}
            <i className="timeline-playhead" style={{ left: toSec(timelinePlayhead, fps) * pixelsPerSecond }} />
          </div></div>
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
          <button type="button" className="outline" onClick={() => { setShowSharedAudio(value => !value); if (!showSharedAudio) void loadSharedAudio(''); }}>Thư viện âm thanh dùng chung</button>
          {showSharedAudio && <div className="shared-audio-panel"><form className="inline-form" onSubmit={event => { event.preventDefault(); void loadSharedAudio(); }}><input type="search" value={sharedAudioQuery} onChange={event => setSharedAudioQuery(event.target.value)} placeholder="Tìm nhạc nền" aria-label="Tìm âm thanh dùng chung" /><button className="outline" type="submit">Tìm</button></form>{sharedAudio.map(item => <div key={item.id} className="shared-audio-row"><div><strong>{item.name}</strong><small>{item.owner} · {item.durationSec?.toFixed(1) || '?'}s</small></div><audio controls preload="none" src={`/api/studio/shared-library/${item.id}/files/0/media`} /><button type="button" className="outline" disabled={busy || total <= 0.1} onClick={() => void importSharedAudio(item)}>Thêm vào track</button>{item.mine && <button type="button" className="danger-outline" disabled={busy} onClick={() => void unpublishAudio(item)}>Gỡ chia sẻ</button>}</div>)}{!sharedAudio.length && <p className="muted">Chưa có âm thanh phù hợp.</p>}</div>}
          <input
            ref={musicFileRef}
            hidden
            type="file"
            accept=".mp3,.wav,.m4a,.aac,audio/*"
            disabled={busy || total <= 0.1}
            aria-label="Tải nhạc nền"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadMusic(file);
            }}
          />
          {audioClips.map((clip, index) => <audio key={`${clip.storageKey}-${index}`} ref={node => { if (node) audioRefs.current.set(index, node); else audioRefs.current.delete(index); }} preload="metadata" src={`/api/studio/projects/${projectId}/timeline/music?key=${encodeURIComponent(clip.storageKey)}`} hidden />)}
          {selectedAudio !== null && audioClips[selectedAudio] && <div className="timeline-audio-editor"><strong>{audioClips[selectedAudio]!.name}</strong><div className="timeline-settings"><label>Vị trí (giây)<input type="number" min={0} max={total - audioClips[selectedAudio]!.durationSec} step={1 / fps} value={audioClips[selectedAudio]!.startSec} onChange={event => setAudioClips(value => value.map((clip, i) => i === selectedAudio ? { ...clip, startSec: Number(event.target.value) } : clip))} /></label><label>Đầu tệp (giây)<input type="number" min={0} max={audioClips[selectedAudio]!.sourceDurationSec - audioClips[selectedAudio]!.durationSec} step={1 / fps} value={audioClips[selectedAudio]!.trimStartSec} onChange={event => setAudioClips(value => value.map((clip, i) => i === selectedAudio ? { ...clip, trimStartSec: Number(event.target.value) } : clip))} /></label><label>Độ dài (giây)<input type="number" min={1 / fps} max={Math.min(total - audioClips[selectedAudio]!.startSec, audioClips[selectedAudio]!.sourceDurationSec - audioClips[selectedAudio]!.trimStartSec)} step={1 / fps} value={audioClips[selectedAudio]!.durationSec} onChange={event => setAudioClips(value => value.map((clip, i) => i === selectedAudio ? { ...clip, durationSec: Number(event.target.value) } : clip))} /></label><label>Âm lượng {Math.round(audioClips[selectedAudio]!.volume * 100)}%<input type="range" min={0} max={1} step={0.05} value={audioClips[selectedAudio]!.volume} onChange={event => setAudioClips(value => value.map((clip, i) => i === selectedAudio ? { ...clip, volume: Number(event.target.value) } : clip))} /></label></div><div className="inline-form"><button type="button" className="outline" onClick={splitAudio}>Cắt nhạc tại playhead</button><button type="button" className="outline" disabled={busy} onClick={() => void exportLocalAudioTrim()}>Lưu đoạn cắt trên máy</button><button type="button" className="outline" disabled={audioClips[selectedAudio]!.startSec + 2 * audioClips[selectedAudio]!.durationSec > total} onClick={() => { const copy = audioClips[selectedAudio]!; setAudioClips(value => [...value, { ...copy, startSec: copy.startSec + copy.durationSec }]); setSelectedAudio(audioClips.length); }}>Nhân bản đoạn nhạc</button><button type="button" className="outline" disabled={busy} onClick={() => void publishSelectedAudio()}>Chia sẻ âm thanh</button><button type="button" className="danger-outline" onClick={() => { setAudioClips(value => value.filter((_, i) => i !== selectedAudio)); setSelectedAudio(null); }}>Bỏ đoạn nhạc</button></div><div className="timeline-volume-points"><strong>Điểm âm lượng đoạn nhạc</strong><button type="button" className="outline" onClick={() => { const clip = audioClips[selectedAudio]!; const atSec = Math.max(0, Math.min(clip.durationSec, toSec(timelinePlayhead, fps) - clip.startSec)); setAudioClips(value => value.map((entry, i) => i === selectedAudio ? { ...entry, volumePoints: [...(entry.volumePoints || []).filter(point => Math.abs(point.atSec - atSec) > 1 / fps), { atSec, volume: entry.volume }].sort((a, b) => a.atSec - b.atSec) } : entry)); }}>＋ Điểm tại playhead</button>{(audioClips[selectedAudio]!.volumePoints || []).map((point, index) => <div key={`${point.atSec}-${index}`} className="subtitle-row"><input aria-label="Giây của điểm âm lượng" type="number" min={0} max={audioClips[selectedAudio]!.durationSec} step={1 / fps} value={point.atSec} onChange={event => setAudioClips(value => value.map((entry, i) => i === selectedAudio ? { ...entry, volumePoints: entry.volumePoints!.map((item, p) => p === index ? { ...item, atSec: Number(event.target.value) } : item) } : entry))} /><input aria-label="Âm lượng tại điểm" type="range" min={0} max={1} step={0.05} value={point.volume} onChange={event => setAudioClips(value => value.map((entry, i) => i === selectedAudio ? { ...entry, volumePoints: entry.volumePoints!.map((item, p) => p === index ? { ...item, volume: Number(event.target.value) } : item) } : entry))} /><button type="button" aria-label="Xóa điểm âm lượng" onClick={() => setAudioClips(value => value.map((entry, i) => i === selectedAudio ? { ...entry, volumePoints: entry.volumePoints!.filter((_, p) => p !== index) } : entry))}>×</button></div>)}</div></div>}
          {audioNotice && <p role="status">{audioNotice}</p>}
          {music && (
            <>
              <audio
                ref={musicRef}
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
          <p className="muted">Phụ đề hiển thị trong preview và được gắn trực tiếp vào MP4; tệp SRT vẫn có thể tải riêng.</p>
          <div className="inline-form"><button type="button" className="outline" disabled={!clips.length || busy} onClick={() => void generateAudioSubtitles()}>{subtitleJobId ? 'Đang nhận dạng âm thanh…' : 'Tạo phụ đề từ âm thanh (Whisper)'}</button><span className="muted">Lấy lời nói và thời điểm từ âm thanh clip đã duyệt. Mỗi đoạn tối đa 2 dòng, mỗi dòng 4–5 từ; kết thúc sau lời thoại 0,2 giây hoặc khi đoạn tiếp theo bắt đầu.</span></div>
          {subtitleNotice && <p role="status" className="muted">{subtitleNotice}</p>}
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
              <textarea
                aria-label="Nội dung"
                id={`subtitle-${index}`}
                value={item.text}
                maxLength={500}
                rows={2}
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
      {inspectorOpen && current && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setInspectorOpen(false); }}><div className="panel timeline-prompt-dialog" role="dialog" aria-modal="true" aria-label="Gói prompt và ảnh của clip"><div className="section-head"><h3>Gói prompt và ảnh</h3><button type="button" className="outline" autoFocus onClick={() => setInspectorOpen(false)}>Đóng</button></div><TimelineClipInspector projectId={projectId} takeId={current.takeId} onApproved={async id => { const list = await refreshTakes(); const newTake = list.find(item => item.id === id); update(selected, { takeId: id, trimStartSec: 0, durationSec: Math.min(current.durationSec, newTake?.durationSec || 5) }); setInspectorOpen(false); }} /></div></div>}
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
              <button type="button" className="danger-outline" disabled={busy || ['QUEUED', 'PROCESSING'].includes(item.status)} onClick={() => void deleteRender(item.id)}>Xóa render</button>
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
