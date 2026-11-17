'use client';
import { useCallback, useEffect, useState } from 'react';
import { bytePlusVideoCapabilities, bytePlusVideoModels, wanVideoCapabilities, wanVideoDurationSupported, wanVideoModels, seedanceRejectedImageIndexes, type PaidVideoOptions } from '@film/schemas';
import { readStudioJson } from '../lib/studio-json-response';
import { sourceLabel, type ImageProvenance } from './video-image-source';
import { VideoAssetPicker, type VideoImageChoice } from './VideoAssetPicker';

type Reference = { id: string; code: string; name: string; fileName: string; role: string; assetVersionId: string | null };
type Asset = { id: string; logicalId: string; name: string; type: string; versions: { id: string; versionNo: number; storageKey?: string | null; metadata?: Record<string, unknown> | null }[] };
type ShotImage = { id: string; role: string; asset: { logicalId: string; name: string }; assetVersion: { id: string; versionNo: number; metadata?: Record<string, unknown> | null } };
type PromptShot = { id: string; stableId: string; links: ShotImage[] };
type MapScene = { id: string; number: string; references: Reference[] };
type ProductionMap = { episodes: { scenes: MapScene[] }[] } | null;
type Package = { provider: string; workflow: string; prompt: string; maxPromptChars: number; docs: string; guidance: string; attachments: Reference[]; unresolvedReferences: string[]; firstFrameAssetVersionId: string | null; submissionImageIds: string[]; availableImageIds: string[]; imageChoices: VideoImageChoice[]; imageProvenance: ImageProvenance[]; maxReferenceImages: number; durationSec: number; aspectRatio: string; providerModel: string; sourceStale: boolean; missingPrerequisites: string[]; readyForManualHandoff: boolean; automaticSubmissionAvailable: boolean; providerConfigured: boolean; paidEnabled: boolean };
type Take = { id: string; status: string; createdAt: string; durationSec?: number | null };
type Job = { id: string; status: string; stage: string | null; progress: number; error?: string | null; work?: { canResume?: boolean; provider?: string; estimatedCost?: string | null; referenceImages?: (ImageProvenance & { contentIndex: number; transferRecorded?: boolean })[] } };

