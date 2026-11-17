'use client';
import { useCallback, useEffect, useState } from 'react';
import { bytePlusVideoCapabilities, bytePlusVideoModels, wanVideoCapabilities, wanVideoDurationSupported, wanVideoModels, type PaidVideoOptions } from '@film/schemas';

type Pack = { prompt: string; maxPromptChars: number; provider: string; providerModel: string; durationSec: number; aspectRatio: string; submissionImageIds: string[]; availableImageIds: string[]; imageProvenance: { assetVersionId: string; fileName: string; isCurrent: boolean }[]; missingPrerequisites: string[]; automaticSubmissionAvailable: boolean; maxReferenceImages: number };
type Context = { shotId: string; stableId: string; prompt: string; provider: string | null; model: string | null; imageVersionIds: string[]; generationJobId: string | null };
type Job = { id: string; status: string; error?: string | null; result?: { takeId?: string } | null };
const endpoint = (path: string) => `/api/studio/${path}`;
async function read<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint(path), init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
  return data as T;
}
function defaults(provider: PaidVideoOptions['provider'], pack: Pack): PaidVideoOptions {
  const durationSec = Math.round(pack.durationSec);
  if (provider === 'viggle') return { provider, durationSec: Math.max(5, durationSec), resolution: '768p', aspectRatio: pack.aspectRatio as '16:9', quality: 'high', imageMode: 'references', enhance: false, watermark: false };
  if (provider === 'kling') return { provider, durationSec: Math.max(3, durationSec), resolution: '720p', audio: 'off', multiShot: false };
  if (provider === 'wan') {
    const cap = wanVideoCapabilities(pack.providerModel);
    return { provider, durationSec: wanVideoDurationSupported(pack.providerModel, durationSec) ? durationSec : cap?.durations[0] || 5, resolution: ((cap?.resolutions as readonly string[] | undefined)?.includes('720p') ? '720p' : cap?.resolutions[0] || '720p') as '480p' | '720p' | '1080p', generateAudio: cap?.audio !== 'silent', watermark: false, promptExtend: true };
  }
  return { provider, durationSec: Math.max(4, durationSec), resolution: '720p', aspectRatio: pack.aspectRatio as '16:9', generateAudio: bytePlusVideoCapabilities(pack.providerModel)?.supportsAudio ?? true, watermark: false };
}

