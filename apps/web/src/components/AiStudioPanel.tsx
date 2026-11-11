'use client';
import { useCallback, useEffect, useState } from 'react';
import type { ProjectBrief } from './ProjectBriefForm';

type Plan = { title: string; logline: string; synopsis: string; episodes: { title: string; scenes: { title: string; action: string; dialogue: string }[] }[] };
type Job = { id: string; workflow: string; provider: string; model: string; status: string; error?: string; result?: Plan & { storageKey?: string }; input: { prompt?: string; logicalId?: string; name?: string } };
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json(); if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`); return data;
}

export function AiStudioPanel({ projectId, brief, onPlanApplied, onImageReadyForReview }: { projectId: string; brief: ProjectBrief; onPlanApplied: () => Promise<void>; onImageReadyForReview: () => Promise<void> }) {
  const [jobs, setJobs] = useState<Job[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [planProvider, setPlanProvider] = useState<'mock'|'openai'>('mock'), [planModel, setPlanModel] = useState('mock-plan'), [planPrompt, setPlanPrompt] = useState('Tạo cốt truyện và ba cảnh mở đầu dựa trên nội dung phim.');
  const [imageProvider, setImageProvider] = useState<'mock'|'openai'>('mock'), [imageModel, setImageModel] = useState('mock-image'), [imagePrompt, setImagePrompt] = useState(''), [imageId, setImageId] = useState(''), [imageName, setImageName] = useState(''), [imageType, setImageType] = useState('CHARACTER');
  const [confirmPlan, setConfirmPlan] = useState(false), [confirmImage, setConfirmImage] = useState(false);
  const load = useCallback(async () => { try { const all = await call<Job[]>(`projects/${projectId}/jobs`); setJobs(all.filter(job => ['film_plan','asset_image'].includes(job.workflow))); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } }, [projectId]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [load]);
  async function submit(kind: 'plans'|'images') {
    setBusy(true); setError('');
    try {
      if (kind === 'plans') await call(`projects/${projectId}/ai/plans`, 'POST', { provider: planProvider, model: planModel, instruction: planPrompt, confirmPaid: confirmPlan, idempotencyKey: crypto.randomUUID() });
      else await call(`projects/${projectId}/ai/images`, 'POST', { provider: imageProvider, model: imageModel, prompt: imagePrompt, logicalId: imageId, name: imageName, type: imageType, confirmPaid: confirmImage, idempotencyKey: crypto.randomUUID() });
      await load();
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
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function copyBrief() {
    try { await navigator.clipboard.writeText(`Tạo ý tưởng phim dựa trên brief sau. Chỉ gửi bản nháp để tôi duyệt.\n${JSON.stringify(brief, null, 2)}`); }
    catch { setError('Không thể sao chép brief.'); }
  }
  return <div className="ai-studio">
    <div className="panel"><p className="eyebrow">AI STUDIO</p><h2>Phác thảo phim trong web</h2><p>Nhập prompt tại đây. Kết quả là bản nháp để xem và duyệt. Chế độ Mock kiểm tra luồng, không tạo nội dung bằng AI. OpenAI dùng API key trên server khi được bật.</p><div className="inline-form"><button className="outline" type="button" onClick={() => void copyBrief()}>Sao chép brief</button><a className="outline" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Mở ChatGPT ↗</a></div><p className="muted">ChatGPT mở ở cửa sổ riêng. Tích hợp ChatGPT Work hai chiều cần MCP qua HTTPS và OAuth; bản local hiện chỉ hỗ trợ MCP development.</p></div>
    <div className="ai-grid">
      <section className="panel ai-form"><h3>Cốt truyện và cảnh</h3><p>Brief: {brief.genre || 'Chưa chọn thể loại'} · {brief.targetDurationMin} phút · {brief.aspectRatio}</p>
        <label>Prompt<textarea value={planPrompt} maxLength={2000} rows={4} onChange={event => setPlanPrompt(event.target.value)} /></label>
        <div className="brief-two"><label>Chế độ<select value={planProvider} onChange={event => { const value = event.target.value as 'mock'|'openai'; setPlanProvider(value); setPlanModel(value === 'mock' ? 'mock-plan' : ''); setConfirmPlan(false); }}><option value="mock">Mock, miễn phí</option><option value="openai">OpenAI API</option></select></label><label>Model ID<input value={planModel} onChange={event => setPlanModel(event.target.value)} placeholder="Model được tài khoản hỗ trợ" /></label></div>
        {planProvider === 'openai' && <label className="paid-confirm"><input type="checkbox" checked={confirmPlan} onChange={event => setConfirmPlan(event.target.checked)} /> Tôi đồng ý gửi brief và prompt tới OpenAI; request có thể tính phí. Giá chưa được ước tính trong pilot.</label>}
        <button className="primary" disabled={busy || !planPrompt.trim() || !planModel.trim() || (planProvider === 'openai' && !confirmPlan)} onClick={() => void submit('plans')}>Tạo bản nháp cốt truyện</button>
      </section>
      <section className="panel ai-form"><h3>Hình làm asset</h3><p>Ảnh được xem trước rồi đưa vào Review Inbox; chỉ sau khi duyệt mới xuất hiện ở Asset Library.</p>
        <label>Prompt ảnh<textarea value={imagePrompt} maxLength={2000} rows={4} onChange={event => setImagePrompt(event.target.value)} placeholder="Nhân vật, bối cảnh, ánh sáng, góc máy..." /></label>
        <div className="brief-two"><label>Asset ID<input value={imageId} onChange={event => setImageId(event.target.value)} placeholder="CHAR_HERO_001" /></label><label>Tên asset<input value={imageName} onChange={event => setImageName(event.target.value)} placeholder="Nhân vật chính" /></label></div>
        <div className="brief-two"><label>Loại<select value={imageType} onChange={event => setImageType(event.target.value)}><option>CHARACTER</option><option>PROP</option><option>LOCATION</option><option>COSTUME</option><option>IMAGE</option></select></label><label>Chế độ<select value={imageProvider} onChange={event => { const value = event.target.value as 'mock'|'openai'; setImageProvider(value); setImageModel(value === 'mock' ? 'mock-image' : 'gpt-image-2.5-flare'); setConfirmImage(false); }}><option value="mock">Mock, miễn phí</option><option value="openai">OpenAI API</option></select></label></div>
        {imageProvider === 'openai' && <><label>Image model ID<input value={imageModel} onChange={event => setImageModel(event.target.value)} /></label><label className="paid-confirm"><input type="checkbox" checked={confirmImage} onChange={event => setConfirmImage(event.target.checked)} /> Tôi đồng ý gửi prompt và thông tin phim tới OpenAI; request có thể tính phí.</label></>}
        <button className="primary" disabled={busy || !imagePrompt.trim() || !imageId.trim() || !imageName.trim() || (imageProvider === 'openai' && !confirmImage)} onClick={() => void submit('images')}>Tạo ảnh ứng viên</button>
      </section>
    </div>
    {error && <div className="error" role="alert">{error}</div>}
    <div className="section-head"><h2>Bản nháp gần đây</h2></div>
    {jobs.length === 0 && <div className="empty">Chưa có bản nháp AI Studio.</div>}
    {jobs.map(job => <article className="panel ai-job" key={job.id}><div className="batch-head"><strong>{job.workflow === 'film_plan' ? 'Cốt truyện' : 'Hình asset'} · {job.provider === 'mock' ? 'Mock' : job.model}</strong><span>{job.status}</span></div>
      {job.error && <p className="error">{job.error}</p>}
      {job.workflow === 'film_plan' && job.result?.episodes && <><h3>{job.result.title}</h3><p><strong>Logline:</strong> {job.result.logline}</p><p>{job.result.synopsis}</p>{job.result.episodes.map((ep, index) => <details key={index} open><summary>{ep.title} · {ep.scenes.length} cảnh</summary>{ep.scenes.map((scene, sceneIndex) => <div className="ai-scene" key={sceneIndex}><strong>{sceneIndex + 1}. {scene.title}</strong><p>{scene.action}</p>{scene.dialogue && <small>{scene.dialogue}</small>}</div>)}</details>)}</>}
      {job.workflow === 'asset_image' && job.result?.storageKey && <><img className="ai-preview" alt={`Ảnh ứng viên ${job.input.name || ''}`} src={`/api/studio/ai/jobs/${job.id}/image`} /><p>{job.input.logicalId} · {job.input.name}</p><p>{job.input.prompt}</p></>}
      {job.status === 'READY' && <div className="review-actions"><button disabled={busy} onClick={() => void review(job, 'reject')}>Từ chối</button><button className="primary" disabled={busy} onClick={() => void review(job, 'approve')}>{job.workflow === 'film_plan' ? 'Duyệt và tạo cảnh' : 'Đưa vào Review Inbox'}</button></div>}
      {job.status === 'REVIEW' && <p>Ảnh đang chờ duyệt trong Review Inbox.</p>}
    </article>)}
  </div>;
}
