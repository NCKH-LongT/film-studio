'use client';
import { useEffect, useState, type CSSProperties } from 'react';
import { seedanceRejectedImageIndexes } from '@film/schemas';
import { sourceLabel, type ImageProvenance } from './video-image-source';

type Kind = 'drive' | 'generation' | 'render' | 'extract';
type Job = { id: string; kind: Kind; status: string; title: string; detail: string; createdAt: string; updatedAt?: string; stage?: string | null; progress: number; error?: string | null };
type Event = { at: string; level: 'info' | 'warn' | 'error'; stage: string; message: string; progress?: number };
type JobDetail = Job & { work: Record<string, unknown>; events: Event[]; expiresInSeconds: number };
type VideoReference = ImageProvenance & { contentIndex: number; transferRecorded?: boolean };
const active = new Set(['QUEUED', 'PROCESSING']);
const statusLabel: Record<string, string> = { QUEUED: 'Chờ chạy', PROCESSING: 'Đang chạy', READY: 'Hoàn tất', PARTIAL: 'Hoàn tất một phần', FAILED: 'Thất bại', REVIEW: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối' };
const kindLabel: Record<Kind, string> = { drive: 'Drive', generation: 'AI / Video', render: 'Render', extract: 'Frame' };
const time = (value: string) => new Date(value).toLocaleString('vi-VN');

async function get<T>(projectId: string, suffix = '', signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/studio/projects/${encodeURIComponent(projectId)}/monitor/jobs${suffix}`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`Không tải được job (HTTP ${response.status})`);
  return response.json() as Promise<T>;
}

export function JobMonitorPanel({ projectId }: { projectId: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selected, setSelected] = useState<{ kind: Kind; id: string } | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [detailOpen, setDetailOpen] = useState(true);
  const [detailWidth, setDetailWidth] = useState(50);
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        try { const list = await get<Job[]>(projectId, '', controller.signal); if (!stopped) { setJobs(list); setError(''); } }
        catch (cause) { if (!stopped) setError(cause instanceof Error ? cause.message : 'Không tải được danh sách job'); }
      }
      if (!stopped) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [projectId, refreshTick]);
  useEffect(() => {
    if (!selected) return;
    let stopped = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        try { const value = await get<JobDetail>(projectId, `/${selected.kind}/${encodeURIComponent(selected.id)}`, controller.signal); if (!stopped) { setDetail(value); setError(''); } }
        catch (cause) { if (!stopped) setError(cause instanceof Error ? cause.message : 'Không tải được chi tiết job'); }
      }
      if (!stopped) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [projectId, selected, refreshTick]);
  const shown = filter === 'active' ? jobs.filter(job => active.has(job.status)) : jobs;
  const count = jobs.filter(job => active.has(job.status)).length;
  const referenceImages = Array.isArray(detail?.work.referenceImages) ? detail.work.referenceImages as VideoReference[] : [];
  const rejectedIndexes = detail?.work.provider === 'seedance' && detail.error ? seedanceRejectedImageIndexes(detail.error) : [];
  return <section className="job-monitor">
    <div className="section-head"><div><p className="eyebrow">JOB MONITOR</p><h2>Tác vụ nền</h2></div><span>{count} đang chờ hoặc chạy</span></div>
    <p className="muted">Theo dõi tiến độ tự động. Log được giữ tạm trong Redis và tự xóa sau thời hạn cấu hình; trạng thái job vẫn được lưu trong dự án.</p>
    <div className="job-controls"><div className="segmented" role="group" aria-label="Lọc job"><button type="button" aria-pressed={filter === 'active'} className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>Đang chạy ({count})</button><button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Tất cả ({jobs.length})</button></div><button type="button" className="outline" onClick={() => setRefreshTick(value => value + 1)}>Tải lại</button></div>
    {error && <div role="alert" className="error-banner">{error}</div>}
    <div className="job-panel-actions">{detailOpen && <label className="job-width-control">Rộng cột chi tiết<input type="range" min={35} max={65} step={5} value={detailWidth} onChange={event => setDetailWidth(Number(event.target.value))} aria-label="Điều chỉnh độ rộng cột chi tiết" /></label>}<button type="button" className="outline" aria-expanded={detailOpen} onClick={() => setDetailOpen(value => !value)}>{detailOpen ? 'Ẩn chi tiết ›' : '‹ Hiện chi tiết'}</button></div>
    <div className={`job-layout ${detailOpen ? '' : 'job-layout-collapsed'}`} style={{ '--job-detail-width': `${detailWidth}%` } as CSSProperties}><div className="job-list">
      {shown.length === 0 && <div className="empty">{filter === 'active' ? 'Chưa có job đang chạy.' : 'Chưa có job nào trong dự án.'}</div>}
      {shown.map(job => <button type="button" key={`${job.kind}:${job.id}`} aria-pressed={selected?.id === job.id && selected.kind === job.kind} className={`job-row ${selected?.id === job.id && selected.kind === job.kind ? 'selected' : ''}`} onClick={() => { setSelected({ kind: job.kind, id: job.id }); setDetail(null); }}>
        <span className="job-row-top"><strong>{job.title}</strong><span className={`job-status ${job.status.toLowerCase()}`}>{statusLabel[job.status] || job.status}</span></span>
        <span className="job-meta">{kindLabel[job.kind]} · {job.detail} · {time(job.createdAt)}</span>
        <span className="job-stage">{job.stage || (job.status === 'QUEUED' ? 'Đang chờ worker' : 'Chưa có log')} · {job.progress}%</span>
        <span className="job-progress" aria-label={`Tiến độ ${job.progress}%`}><span style={{ width: `${job.progress}%` }} /></span>
      </button>)}
    </div>{detailOpen && <div className="panel job-detail">
      {!selected && <p className="muted">Chọn một job để xem công việc và nhật ký.</p>}
      {selected && !detail && <p className="muted">Đang tải chi tiết…</p>}
      {detail && <>
        <div className="job-detail-heading"><div><p className="eyebrow">{kindLabel[detail.kind]} · {detail.id}</p><h2>{detail.title}</h2></div><span className={`job-status ${detail.status.toLowerCase()}`}>{statusLabel[detail.status] || detail.status}</span></div>
        <p>{detail.detail}</p><p className="muted">Bắt đầu: {time(detail.createdAt)} · Bước: {detail.stage || 'Chưa có'}</p>
        {detail.error && <div role="alert" className="error">{detail.error}</div>}
        <h3>Công việc</h3><dl className="job-work">{Object.entries(detail.work).filter(([key]) => key !== 'referenceImages').map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>)}</dl>
        {!!referenceImages.length && <div className="job-reference-images"><h3>Ảnh đã gửi tới provider</h3><p className="muted">Số ảnh tương ứng với <code>content[n]</code> trong lỗi ModelArk. Bấm tên để xem ảnh đã duyệt.</p><ol>{referenceImages.map(item => <li key={item.contentIndex} className={rejectedIndexes.includes(item.contentIndex) ? 'rejected' : ''}><a href={`/api/studio/assets/versions/${item.assetVersionId}/media`} target="_blank" rel="noopener noreferrer">#{item.contentIndex} · {item.fileName} ↗</a><small className="video-image-source">{item.transferRecorded ? sourceLabel(item) : `Job cũ chưa lưu cách gửi; trạng thái hiện tại: ${sourceLabel(item)}`}{!item.isCurrent ? " · Phiên bản cũ" : ""}</small>{rejectedIndexes.includes(item.contentIndex) && <strong>ModelArk từ chối: có thể chứa người thật</strong>}</li>)}</ol>{!!rejectedIndexes.length && <p><a href="https://docs.byteplus.com/en/docs/ModelArk/seedance-portrait-asset-guide" target="_blank" rel="noopener noreferrer">Quy trình ảnh chân dung của ModelArk ↗</a></p>}</div>}
        <div className="job-log-title"><h3>Nhật ký ({detail.events.length})</h3><small>{detail.expiresInSeconds > 0 ? `Tự xóa sau khoảng ${Math.ceil(detail.expiresInSeconds / 3600)} giờ` : 'Chưa có log hoặc đã hết hạn'}</small></div>
        <ol className="job-events">{detail.events.map((event, index) => <li key={`${event.at}:${index}`} className={event.level}><time dateTime={event.at}>{time(event.at)}</time><strong>{event.stage}</strong><span>{event.message}</span>{event.progress !== undefined && <em>{event.progress}%</em>}</li>)}</ol>
        {!detail.events.length && <p className="muted">Job này chưa ghi log, hoặc log đã tự hết hạn.</p>}
      </>}
    </div>}</div>
  </section>;
}
