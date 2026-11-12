'use client';
import { useCallback, useEffect, useState } from 'react';
import type { ProjectBrief } from './ProjectBriefForm';
import { ImagePromptCatalogPanel } from './ImagePromptCatalogPanel';
import { ProductionIntakePanel } from './ProductionIntakePanel';
import { TemplateDownloadIcon } from './TemplateDownloadIcon';

type Plan = { title: string; logline: string; synopsis: string; sourceFormat?: string; characterBios?: string; rawScript?: string; episodes: { title: string; scenes: { title: string; action: string; dialogue: string; heading?: string; characters?: string[]; sourceSceneNumber?: string; shots?: { sourceShotNumber: string; imagePrompt: string; motionPrompt: string; referenceFileNames: string[] }[] }[] }[] };
type Job = { id: string; createdAt: string; workflow: string; provider: string; model: string; status: string; error?: string; result?: Plan & { storageKey?: string; text?: string; entryCount?: number; sceneCount?: number; total?: number; completed?: number; lastFileName?: string }; input: { prompt?: string; logicalId?: string; name?: string; albumJobId?: string } };
type ImageSeed = { projectId: string; logicalId: string; name: string; type: string; prompt: string; sourceVersionId: string };
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json(); if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`); return data;
}

export function AiStudioPanel({ projectId, brief, imageSeed, onPlanApplied, onImageReadyForReview }: { projectId: string; brief: ProjectBrief; imageSeed?: ImageSeed | null; onPlanApplied: () => Promise<void>; onImageReadyForReview: () => Promise<void> }) {
  const [jobs, setJobs] = useState<Job[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [planPrompt, setPlanPrompt] = useState('Tạo cốt truyện và ba cảnh mở đầu dựa trên nội dung phim.');
  const [episodeCount, setEpisodeCount] = useState(1), [episodeMinutes, setEpisodeMinutes] = useState(brief.targetDurationMin), [dialogueLanguage, setDialogueLanguage] = useState(brief.language);
  const [scriptText, setScriptText] = useState(''), [scriptStatus, setScriptStatus] = useState('');
  const [albumStatus, setAlbumStatus] = useState('');
  const [imagePrompt, setImagePrompt] = useState(''), [imageId, setImageId] = useState(''), [imageName, setImageName] = useState(''), [imageType, setImageType] = useState('CHARACTER');
  const [sourceVersionId, setSourceVersionId] = useState(''), [useReferenceImage, setUseReferenceImage] = useState(false), [confirmImageCost, setConfirmImageCost] = useState(false);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);
  const [view, setView] = useState<'work' | 'production' | 'catalog' | 'byteplus' | 'images' | 'mock' | 'drafts'>('drafts');
  const load = useCallback(async () => { try { const [all, albums] = await Promise.all([call<Job[]>(`projects/${projectId}/jobs`), call<Job[]>(`projects/${projectId}/ai/albums`)]); const seen = new Map([...all, ...albums].map(job => [job.id, job])); setJobs([...seen.values()].filter(job => ['film_plan','asset_image','image_prompt_catalog','asset_album'].includes(job.workflow)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } }, [projectId]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [load]);
  useEffect(() => { setEpisodeCount(1); setEpisodeMinutes(brief.targetDurationMin); setDialogueLanguage(brief.language); setScriptText(''); setScriptStatus(''); }, [projectId]);
  useEffect(() => { if (imageSeed?.projectId !== projectId) return; setImageId(imageSeed.logicalId); setImageName(imageSeed.name); setImageType(imageSeed.type); setImagePrompt(imageSeed.prompt); setSourceVersionId(imageSeed.sourceVersionId); setUseReferenceImage(false); setConfirmImageCost(false); setView('images'); }, [imageSeed, projectId]);
  async function submit(kind: 'plans'|'images') {
    setBusy(true); setError('');
    try {
      if (kind === 'plans') await call(`projects/${projectId}/ai/plans`, 'POST', { provider: 'mock', model: 'mock-plan', instruction: planPrompt, idempotencyKey: crypto.randomUUID() });
      else await call(`projects/${projectId}/ai/images`, 'POST', { provider: 'mock', model: 'mock-image', prompt: imagePrompt, logicalId: imageId, name: imageName, type: imageType, idempotencyKey: crypto.randomUUID() });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function generateBytePlusImage() {
    setBusy(true); setError('');
    try {
      await call(`projects/${projectId}/ai/images`, 'POST', { provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', prompt: imagePrompt, logicalId: imageId, name: imageName, type: imageType, ...(sourceVersionId ? { replaceVersionId: sourceVersionId } : {}), ...(useReferenceImage && sourceVersionId ? { sourceVersionId } : {}), confirmPaid: true, idempotencyKey: crypto.randomUUID() });
      setConfirmImageCost(false); setView('drafts'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function review(job: Job, action: 'approve'|'reject') {
    setBusy(true); setError('');
    try {
      await call(`ai/jobs/${job.id}/review`, 'POST', { action });
      await load();
      if (action === 'approve' && job.workflow === 'film_plan') await onPlanApplied();
      if (action === 'approve' && job.workflow === 'asset_image') await onImageReadyForReview();
      if (action === 'approve' && job.workflow === 'image_prompt_catalog') setCatalogRefreshKey(value => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function sendAlbumToInbox(job: Job) {
    setBusy(true); setError(''); setAlbumStatus('');
    try { const outcome = await call<{ moved: number }>(`ai/albums/${job.id}/send-to-inbox`, 'POST'); setAlbumStatus(`Bộ ${job.id}: đã chuyển ${outcome.moved} ảnh mới vào Review Inbox.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function retryAlbum(job: Job) {
    if (!window.confirm(`Thử lại album ${job.id} từ ảnh chưa xong? Lần gọi Seedream tiếp theo có thể phát sinh phí.`)) return;
    setBusy(true); setError(''); setAlbumStatus('');
    try { await call(`ai/albums/${job.id}/retry`, 'POST', { confirmPaid: true }); setAlbumStatus(`Đã xếp lại job ${job.id}; các ảnh đã tạo sẽ không gọi lại Seedream.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function copyByteplusPrompt() {
    const prompt = `Hãy viết kịch bản phim theo mẫu định dạng BytePlus trong tài liệu tham chiếu của dự án Film Studio.\n\nBrief phim:\n${JSON.stringify(brief, null, 2)}\nSố tập: ${episodeCount}. Thời lượng mỗi tập: ${episodeMinutes} phút. Ngôn ngữ lời thoại: ${dialogueLanguage}.\nYêu cầu bổ sung: ${planPrompt.trim()}\n\nĐịnh dạng đầu ra: dòng đầu 《Tên phim》; tiếp theo Outline: (1–3 câu) và Character Bios:. Mỗi tập bắt đầu bằng Episode n: Tên tập. Mỗi cảnh bắt đầu bằng Scene n-m + địa điểm + Day/Night + INT./EXT.; ghi Characters: tên các nhân vật; mỗi đoạn hành động/hình ảnh trên một dòng, có thể dùng △; mỗi lời thoại ghi Tên (Cảm xúc): Nội dung. Cảnh im lặng ghi [Cảnh không lời thoại.]. VO/OS được phép. Dùng 【Flashback】 và 【Flash Forward】 thành cặp mở/đóng. Nếu có bảng dựng shot, sau hành động và thoại của cảnh ghi từng khối: Shot n-m-xx | 00:00-00:05, Image: mô tả ảnh, Motion: chuyển động, Refs: tên-ảnh.png | tên-ảnh-khác.png. Tên Refs phải khớp file thật hoặc được báo là thiếu; không tự thay biến thể. Không viết lời dẫn ngoài kịch bản.\n\nNếu đã kết nối Film Studio MCP, đọc projectId=${projectId}, rồi gửi toàn bộ văn bản bằng film_submit_byteplus_script với idempotencyKey mới. Đây là bản nháp chờ người dùng duyệt, không tự duyệt. Nếu chưa kết nối MCP, trả kịch bản để tôi dán vào AI Studio.`;
    try { await navigator.clipboard.writeText(prompt); setScriptStatus('Đã sao chép prompt.'); }
    catch { setError('Không thể sao chép prompt.'); }
  }
  async function submitByteplus() {
    setBusy(true); setError(''); setScriptStatus('');
    try {
      await call(`projects/${projectId}/ai/scripts/byteplus`, 'POST', { text: scriptText, idempotencyKey: crypto.randomUUID() });
      await load(); setScriptStatus('Kịch bản hợp lệ, đã đưa vào bản nháp chờ duyệt.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <div className="ai-studio">
    <div className="subtabs" role="group" aria-label="Chức năng AI Studio">{([['drafts',`Chờ duyệt (${jobs.filter(job => job.status === 'READY' && job.workflow !== 'asset_album').length})`],['images','Tạo ảnh Seedream'],['production','Nhập 2 tệp'],['catalog','Prompt ảnh'],['byteplus','Kịch bản BytePlus'],['work','ChatGPT/Work'],['mock','Mock']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>{label}</button>)}</div>
    {view === 'work' && <div className="panel"><p className="eyebrow">MCP STUDIO</p><h2>Sáng tác trong ChatGPT/Work</h2><p>Kết nối Film Studio MCP trong ChatGPT/Work, gọi <code>film_open_studio</code> để mở giao diện dự án ngay trong hội thoại. Kịch bản BytePlus gửi bằng <code>film_submit_byteplus_script</code>; bộ prompt ảnh C/P/B/F gửi bằng <code>film_submit_image_prompt_catalog</code>. Cả hai chờ bạn duyệt trong AI Studio. Trong tab <strong>Prompt ảnh</strong>, chọn mã C/P/B/F rồi bấm <strong>Prompt ảnh cho ChatGPT Work / Seedance</strong> để lấy hướng dẫn riêng cho asset đó. Work có thể gọi <code>film_compose_seedance_portrait_prompt</code>, tạo PNG bằng khả năng tạo ảnh của ChatGPT nếu khả dụng, rồi gọi <code>film_upload_generated_image</code> với file thật. Ảnh sẽ chờ duyệt trong Review Inbox.</p><div className="inline-form"><a className="outline" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Mở ChatGPT ↗</a><TemplateDownloadIcon href="/templates/image-generation-work-sample.md" label="Tải prompt tạo ảnh" /><TemplateDownloadIcon href="/templates/script-audit-work-sample.md" label="Tải prompt kiểm tra kịch bản" /></div><p className="muted">Ảnh tạo trong ChatGPT Work rồi tải lên Film Studio không trở thành ảnh gốc tin cậy của ModelArk. Với chân dung cần dùng Seedance 2.0/2.5, tạo ảnh text-to-image bằng Seedream trong cùng tài khoản BytePlus hoặc làm theo các đường tài sản khác trong hướng dẫn BytePlus. Trong Work có thể gọi <code>film_get_prompt_template</code> để lấy cùng nội dung mẫu.</p></div>}
    {view === 'production' && <ProductionIntakePanel projectId={projectId} onImported={onPlanApplied} />}
    {view === 'catalog' && <ImagePromptCatalogPanel key={`${projectId}-${catalogRefreshKey}`} projectId={projectId} onDraftReady={onImageReadyForReview} />}
    {view === 'images' && <section className="panel ai-form"><p className="eyebrow">BYTEPLUS · SEEDREAM</p><h3>Tạo lại ảnh asset</h3><p>Dùng Seedream 5.0 Flash để tạo một ảnh PNG. Giá tham khảo $0.018/ảnh theo <a href="https://docs.byteplus.com/en/docs/modelark/model-pricing" target="_blank" rel="noopener noreferrer">bảng giá BytePlus ↗</a>; giá thực tế phụ thuộc tài khoản. Kết quả vào Chờ duyệt, sau đó Review Inbox và Asset Library.</p>
      <label>Prompt ảnh<textarea value={imagePrompt} maxLength={2000} rows={6} onChange={event => { setImagePrompt(event.target.value); setConfirmImageCost(false); }} placeholder="Mô tả rõ ngoại hình, trang phục, phong cách, góc máy của nhân vật..." /></label>
      <div className="brief-two"><label>Asset ID<input value={imageId} maxLength={80} onChange={event => setImageId(event.target.value)} placeholder="C01 hoặc CHAR_HERO_001" /></label><label>Tên nhân vật<input value={imageName} maxLength={120} onChange={event => setImageName(event.target.value)} placeholder="Tên nhân vật" /></label></div>
      <label>Loại asset<select value={imageType} onChange={event => setImageType(event.target.value)}><option value="CHARACTER">Nhân vật</option><option value="PROP">Props</option><option value="LOCATION">Bối cảnh</option><option value="COSTUME">Trang phục</option><option value="IMAGE">Ảnh khác</option></select></label>
      {sourceVersionId && <><p className="muted">Khi ảnh mới được duyệt trong Review Inbox, các scene, shot và frame đang dùng phiên bản này sẽ chuyển sang ảnh mới. Video đã tạo giữ nguyên để đối chiếu; shot liên quan được đánh dấu cần làm mới.</p><label className="paid-confirm"><input type="checkbox" checked={useReferenceImage} onChange={event => { setUseReferenceImage(event.target.checked); setConfirmImageCost(false); }} /> Dùng ảnh cũ làm tham chiếu để giữ ngoại hình</label></>}
      <p className="muted">Chế độ chỉ dùng prompt tạo ảnh gốc từ ModelArk có thể được Seedance nhận diện là đầu ra tin cậy trong cùng tài khoản. Dùng ảnh cũ làm tham chiếu giúp giữ ngoại hình nhưng kết quả image-to-image không thuộc nhóm text-to-image tin cậy của ModelArk. Không có chế độ nào bảo đảm vượt kiểm duyệt.</p>
      <label className="paid-confirm"><input type="checkbox" checked={confirmImageCost} onChange={event => setConfirmImageCost(event.target.checked)} /> Tôi xác nhận tạo 1 ảnh có thể phát sinh phí.</label>
      <button className="primary" type="button" disabled={busy || !confirmImageCost || !imagePrompt.trim() || !imageId.trim() || !imageName.trim()} onClick={() => void generateBytePlusImage()}>Tạo ảnh ứng viên bằng Seedream Flash</button>
    </section>}
    {view === 'byteplus' && <section className="panel ai-form"><p className="eyebrow">KỊCH BẢN</p><h3>Mẫu BytePlus từ tài liệu tham chiếu</h3><p>Điền lựa chọn sản xuất, sao chép prompt sang ChatGPT, rồi gửi văn bản trả về làm bản nháp. MCP đã kết nối có thể gửi trực tiếp. Hệ thống kiểm tra số cảnh, heading, nhân vật, hành động và thoại trước khi cho duyệt.</p>
      <div className="brief-two"><label>Số tập<input type="number" min={1} max={24} value={episodeCount} onChange={event => setEpisodeCount(Number(event.target.value))} /></label><label>Phút mỗi tập<input type="number" min={1} max={600} value={episodeMinutes} onChange={event => setEpisodeMinutes(Number(event.target.value))} /></label></div>
      <label>Ngôn ngữ lời thoại<input value={dialogueLanguage} maxLength={40} onChange={event => setDialogueLanguage(event.target.value)} /></label>
      <button className="outline" type="button" disabled={busy || episodeCount < 1 || episodeCount > 24 || episodeMinutes < 1 || !dialogueLanguage.trim()} onClick={() => void copyByteplusPrompt()}>Sao chép prompt kịch bản</button>
      <TemplateDownloadIcon href="/templates/byteplus-script-sample.txt" label="Tải kịch bản BytePlus mẫu" />
      <label>Dán kịch bản ChatGPT trả về<textarea value={scriptText} maxLength={100000} rows={10} onChange={event => setScriptText(event.target.value)} placeholder={'《Tên phim》\nOutline: ...\nCharacter Bios: ...\nEpisode 1\nScene 1-1 Day EXT. Riverside Plaza\nCharacters: Jack, Emily\n△ Hành động...\nJack (Happy): Lời thoại...'} /></label>
      <button className="primary" type="button" disabled={busy || !scriptText.trim()} onClick={() => void submitByteplus()}>Kiểm tra và gửi bản nháp</button>{scriptStatus && <p role="status">{scriptStatus}</p>}
    </section>}
    {view === 'mock' && <div className="ai-grid">
      <section className="panel ai-form"><h3>Kiểm tra luồng bằng Mock</h3><p>Brief: {brief.genre || 'Chưa chọn thể loại'} · {brief.targetDurationMin} phút · {brief.aspectRatio}. Mock tạo dữ liệu mẫu, không gọi mô hình AI.</p>
        <label>Prompt<textarea value={planPrompt} maxLength={2000} rows={4} onChange={event => setPlanPrompt(event.target.value)} /></label>
        <button className="primary" disabled={busy || !planPrompt.trim()} onClick={() => void submit('plans')}>Tạo bản nháp mẫu</button>
      </section>
      <section className="panel ai-form"><h3>Hình làm asset</h3><p>Ảnh được xem trước rồi đưa vào Review Inbox; chỉ sau khi duyệt mới xuất hiện ở Asset Library.</p>
        <label>Prompt ảnh<textarea value={imagePrompt} maxLength={2000} rows={4} onChange={event => setImagePrompt(event.target.value)} placeholder="Nhân vật, bối cảnh, ánh sáng, góc máy..." /></label>
        <div className="brief-two"><label>Asset ID<input value={imageId} onChange={event => setImageId(event.target.value)} placeholder="CHAR_HERO_001" /></label><label>Tên asset<input value={imageName} onChange={event => setImageName(event.target.value)} placeholder="Nhân vật chính" /></label></div>
        <label>Loại<select value={imageType} onChange={event => setImageType(event.target.value)}><option>CHARACTER</option><option>PROP</option><option>LOCATION</option><option>COSTUME</option><option>IMAGE</option></select></label>
        <button className="primary" disabled={busy || !imagePrompt.trim() || !imageId.trim() || !imageName.trim()} onClick={() => void submit('images')}>Tạo ảnh mẫu</button>
      </section>
    </div>}
    {error && <div className="error" role="alert">{error}</div>}
    {view === 'drafts' && <>
    <div className="section-head"><h2>Bản nháp gần đây</h2></div>
    {jobs.length === 0 && <div className="empty">Chưa có bản nháp AI Studio.</div>}
    {jobs.map(job => <article className="panel ai-job" key={job.id}><div className="batch-head"><strong>{job.workflow === 'film_plan' ? 'Cốt truyện' : job.workflow === 'image_prompt_catalog' ? 'Bộ prompt ảnh' : job.workflow === 'asset_album' ? 'Tạo lại bộ ảnh' : 'Hình asset'} · {job.provider === 'mock' ? 'Mock' : job.model}</strong><span>{job.status}</span></div>
      {job.error && <p className="error">{job.error}</p>}
      {job.workflow === 'asset_album' && <><p>Job {job.id} · {job.result?.completed || 0}/{job.result?.total || 0} ảnh đã tạo theo thứ tự{job.result?.lastFileName ? ` · mới nhất: ${job.result.lastFileName}` : ''}.</p><p className="muted">Mỗi ảnh là bản ứng viên; khi đưa vào Review Inbox, chọn các ảnh của batch rồi duyệt để cập nhật từng phiên bản liên kết.</p><div className="inline-form">{(job.result?.completed || 0) > 0 && <button className="outline" disabled={busy} onClick={() => void sendAlbumToInbox(job)}>Đưa ảnh đã tạo vào Review Inbox</button>}{job.status === 'FAILED' && <button className="outline" disabled={busy} onClick={() => void retryAlbum(job)}>Thử lại phần còn thiếu (có phí)</button>}</div></>}
      {job.workflow === 'film_plan' && job.result?.episodes && <><h3>{job.result.title}</h3>{job.result.sourceFormat === 'byteplus' && <p className="muted">Kịch bản theo mẫu BytePlus · {job.result.episodes.length} tập · {job.result.episodes.flatMap(ep => ep.scenes).reduce((count, scene) => count + (scene.shots?.length || 0), 0)} shot đã khai báo</p>}<p><strong>Logline:</strong> {job.result.logline}</p><p>{job.result.synopsis}</p>{job.result.characterBios && <details><summary>Nhân vật</summary><p>{job.result.characterBios}</p></details>}{job.result.episodes.map((ep, index) => <details key={index} open={index === 0}><summary>{ep.title} · {ep.scenes.length} cảnh</summary>{ep.scenes.map((scene, sceneIndex) => <div className="ai-scene" key={sceneIndex}><strong>{sceneIndex + 1}. {scene.title} · {scene.shots?.length || 0} shot</strong>{scene.heading && <p className="muted">{scene.heading} · {scene.characters?.join(', ')}</p>}<p>{scene.action}</p>{scene.dialogue && <small>{scene.dialogue}</small>}{scene.shots?.map(shot => <details key={shot.sourceShotNumber}><summary>{shot.sourceShotNumber} · {shot.referenceFileNames.length} ảnh tham chiếu</summary><p>Ảnh tĩnh: {shot.imagePrompt}</p><p>Chuyển động: {shot.motionPrompt}</p><small>Ảnh: {shot.referenceFileNames.join(' · ')}</small></details>)}</div>)}</details>)}{job.result.rawScript && <details><summary>Văn bản gốc</summary><pre>{job.result.rawScript}</pre></details>}</>}
      {job.workflow === 'asset_image' && job.result?.storageKey && <><img className="ai-preview" alt={`Ảnh ứng viên ${job.input.name || ''}`} src={`/api/studio/ai/jobs/${job.id}/image`} /><p>{job.input.logicalId} · {job.input.name}</p><p>{job.input.prompt}</p></>}
      {job.workflow === 'image_prompt_catalog' && job.result?.text && <><p><strong>{job.result.title}</strong> · {job.result.entryCount} mục · {job.result.sceneCount} cảnh</p><details><summary>Xem toàn bộ prompt ảnh</summary><pre>{job.result.text}</pre></details></>}
      {job.status === 'READY' && job.workflow !== 'asset_album' && <div className="review-actions"><button disabled={busy} onClick={() => void review(job, 'reject')}>Từ chối</button><button className="primary" disabled={busy} onClick={() => void review(job, 'approve')}>{job.workflow === 'film_plan' ? 'Duyệt và tạo cảnh' : job.workflow === 'image_prompt_catalog' ? 'Duyệt bộ prompt ảnh' : 'Đưa vào Review Inbox'}</button></div>}
      {job.status === 'REVIEW' && <p>Ảnh đang chờ duyệt trong Review Inbox.</p>}
    </article>)}
    {albumStatus && <p role="status">{albumStatus}</p>}
    </>}
  </div>;
}