function initialOptions(provider: PaidVideoOptions['provider'], seconds: number, ratio: string, model = '', hasReferences = false): PaidVideoOptions {
  const duration = Number.isFinite(seconds) ? Math.round(seconds) : 5;
  const aspectRatio = (['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(ratio) ? ratio : '16:9') as Extract<PaidVideoOptions, { provider: 'viggle' }>['aspectRatio'];
  if (provider === 'viggle') return { provider, durationSec: Math.max(5, Math.min(15, duration)), resolution: '768p', aspectRatio, quality: 'high', imageMode: hasReferences ? 'references' : 'first_frame', enhance: false, watermark: false };
  if (provider === 'kling') return { provider, durationSec: Math.max(3, Math.min(15, duration)), resolution: '720p', audio: 'off', multiShot: false };
  if (provider === 'wan') {
    const cap = wanVideoCapabilities(model);
    const durationSec = wanVideoDurationSupported(model, duration) ? duration : cap?.durations[0] || 5;
    return { provider, durationSec, resolution: ((cap?.resolutions as readonly string[] | undefined)?.includes('720p') ? '720p' : cap?.resolutions[0] || '720p') as '480p' | '720p' | '1080p', generateAudio: cap?.audio !== 'silent', watermark: false, promptExtend: true };
  }
  const capabilities = bytePlusVideoCapabilities(model);
  return { provider, durationSec: Math.max(4, Math.min(capabilities?.maxDurationSec || 15, duration)), resolution: '720p', aspectRatio, generateAudio: capabilities?.supportsAudio ?? true, watermark: false };
}

export function ProductionVideoPromptPanel({ projectId, sceneId, shots, assets, canReview, onLinked }: { projectId: string; sceneId: string; shots: PromptShot[]; assets: Asset[]; canReview: boolean; onLinked: () => Promise<unknown> }) {
  const [map, setMap] = useState<ProductionMap>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [shotId, setShotId] = useState('');
  const [provider, setProvider] = useState('seedance');
  const [model, setModel] = useState('');
  const [options, setOptions] = useState<PaidVideoOptions>(() => initialOptions('seedance', 5, '16:9'));
  const [pack, setPack] = useState<Package | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [takes, setTakes] = useState<Take[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [picker, setPicker] = useState<{ currentId: string | null; initialType: string } | null>(null);
  const [promptDraft, setPromptDraft] = useState('');
  const maxImages = options.provider === 'viggle' ? options.imageMode === 'references' ? 4 : 1 : pack?.maxReferenceImages || 1;
  const chooseImage = (image: VideoImageChoice) => {
    if (!pack?.availableImageIds.includes(image.id)) return;
    if (picker?.currentId === null && maxImages > 1 && selectedImages.length >= maxImages) { setError(`Provider chỉ nhận tối đa ${maxImages} ảnh; đổi một ảnh đang chọn trước.`); return; }
    setError('');
    setConfirmed(false);
    setSelectedImages(previous => {
      if (maxImages === 1) return [image.id];
      if (previous.includes(image.id) && image.id !== picker?.currentId) return previous;
      const index = picker?.currentId ? previous.indexOf(picker.currentId) : -1;
      if (index >= 0) return previous.map((id, position) => position === index ? image.id : id);
      return previous.length < maxImages ? [...previous, image.id] : previous;
    });
    setPicker(null);
  };
  const changeOptions = (next: PaidVideoOptions) => {
    setOptions(next); setConfirmed(false);
    if (next.provider === 'viggle' && options.provider === 'viggle' && next.imageMode !== options.imageMode && pack) {
      setSelectedImages(next.imageMode === 'first_frame'
        ? [selectedImages[0] || pack.firstFrameAssetVersionId || pack.availableImageIds[0]].filter((id): id is string => !!id)
        : selectedImages.length ? selectedImages.slice(0, 4) : pack.attachments.map(ref => ref.assetVersionId).filter((id): id is string => !!id).filter((id, index, all) => all.indexOf(id) === index).slice(0, 4));
    }
    if (pack) {
      const ratio = 'aspectRatio' in next ? next.aspectRatio : pack.aspectRatio;
      setPromptDraft(previous => previous
        .replace(/^(SHOT [^\n]+?) · \d+s · [^\n]+?\./, `$1 · ${next.durationSec}s · ${ratio}.`));
      if (next.durationSec !== options.durationSec) setStatus('Đã đổi thời lượng video. Kiểm tra và sửa các mốc giây trong ACTION AND CAMERA trước khi gửi job.');
    }
  };
  const loadTakes = useCallback(async (id: string) => { if (!id) return; const response = await fetch(`/api/studio/shots/${id}/takes`); if (response.ok) setTakes(await response.json()); }, []);
  useEffect(() => { let active = true; setPack(null); setMap(null); setMapLoaded(false); setError(''); setShotId(shots[0]?.id || ''); void fetch(`/api/studio/projects/${projectId}/production-map`).then(async response => { const data = await readStudioJson<NonNullable<ProductionMap>>(response, true); if (active) setMap(data); }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); }).finally(() => { if (active) setMapLoaded(true); }); return () => { active = false; }; }, [projectId, sceneId, shots[0]?.id]);
  useEffect(() => { setTakes([]); setJob(null); setConfirmed(false); setPicker(null); void loadTakes(shotId); }, [shotId, loadTakes]);
  useEffect(() => { if (!shotId) return; const timer = setInterval(() => { void loadTakes(shotId); if (job && ['QUEUED','PROCESSING'].includes(job.status)) void fetch(`/api/studio/projects/${projectId}/monitor/jobs/generation/${job.id}`).then(response => response.ok ? response.json() : null).then(value => { if (value) { setJob(value); if (['FAILED','READY'].includes(value.status)) setStatus(''); } }).catch(() => {}); }, 4000); return () => clearInterval(timer); }, [shotId, projectId, job?.id, job?.status, loadTakes]);
  const scene = map?.episodes.flatMap(episode => episode.scenes).find(item => item.id === sceneId);
  const selectedShot = shots.find(shot => shot.id === shotId);
  const rejectedIndexes = job?.work?.provider === 'seedance' && job.error ? seedanceRejectedImageIndexes(job.error) : [];
  const rejectedImages = job?.work?.referenceImages?.filter(item => rejectedIndexes.includes(item.contentIndex)) || [];
  const imageToImageSelections = provider === 'seedance' ? selectedImages.filter(id => pack?.imageProvenance.some(image => image.assetVersionId === id && image.source === 'seedream_image_to_image')) : [];
  const switchAfterRejectedImage = (nextProvider: 'viggle' | 'kling') => {
    setProvider(nextProvider);
    setPack(null);
    setJob(null);
    setConfirmed(false);
    setStatus(nextProvider === 'viggle'
      ? 'Đã chọn Viggle. Tạo gói prompt mới, chọn Ảnh tham chiếu và giữ ảnh nhân vật cần cho shot. Job thất bại vẫn xem được trong tab Jobs.'
      : 'Đã chọn Kling. Tạo gói prompt mới và chọn ảnh đầu có nhân vật, đạo cụ, bối cảnh của shot. Job thất bại vẫn xem được trong tab Jobs.');
  };
  if (!mapLoaded) return <div className="script-subsection production-prompt" role="status">Đang tải bản đồ ảnh…</div>;
  async function generate() {
    if (!shotId) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const query = new URLSearchParams({ provider });
      if ((provider === 'seedance' || provider === 'wan') && model) query.set('model', model);
      const response = await fetch(`/api/studio/shots/${shotId}/production-prompt?${query}`, { method: 'POST' });
      const result = await readStudioJson<Package>(response);
      if (!result) throw new Error('Máy chủ chưa tạo được gói prompt video.');
      setPack(result);
      setPicker(null);
      setPromptDraft(result.prompt);
      setSelectedImages(result.submissionImageIds);
      setOptions(initialOptions(provider as PaidVideoOptions['provider'], result.durationSec, result.aspectRatio, result.providerModel, result.attachments.some((ref: Reference) => !!ref.assetVersionId)));
      setConfirmed(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!pack || !confirmed || !pack.automaticSubmissionAvailable || options.provider !== provider) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/shots/${shotId}/video-generations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider, model: pack.providerModel, options, prompt: promptDraft, imageVersionIds: selectedImages, idempotencyKey: crypto.randomUUID(), confirmPaid: true }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setJob({ id: result.id, status: result.status, stage: 'QUEUED', progress: 0 }); setStatus('Đã gửi job tạo video. Kết quả sẽ xuất hiện ở dưới.'); setConfirmed(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function review(takeId: string, action: 'approve' | 'reject') {
    setBusy(true); setError('');
    try { const response = await fetch(`/api/studio/takes/${takeId}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); await loadTakes(shotId); if (action === 'approve') await onLinked(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function deleteRejected(takeId: string) {
    if (!window.confirm('Xóa take đã từ chối khỏi danh sách? Nếu còn tệp video, hệ thống cũng sẽ xóa tệp đó.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/takes/${takeId}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      await loadTakes(shotId);
      setStatus('Đã xóa take bị từ chối.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function resume() {
    if (!job?.work?.canResume) return;
    setBusy(true); setError('');
    try { const response = await fetch(`/api/studio/video-generations/${job.id}/resume`, { method: 'POST' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); setJob({ ...job, status: 'QUEUED', stage: 'RETRY', progress: 0 }); setStatus('Đang tiếp tục theo dõi task cũ của provider.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function resolve() {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/production-map/resolve`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      const refreshed = await fetch(`/api/studio/projects/${projectId}/production-map`);
      if (!refreshed.ok) throw new Error(`HTTP ${refreshed.status}`);
      setMap(await readStudioJson<NonNullable<ProductionMap>>(refreshed, true)); setPack(null); setConfirmed(false); await onLinked(); setStatus(`Đã gắn ${result.linked} ảnh vào cảnh, ${result.shotLinks || 0} ảnh vào shot và cập nhật ${result.updated || 0} liên kết cũ; còn ${result.unresolved} ảnh thiếu. Tạo lại gói prompt trước khi gửi video.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function bind(ref: Reference) {
    const assetVersionId = choices[ref.id];
    if (!assetVersionId) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/production-map/references/${ref.id}/bind`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assetVersionId, expectedFileName: ref.fileName }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      const refreshed = await fetch(`/api/studio/projects/${projectId}/production-map`);
      if (!refreshed.ok) throw new Error(`HTTP ${refreshed.status}`);
      setMap(await readStudioJson<NonNullable<ProductionMap>>(refreshed, true)); setPack(null); await onLinked(); setStatus(`Đã gắn ảnh cho ${result.updated} cảnh. Còn ${result.unresolved} tham chiếu thiếu.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <div className="script-subsection production-prompt" aria-label="Bản đồ ảnh và prompt video">
    <h4>{scene ? `Bản đồ ảnh cảnh ${scene.number}` : 'Ảnh tham chiếu và prompt video'}</h4>
    <p className="muted">Ảnh có dấu ✓ đã duyệt và ghim đúng phiên bản. Ảnh thiếu cần nhập qua Drive hoặc Review Inbox.</p>
    {!scene && <p className="muted">Chưa có bản đồ ảnh theo cảnh. Ảnh do MCP ghim trực tiếp vào shot được hiển thị bên dưới và dùng khi tạo gói prompt video.</p>}
    {!!selectedShot?.links.length && <div><h5>Ảnh đã ghim vào {selectedShot.stableId}</h5><div className="catalog-ref-grid" aria-label="Ảnh tham chiếu của shot đã chọn">{selectedShot.links.map(link => { const fileName = String(link.assetVersion.metadata?.fileName || link.assetVersion.metadata?.imageName || link.asset.name); return <div key={link.id}><img src={`/api/studio/assets/versions/${link.assetVersion.id}/media?size=thumb`} alt={fileName} loading="lazy" /><small>@{link.asset.logicalId} · {fileName} · v{link.assetVersion.versionNo}</small></div>; })}</div></div>}
    <div className="catalog-ref-grid">{scene?.references.map(ref => <div key={ref.id}>
      {ref.assetVersionId ? <a href={`/api/studio/assets/versions/${ref.assetVersionId}/media`} target="_blank" rel="noopener noreferrer"><img src={`/api/studio/assets/versions/${ref.assetVersionId}/media`} alt={ref.fileName} /></a> : <div className="review-icon">{ref.role === 'voice' ? '♪' : '○'}</div>}
      <small>{ref.code} · {ref.fileName}{ref.assetVersionId ? ' ✓' : ''}</small>
      {ref.role !== 'voice' && !ref.assetVersionId && <div className="inline-form"><select aria-label={`Chọn ảnh cho ${ref.code} ${ref.fileName}`} value={choices[ref.id] || ''} onChange={event => setChoices(previous => ({ ...previous, [ref.id]: event.target.value }))}><option value="">Chọn ảnh đã duyệt</option>{assets.filter(asset => asset.logicalId === ref.code || asset.versions.some(version => version.metadata?.catalogCode === ref.code)).flatMap(asset => asset.versions.filter(version => version.storageKey).map(version => <option key={version.id} value={version.id}>{String(version.metadata?.fileName || asset.name)} · v{version.versionNo}</option>))}</select><button className="outline" disabled={busy || !choices[ref.id]} onClick={() => void bind(ref)}>Gắn ảnh này</button></div>}
    </div>)}</div>
    {map && <button className="outline" disabled={busy} onClick={() => void resolve()}>Đồng bộ ảnh mới đã duyệt</button>}
    <div className="inline-form video-prompt-controls"><select aria-label="Shot để tạo prompt" value={shotId} onChange={event => { setShotId(event.target.value); setPack(null); }}>{shots.map(shot => <option key={shot.id} value={shot.id}>{shot.stableId}</option>)}</select><select aria-label="Nhà cung cấp video" value={provider} onChange={event => { setProvider(event.target.value); setModel(''); setPack(null); setConfirmed(false); }}><option value="seedance">BytePlus · Seedance</option><option value="wan">Alibaba · Wan</option><option value="kling">Kling</option><option value="viggle">Viggle</option></select>{provider === 'seedance' && <select aria-label="Model BytePlus" value={model} onChange={event => { setModel(event.target.value); setPack(null); setConfirmed(false); }}><option value="">Model mặc định trên server</option>{bytePlusVideoModels.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}<option value="seedance-1-5-pro-251215" disabled>Seedance 1.5 Pro · đã ngừng 11/11/2026</option></select>}{provider === 'wan' && <><input aria-label="Model Wan" placeholder="Model đã chọn trong tài khoản" list="wan-shot-models" value={model} onChange={event => { setModel(event.target.value); setPack(null); setConfirmed(false); }} /><datalist id="wan-shot-models">{wanVideoModels.map(item => <option key={item.id} value={item.id} label={item.label} />)}</datalist></>}<button className="primary" disabled={busy || !shotId} onClick={() => void generate()}>Tạo gói prompt</button></div>
    {provider === 'seedance' && <p className="muted">Chỉ chọn model đã Activate trong cùng project ModelArk của API key. Seedance 1.0 Pro/Fast nhận một ảnh đầu; Seedance 2.0/2.5 nhận nhiều ảnh tham chiếu. Mọi model đều có thể kiểm duyệt nội dung.</p>}
    {provider === 'wan' && <p className="muted">Wan dùng API key trong Hồ sơ & token. Chọn model đang có trong khu vực tài khoản Alibaba; Wan 2.7 hỗ trợ ảnh đầu và ảnh cuối, các model cũ dùng một ảnh đầu.</p>}
    {pack && <div className="catalog-composed"><strong>{pack.provider === 'seedance' ? 'BYTEPLUS · SEEDANCE' : pack.provider.toUpperCase()} · {pack.workflow}</strong><p className="muted">Model đang cấu hình: {pack.providerModel || 'Chưa cấu hình'}</p><p>{pack.guidance}</p><label>Prompt chuyển động (có thể sửa trước khi gửi)<textarea rows={10} maxLength={pack.maxPromptChars} value={promptDraft} onChange={event => { setPromptDraft(event.target.value); setConfirmed(false); }} aria-label="Prompt video theo shot" /></label><p className="muted">{promptDraft.length}/{pack.maxPromptChars} ký tự</p><div className="inline-form"><button className="outline" onClick={() => void navigator.clipboard.writeText(promptDraft).then(() => setStatus('Đã sao chép prompt.')).catch(() => setError('Không sao chép được prompt.'))}>Sao chép prompt</button><a href={pack.docs} target="_blank" rel="noopener noreferrer">Tài liệu provider ↗</a></div>
      {!!pack.unresolvedReferences.length && <p className="muted">Chưa ghim đủ ảnh theo kịch bản: {pack.unresolvedReferences.join(', ')}. Có thể chọn ảnh hiện hành khác trong thư viện; kiểm tra lại nhân vật, đạo cụ và bối cảnh trước khi gửi.</p>}
      <div className="video-options">
        <div className="section-head"><div><h5>Ảnh gửi thật tới provider</h5><p className="muted">Bấm vào từng ảnh để chọn ảnh khác trong Nhân vật, Bối cảnh hoặc Props. Lựa chọn áp dụng cho job video này.</p></div><button type="button" className="outline" disabled={busy || (maxImages > 1 && selectedImages.length >= maxImages)} onClick={() => setPicker({ currentId: maxImages === 1 ? selectedImages[0] || null : null, initialType: 'CHARACTER' })}>{maxImages === 1 && selectedImages.length ? 'Chọn ảnh khác' : '＋ Thêm ảnh'}</button></div>
        <p className="muted">{options.provider === 'kling' ? 'Kling image-to-video nhận 1 ảnh làm first frame; các ảnh khác chỉ là ngữ cảnh chữ. Muốn giữ nhân vật, đạo cụ và bối cảnh cùng lúc, hãy dùng ảnh first frame đã ghép đủ các thành phần.' : options.provider === 'wan' ? 'Wan nhận một ảnh đầu đã duyệt; Wan 2.7 có thể dùng thêm ảnh cuối đã ghim trong shot.' : options.provider === 'viggle' ? options.imageMode === 'references' ? 'Viggle nhận tối đa 4 ảnh tham chiếu, không nhận first/last frame cùng lúc.' : 'Viggle chỉ nhận first frame và last frame nếu shot đã có; ảnh khác không được tải lên.' : bytePlusVideoCapabilities(pack.providerModel)?.imageMode === 'first_frame' ? 'Seedance 1.0 chỉ nhận một ảnh đầu. Chọn ảnh có nhân vật, đạo cụ và bối cảnh cần xuất hiện trong shot.' : 'Seedance nhận tối đa ' + pack.maxReferenceImages + ' ảnh tham chiếu theo đúng thứ tự dưới đây.'}</p>
        <div className="video-selected-image-grid">{selectedImages.map((id, index) => {
          const ref = pack.attachments.find(item => item.assetVersionId === id);
          const choice = pack.imageChoices.find(item => item.id === id);
          const asset = assets.find(item => item.versions.some(version => version.id === id));
          const type = choice?.type || asset?.type || (ref?.role === 'background' ? 'LOCATION' : ref?.role === 'prop' ? 'PROP' : 'CHARACTER');
          const name = choice?.fileName || ref?.fileName || String(asset?.versions.find(version => version.id === id)?.metadata?.fileName || asset?.name || 'Ảnh đã ghim');
          const label = choice?.assetName || ref?.name || asset?.name || 'Ảnh đã duyệt';
          const outdated = pack.imageProvenance?.find(image => image.assetVersionId === id && !image.isCurrent);
          return <article key={id} className="video-selected-image">
            <button type="button" className="video-selected-image-preview" disabled={busy} onClick={() => setPicker({ currentId: id, initialType: type })} aria-label={'Đổi ảnh ' + name}>
              <img src={'/api/studio/assets/versions/' + id + '/media?size=thumb'} alt={name} loading="lazy" />
              <strong>#{index + 1} · {label}</strong><small>{name}</small>
            </button>
            <small className="video-image-source">{sourceLabel(pack.imageProvenance?.find(image => image.assetVersionId === id))}</small>
            {outdated && <small className="video-image-outdated">Phiên bản cũ; đã có ảnh mới hơn cùng tên</small>}
            <div className="video-selected-image-actions"><button type="button" className="outline" disabled={busy} onClick={() => setPicker({ currentId: id, initialType: type })}>Đổi ảnh</button><button type="button" className="outline" disabled={busy} onClick={() => { setConfirmed(false); setSelectedImages(previous => previous.filter(value => value !== id)); }}>Gỡ</button></div>
          </article>;
        })}</div>
        {!selectedImages.length && <p className="muted">Chưa chọn ảnh. Bấm Thêm ảnh để chọn ảnh đã duyệt.</p>}
        <p role="status">Sẽ tải lên {selectedImages.length} ảnh theo thứ tự trên. Ảnh được chọn sẽ được ghi vào job cùng prompt video.</p>
        {!!imageToImageSelections.length && <p className="error" role="alert">Có {imageToImageSelections.length} ảnh Seedream được tạo bằng cách dùng ảnh cũ làm tham chiếu. Đây là image-to-image, không thuộc nhóm đầu ra chân dung text-to-image gốc mà ModelArk nêu là tin cậy. Nếu ảnh có mặt người, Seedance 2.0/2.5 có thể từ chối và job vẫn có thể phát sinh phí. Để thử luồng được hỗ trợ, vào AI Studio → Tạo ảnh Seedream, bỏ chọn “Dùng ảnh cũ làm tham chiếu để giữ ngoại hình”, duyệt ảnh mới rồi chọn lại ở đây.</p>}
        {provider === 'seedance' && selectedImages.some(id => pack.imageProvenance?.some(image => image.assetVersionId === id && !image.isCurrent)) && <p className="error" role="alert">Ảnh mới cùng tên đã được duyệt, nhưng cảnh/shot đang ghim phiên bản cũ. Bấm “Đồng bộ ảnh mới đã duyệt”, sau đó “Tạo gói prompt” để kiểm tra lại trước khi gửi job có phí. <button className="outline" type="button" disabled={busy} onClick={() => void resolve()}>Đồng bộ ảnh mới đã duyệt</button></p>}
        {provider === 'seedance' && <p className="muted">URL gốc chỉ áp dụng cho ảnh Seedream text-to-image còn hạn và có checksum khớp; ModelArk vẫn có thể từ chối khuôn mặt trong ảnh.</p>}
      </div>
      {options.provider === pack.provider && <div className="video-options"><h5>Tùy chọn tạo video</h5><div className="video-option-grid">
        <label>Thời lượng (giây)<select value={options.durationSec} onChange={event => changeOptions({ ...options, durationSec: Number(event.target.value) })}>{Array.from({ length: (options.provider === 'seedance' ? bytePlusVideoCapabilities(pack.providerModel)?.maxDurationSec || 15 : 15) + 1 - (options.provider === 'viggle' ? 5 : options.provider === 'seedance' ? 4 : options.provider === 'wan' ? 2 : 3) }, (_, index) => index + (options.provider === 'viggle' ? 5 : options.provider === 'seedance' ? 4 : options.provider === 'wan' ? 2 : 3)).filter(seconds => options.provider !== 'wan' || wanVideoDurationSupported(pack.providerModel, seconds)).map(seconds => <option key={seconds} value={seconds}>{seconds} giây</option>)}</select></label>
        {options.provider === 'viggle' && <>
          <label>Chế độ ảnh<select value={options.imageMode} onChange={event => changeOptions({ ...options, imageMode: event.target.value as 'references' | 'first_frame' })}><option value="references">Ảnh tham chiếu (tối đa 4)</option><option value="first_frame">Ảnh đầu/cuối</option></select></label>
          <label>Chất lượng<select value={options.quality} onChange={event => changeOptions({ ...options, quality: event.target.value as 'low' | 'high' })}><option value="low">Low · nhanh hơn</option><option value="high">High · chi tiết hơn</option></select></label>
          <label>Độ phân giải<select value={options.resolution} onChange={event => changeOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{['480p','768p','1080p','2k','4k'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Tỷ lệ khung hình<select value={options.aspectRatio} onChange={event => changeOptions({ ...options, aspectRatio: event.target.value as typeof options.aspectRatio })}>{['16:9','9:16','1:1','4:3','3:4','21:9'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Seed (để trống: ngẫu nhiên)<input type="number" min="0" step="1" value={options.seed ?? ''} onChange={event => { const seed = event.target.value === '' ? undefined : Number(event.target.value); const next = { ...options, seed }; if (seed === undefined) delete next.seed; changeOptions(next); }} /></label>
          <label className="video-option-check"><input type="checkbox" checked={options.enhance} onChange={event => changeOptions({ ...options, enhance: event.target.checked })} /> Tối ưu prompt (+1 credit)</label>
          <label className="video-option-check"><input type="checkbox" checked={options.watermark} onChange={event => changeOptions({ ...options, watermark: event.target.checked })} /> Gắn watermark Viggle</label>
        </>}
        {options.provider === 'kling' && <>
          <label>Độ phân giải<select value={options.resolution} onChange={event => changeOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{['720p','1080p','4k'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Âm thanh<select value={options.audio} onChange={event => changeOptions({ ...options, audio: event.target.value as 'off' | 'native' })}><option value="off">Không tạo âm thanh</option><option value="native">Âm thanh gốc AI</option></select></label>
          <label className="video-option-check"><input type="checkbox" checked={options.multiShot} onChange={event => changeOptions({ ...options, multiShot: event.target.checked })} /> Cho phép Kling chia nhiều góc máy trong clip</label>
        </>}
        {options.provider === 'seedance' && <>
          <label>Độ phân giải<select value={options.resolution} onChange={event => changeOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{(bytePlusVideoCapabilities(pack.providerModel)?.resolutions || ['480p','720p']).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Tỷ lệ khung hình<select value={options.aspectRatio} onChange={event => changeOptions({ ...options, aspectRatio: event.target.value as typeof options.aspectRatio })}>{['16:9','9:16','1:1','4:3','3:4','21:9'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          {bytePlusVideoCapabilities(pack.providerModel)?.supportsAudio && <label className="video-option-check"><input type="checkbox" checked={options.generateAudio} onChange={event => changeOptions({ ...options, generateAudio: event.target.checked })} /> Tạo âm thanh cùng video</label>}
          <label className="video-option-check"><input type="checkbox" checked={options.watermark} onChange={event => changeOptions({ ...options, watermark: event.target.checked })} /> Gắn watermark AI</label>
          {bytePlusVideoCapabilities(pack.providerModel)?.supportsSeed && <label>Seed (để trống: ngẫu nhiên)<input type="number" min="0" step="1" value={options.seed ?? ''} onChange={event => { const seed = event.target.value === '' ? undefined : Number(event.target.value); const next = { ...options, seed }; if (seed === undefined) delete next.seed; changeOptions(next); }} /></label>}
        </>}
        {options.provider === 'wan' && <><label>Độ phân giải<select value={options.resolution} onChange={event => changeOptions({ ...options, resolution: event.target.value as typeof options.resolution })}>{wanVideoCapabilities(pack.providerModel)?.resolutions.map(value => <option key={value} value={value}>{value}</option>)}</select></label><label className="video-option-check"><input type="checkbox" checked={options.promptExtend} onChange={event => changeOptions({ ...options, promptExtend: event.target.checked })} /> Tối ưu prompt</label>{wanVideoCapabilities(pack.providerModel)?.audio === 'toggle' && <label className="video-option-check"><input type="checkbox" checked={options.generateAudio} onChange={event => changeOptions({ ...options, generateAudio: event.target.checked })} /> Tạo âm thanh</label>}<label className="video-option-check"><input type="checkbox" checked={options.watermark} onChange={event => changeOptions({ ...options, watermark: event.target.checked })} /> Gắn watermark AI</label></>}
      </div><p className="muted">{options.provider === 'viggle' ? `Ước tính Viggle: $${((options.durationSec * ({ '480p':1,'768p':1,'1080p':2,'2k':3,'4k':5 }[options.resolution]) + Number(options.enhance)) * 0.01).toFixed(2)} · video luôn có âm thanh gốc.` : options.provider === 'kling' ? 'Kling lấy tỷ lệ từ ảnh đầu. Phí tùy độ phân giải và âm thanh trong tài khoản provider.' : options.provider === 'wan' ? 'Wan tính phí theo model, thời lượng, độ phân giải và âm thanh; kiểm tra bảng giá trong tài khoản Alibaba trước khi xác nhận.' : 'Seedance dùng ảnh tham chiếu; phí phụ thuộc model, thời lượng và độ phân giải.'}</p></div>}
      {pack.sourceStale && <p className="muted" role="status">Nguồn ảnh hoặc kịch bản của shot đã thay đổi. Gói prompt này dùng ảnh hiện hành; hãy xem lại ảnh và tạo video mới trước khi duyệt take.</p>}
      {pack.missingPrerequisites.length ? <p className="error" role="status">Còn thiếu: {pack.missingPrerequisites.join(', ')}</p> : <p className="muted">Kiểm tra đủ các hành động, lời thoại và điểm nối sang shot tiếp theo. Tắt tùy chọn tối ưu prompt nếu muốn giữ đúng nhịp đã viết.</p>}
      {!pack.providerConfigured && <p className="muted">{pack.provider === 'seedance' ? 'Cấu hình BYTEPLUS_API_KEY trong credential .env của Jenkins và kích hoạt model đã chọn trên BytePlus ModelArk, rồi deploy lại API và media-worker.' : pack.provider === 'wan' ? 'Lưu Wan API key cá nhân trong Hồ sơ & token, hoặc admin chọn key hệ thống đã cấu hình trong Jenkins.' : `API key hoặc model của ${pack.provider} chưa được cấu hình trên server.`}</p>}
      {pack.providerConfigured && !pack.paidEnabled && <p className="muted">Cần bật ENABLE_PAID_PROVIDERS=true trên server để gửi job có phí.</p>}
      {pack.automaticSubmissionAvailable && <div className="video-submit"><label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> Tôi xác nhận gửi job có thể phát sinh phí tới {pack.provider}.</label><button className="primary" disabled={busy || !confirmed || !selectedImages.length || !promptDraft.trim()} onClick={() => void submit()}>Tạo video từ ảnh và prompt</button></div>}
    </div>}
    {job && <div role="status" className="video-job-status">Job {job.id} · {job.status} · {job.stage || 'QUEUED'} · {job.progress || 0}% {job.error && <span className="error">{job.error}</span>}
      {!!rejectedIndexes.length && <div className="video-rejected-refs"><p>ModelArk từ chối ảnh tham chiếu {rejectedIndexes.map(index => `#${index}`).join(', ')} vì có thể chứa người thật. Ảnh do AI tạo nhưng giống người thật vẫn có thể bị phân loại như vậy; lỗi này không xác nhận nguồn gốc ảnh. <code>content[n]</code> tương ứng ảnh số n trong lần gửi này.</p>
        {!!rejectedImages.length && <ul>{rejectedImages.map(item => <li key={item.contentIndex}><a href={`/api/studio/assets/versions/${item.assetVersionId}/media`} target="_blank" rel="noopener noreferrer">Ảnh #{item.contentIndex}: {item.fileName} ↗</a><small className="video-image-source">{item.transferRecorded ? sourceLabel(item) : `Job cũ chưa lưu cách gửi; trạng thái hiện tại: ${sourceLabel(item)}`}{!item.isCurrent ? ' · Phiên bản cũ' : ''}</small></li>)}</ul>}
        {rejectedImages.some(image => image.source === 'seedream_image_to_image') && <p className="error">Ảnh Seedream bị từ chối ở đây được tạo với ảnh cũ làm tham chiếu (image-to-image). ModelArk không liệt kê loại đầu ra này trong nhóm ảnh chân dung tin cậy. Tạo lại từ prompt chữ, bỏ chọn ảnh tham chiếu trong AI Studio, duyệt phiên bản mới rồi tạo gói prompt video mới trước khi thử lại.</p>}
        <p>Giữ ảnh nhân vật trong dự án. Với bộ ảnh hiện có, có thể thử Viggle ở chế độ ảnh tham chiếu (tối đa 4 ảnh), hoặc Kling với ảnh đầu đã ghép nhân vật, đạo cụ và bối cảnh. Mỗi provider vẫn có quy định kiểm duyệt riêng.</p>
        <div className="inline-form"><button className="outline" type="button" onClick={() => switchAfterRejectedImage('viggle')}>Thử Viggle với ảnh tham chiếu</button><button className="outline" type="button" onClick={() => switchAfterRejectedImage('kling')}>Thử Kling với ảnh đầu</button></div>
        <p>Nếu cần dùng Seedance, tham khảo <a href="https://docs.byteplus.com/en/docs/ModelArk/seedance-portrait-asset-guide" target="_blank" rel="noopener noreferrer">quy trình ảnh chân dung của ModelArk ↗</a>. Ảnh text-to-image Seedream 5.0 Flash tạo trong cùng tài khoản và còn URL gốc hợp lệ có thể được gửi bằng URL gốc; các ảnh khác gửi bằng Base64. Ảnh ChatGPT Work tải về không trở thành đầu ra gốc tin cậy của ModelArk.</p>
      </div>}
      {job.work?.canResume && <button className="outline" disabled={busy} onClick={() => void resume()}>Theo dõi lại task cũ</button>}{job.status === 'FAILED' && !job.work?.canResume && (rejectedIndexes.length ? <p>ModelArk từ chối trước khi tạo task ID. Job này không thể tiếp tục; chọn luồng khác và kiểm tra gói prompt trước khi gửi job mới.</p> : <p>Chưa có task ID để theo dõi. Kiểm tra lịch sử provider trước khi tạo job mới.</p>)}
    </div>}
    {!!takes.length && <div className="video-panel"><h4>Video đã tạo cho shot</h4><p className="muted">Clip chờ duyệt chỉ lưu tạm 24 giờ. Từ chối sẽ xóa video; có thể xóa tiếp bản ghi take khỏi danh sách.</p>{takes.map(take => <div className={`take-card${take.status === 'REJECTED' ? ' no-media' : ''}`} key={take.id}>{take.status !== 'REJECTED' && <video controls preload="metadata" src={`/api/studio/takes/${take.id}/media`} />}<div><span className={`badge ${take.status.toLowerCase()}`}>{take.status}</span><small>{new Date(take.createdAt).toLocaleString()}{take.durationSec ? ` · ${take.durationSec.toFixed(1)} giây thực tế` : ''}</small>{canReview && take.status === 'PENDING' && <div className="review-actions"><button disabled={busy} onClick={() => void review(take.id, 'reject')}>Từ chối</button><button className="primary" disabled={busy} onClick={() => void review(take.id, 'approve')}>Duyệt take</button></div>}{canReview && take.status === 'REJECTED' && <button className="danger-outline" disabled={busy} onClick={() => void deleteRejected(take.id)}>Xóa take</button>}</div></div>)}</div>}
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
    {pack && picker && <VideoAssetPicker key={picker.currentId || 'add'} images={pack.imageChoices} currentId={picker.currentId} selectedIds={selectedImages} initialType={picker.initialType} onPick={chooseImage} onClose={() => setPicker(null)} />}
  </div>;
}