export function TimelineClipInspector({ projectId, takeId, onApproved }: { projectId: string; takeId: string; onApproved: (takeId: string) => Promise<void> | void }) {
  const [context, setContext] = useState<Context | null>(null);
  const [pack, setPack] = useState<Pack | null>(null);
  const [provider, setProvider] = useState<PaidVideoOptions['provider']>('seedance');
  const [model, setModel] = useState('');
  const [options, setOptions] = useState<PaidVideoOptions | null>(null);
  const [prompt, setPrompt] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    setPack(null); setJob(null); setError('');
    void read<Context>(`takes/${takeId}/context`).then(value => { if (active) { setContext(value); setProvider(value.provider === 'viggle' || value.provider === 'kling' || value.provider === 'wan' ? value.provider : 'seedance'); setModel(value.model || ''); setPrompt(value.prompt); setImages(value.imageVersionIds); } }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [takeId]);
  const loadPack = useCallback(async () => {
    if (!context) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const query = new URLSearchParams({ provider });
      if ((provider === 'seedance' || provider === 'wan') && model) query.set('model', model);
      const next = await read<Pack>(`shots/${context.shotId}/production-prompt?${query}`, { method: 'POST' });
      setPack(next); setOptions(defaults(provider, next)); setPrompt(next.prompt); setImages(next.submissionImageIds); setConfirmed(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }, [context, provider, model]);
  useEffect(() => {
    if (!job || !['QUEUED', 'PROCESSING'].includes(job.status)) return;
    const timer = window.setInterval(() => {
      void read<Job[]>(`projects/${projectId}/jobs`).then(list => { const next = list.find(item => item.id === job.id); if (next) setJob(next); }).catch(cause => setError(String(cause)));
    }, 4000);
    return () => window.clearInterval(timer);
  }, [job?.id, job?.status, projectId]);
  async function refreshAssets() {
    setBusy(true); setError('');
    try {
      await read(`projects/${projectId}/production-map/resolve`, { method: 'POST' });
      await loadPack();
      setNotice('Đã lấy liên kết ảnh mới. Kiểm tra lại ảnh đã chọn trước khi gửi job.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function generate() {
    if (!context || !pack || !options || !confirmed) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await read<Job>(`shots/${context.shotId}/video-generations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider, model: pack.providerModel, prompt, options, imageVersionIds: images, confirmPaid: true, idempotencyKey: crypto.randomUUID() }) });
      setJob(next); setConfirmed(false); setNotice('Đang tạo video mới. Take cũ vẫn được giữ.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function approve() {
    if (!job?.result?.takeId) return;
    setBusy(true); setError('');
    try {
      await read(`takes/${job.result.takeId}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'approve' }) });
      await onApproved(job.result.takeId);
      setNotice('Đã duyệt take mới và thay clip đang chọn. Lưu timeline để ghi phiên bản dựng mới.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  if (!context) return <p className="muted">Đang tải prompt của clip…</p>;
  const max = provider === 'viggle' ? options?.provider === 'viggle' && options.imageMode === 'first_frame' ? 1 : 4 : provider === 'kling' || provider === 'wan' ? 1 : pack?.maxReferenceImages || 9;
  return <section className="timeline-clip-inspector"><h4>Prompt và ảnh · {context.stableId}</h4>
    <label>Provider<select value={provider} onChange={event => { setProvider(event.target.value as PaidVideoOptions['provider']); setModel(''); setPack(null); setConfirmed(false); }}><option value="seedance">Seedance / BytePlus</option><option value="wan">Wan / Alibaba</option><option value="viggle">Viggle</option><option value="kling">Kling</option></select></label>
    {provider === 'seedance' && <label>Model<select value={model} onChange={event => { setModel(event.target.value); setPack(null); }}><option value="">Model mặc định</option>{bytePlusVideoModels.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}<option value="seedance-1-5-pro-251215" disabled>Seedance 1.5 Pro · đã ngừng 11/11/2026</option></select></label>}
    {provider === 'wan' && <label>Model Wan<input value={model} placeholder="Model đã chọn trong tài khoản" list="wan-timeline-models" onChange={event => { setModel(event.target.value); setPack(null); }} /><datalist id="wan-timeline-models">{wanVideoModels.map(item => <option key={item.id} value={item.id} label={item.label} />)}</datalist></label>}
    <button type="button" className="outline" disabled={busy} onClick={() => void loadPack()}>Mở gói prompt và ảnh hiện hành</button>
    {pack && options && <><label>Prompt video<textarea value={prompt} maxLength={pack.maxPromptChars} rows={7} onChange={event => { setPrompt(event.target.value); setConfirmed(false); }} /></label><p className="muted">{prompt.length}/{pack.maxPromptChars} ký tự</p>
      <div className="timeline-settings"><label>Thời lượng<select value={options.durationSec} onChange={event => setOptions({ ...options, durationSec: Number(event.target.value) })}>{Array.from({ length: 29 }, (_, index) => index + 2).filter(sec => sec >= (provider === 'viggle' ? 5 : provider === 'seedance' ? 4 : provider === 'wan' ? 2 : 3) && sec <= (provider === 'seedance' ? bytePlusVideoCapabilities(pack.providerModel)?.maxDurationSec || 15 : 15) && (provider !== 'wan' || wanVideoDurationSupported(pack.providerModel, sec))).map(sec => <option key={sec} value={sec}>{sec}s</option>)}</select></label>
      {options.provider === 'viggle' && <label>Chế độ ảnh<select value={options.imageMode} onChange={event => { setOptions({ ...options, imageMode: event.target.value as 'references' | 'first_frame' }); setImages([]); }}><option value="references">Ảnh tham chiếu</option><option value="first_frame">Ảnh đầu</option></select></label>}
      {options.provider === 'seedance' && <label>Độ phân giải<select value={options.resolution} onChange={event => setOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{(bytePlusVideoCapabilities(pack.providerModel)?.resolutions || ['480p', '720p']).map(value => <option key={value}>{value}</option>)}</select></label>}
      {options.provider === 'wan' && <label>Độ phân giải<select value={options.resolution} onChange={event => setOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{wanVideoCapabilities(pack.providerModel)?.resolutions.map(value => <option key={value}>{value}</option>)}</select></label>}
      {options.provider === 'kling' && <label>Độ phân giải<select value={options.resolution} onChange={event => setOptions({ ...options, resolution: event.target.value as typeof options.resolution })}><option>720p</option><option>1080p</option><option>4k</option></select></label>}
      {options.provider === 'viggle' && <><label>Độ phân giải<select value={options.resolution} onChange={event => setOptions({ ...options, resolution: event.target.value as typeof options.resolution })}><option>480p</option><option>768p</option><option>1080p</option><option>2k</option><option>4k</option></select></label><label>Chất lượng<select value={options.quality} onChange={event => setOptions({ ...options, quality: event.target.value as typeof options.quality })}><option>low</option><option>high</option><option>ultrafast</option></select></label></>}
      {options.provider === 'kling' && <label>Âm thanh<select value={options.audio} onChange={event => setOptions({ ...options, audio: event.target.value as typeof options.audio })}><option value="off">Tắt</option><option value="native">Tạo cùng video</option></select></label>}
      {(options.provider === 'viggle' || options.provider === 'seedance') && <label>Tỷ lệ<select value={options.aspectRatio} onChange={event => setOptions({ ...options, aspectRatio: event.target.value as typeof options.aspectRatio })}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>}</div>
      <div className="timeline-settings">{options.provider === 'viggle' && <><label><input type="checkbox" checked={options.enhance} onChange={event => setOptions({ ...options, enhance: event.target.checked })} /> Tăng chất lượng</label><label><input type="checkbox" checked={options.watermark} onChange={event => setOptions({ ...options, watermark: event.target.checked })} /> Watermark</label></>}{options.provider === 'kling' && <label><input type="checkbox" checked={options.multiShot} onChange={event => setOptions({ ...options, multiShot: event.target.checked })} /> Multi-shot</label>}{options.provider === 'seedance' && <><label><input type="checkbox" disabled={!bytePlusVideoCapabilities(pack.providerModel)?.supportsAudio} checked={options.generateAudio} onChange={event => setOptions({ ...options, generateAudio: event.target.checked })} /> Tạo âm thanh</label><label><input type="checkbox" checked={options.watermark} onChange={event => setOptions({ ...options, watermark: event.target.checked })} /> Watermark</label></>}{options.provider === 'wan' && <><label><input type="checkbox" disabled={wanVideoCapabilities(pack.providerModel)?.audio !== 'toggle'} checked={options.generateAudio} onChange={event => setOptions({ ...options, generateAudio: event.target.checked })} /> Tạo âm thanh</label><label><input type="checkbox" checked={options.promptExtend} onChange={event => setOptions({ ...options, promptExtend: event.target.checked })} /> Tối ưu prompt</label><label><input type="checkbox" checked={options.watermark} onChange={event => setOptions({ ...options, watermark: event.target.checked })} /> Watermark</label></>}</div>
      <div className="timeline-asset-choices"><h5>Ảnh gửi tới provider ({images.length}/{max})</h5>{pack.availableImageIds.map(id => { const image = pack.imageProvenance.find(value => value.assetVersionId === id); return <label key={id}><input type="checkbox" checked={images.includes(id)} onChange={event => { setImages(previous => event.target.checked ? max === 1 ? [id] : previous.length < max ? [...previous, id] : previous : previous.filter(value => value !== id)); setConfirmed(false); }} /><img src={`/api/studio/assets/versions/${id}/media?size=thumb`} alt={image?.fileName || 'Asset'} loading="lazy" /><span>{image?.fileName || id}{image && !image.isCurrent ? ' · bản cũ' : ''}</span></label>; })}</div>
      <button type="button" className="outline" disabled={busy} onClick={() => void refreshAssets()}>Đồng bộ ảnh mới đã duyệt</button>
      {pack.missingPrerequisites.length > 0 && <p className="error">Thiếu: {pack.missingPrerequisites.join(', ')}</p>}
      <label className="video-option-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> Tôi xác nhận gọi API có thể phát sinh phí.</label>
      <button type="button" className="primary" disabled={busy || !confirmed || !pack.automaticSubmissionAvailable || !images.length || !prompt.trim()} onClick={() => void generate()}>Tạo video mới</button>
    </>}
    {job && <p role="status">Job {job.id} · {job.status}{job.error ? ` · ${job.error}` : ''}</p>}
    {job?.status === 'READY' && job.result?.takeId && <><video controls preload="metadata" src={`/api/studio/takes/${job.result.takeId}/media`} /><button type="button" className="primary" disabled={busy} onClick={() => void approve()}>Duyệt và thay clip bằng take mới</button></>}
    {notice && <p role="status">{notice}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
