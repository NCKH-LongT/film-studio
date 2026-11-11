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
  const [planPrompt, setPlanPrompt] = useState('Tạo cốt truyện và ba cảnh mở đầu dựa trên nội dung phim.');
  const [imagePrompt, setImagePrompt] = useState(''), [imageId, setImageId] = useState(''), [imageName, setImageName] = useState(''), [imageType, setImageType] = useState('CHARACTER');
  const load = useCallback(async () => { try { const all = await call<Job[]>(`projects/${projectId}/jobs`); setJobs(all.filter(job => ['film_plan','asset_image'].includes(job.workflow))); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } }, [projectId]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [load]);
  async function submit(kind: 'plans'|'images') {
    setBusy(true); setError('');
    try {
      if (kind === 'plans') await call(`projects/${projectId}/ai/plans`, 'POST', { provider: 'mock', model: 'mock-plan', instruction: planPrompt, idempotencyKey: crypto.randomUUID() });
      else await call(`projects/${projectId}/ai/images`, 'POST', { provider: 'mock', model: 'mock-image', prompt: imagePrompt, logicalId: imageId, name: imageName, type: imageType, idempotencyKey: crypto.randomUUID() });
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
    try { await navigator.clipboard.writeText(`Dùng Film Studio MCP. Đọc trạng thái projectId=${projectId}, rồi tạo ý tưởng phim dựa trên brief sau. Gửi dàn ý và cảnh bằng film_submit_film_plan dưới dạng bản nháp để tôi duyệt.\n${JSON.stringify(brief, null, 2)}`); }
    catch { setError('Không thể sao chép brief.'); }
  }
  return <div className="ai-studio">
    <div className="panel"><p className="eyebrow">MCP STUDIO</p><h2>Sáng tác trong ChatGPT/Work</h2><p>Kết nối Film Studio MCP trong ChatGPT/Work, gọi <code>film_open_studio</code> để mở giao diện dự án ngay trong hội thoại. Gửi dàn ý bằng <code>film_submit_film_plan</code>; bản nháp sẽ hiện bên dưới để duyệt. Metadata ảnh qua <code>film_push_asset_metadata</code> cần tải tệp ảnh thật trước khi duyệt asset.</p><div className="inline-form"><button className="outline" type="button" onClick={() => void copyBrief()}>Sao chép yêu cầu MCP</button><a className="outline" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Mở ChatGPT ↗</a></div><p className="muted">Gateway local chỉ dùng để phát triển. ChatGPT/Work cần kết nối MCP qua HTTPS/OAuth hoặc tunnel được tài khoản hỗ trợ.</p></div>
    <div className="ai-grid">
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
