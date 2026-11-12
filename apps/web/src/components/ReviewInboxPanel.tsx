'use client';
import { useState } from 'react';
import { DriveImporter } from './DriveImporter';
import { ZipImporter } from './ZipImporter';
import { FolderImporter } from './FolderImporter';

export type ImportItem = { id: string; logicalId: string; name: string; type: string; markdown?: string; normalizedData?: Record<string, unknown>; mediaState: string; reviewStatus: string; storageKey?: string; error?: string | null };
export type Batch = { id: string; sourceType: string; status: string; createdAt: string; sourceUrl?: string | null; error?: string | null; items: ImportItem[] };
type View = 'queue' | 'drive' | 'upload';

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { method, headers: body instanceof FormData ? undefined : { 'content-type': 'application/json' }, body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
  return data as T;
}

export function ReviewInboxPanel({ projectId, batches, canReview, canEdit, onChanged }: { projectId: string; batches: Batch[]; canReview: boolean; canEdit: boolean; onChanged: () => Promise<void> }) {
  const [view, setView] = useState<View>('queue');
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [logicalId, setLogicalId] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetType, setAssetType] = useState('CHARACTER');
  const [document, setDocument] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const pending = batches.flatMap(batch => batch.items).filter(item => item.reviewStatus === 'PENDING');
  const visible = filter === 'PENDING' ? batches.map(batch => ({ ...batch, items: batch.items.filter(item => item.reviewStatus === 'PENDING') })).filter(batch => batch.items.length) : batches;
  const visiblePendingIds = visible.flatMap(batch => batch.items).filter(item => item.reviewStatus === 'PENDING').map(item => item.id);
  const toggle = (id: string) => setSelectedIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const run = async (action: () => Promise<void>) => { setBusy(true); setError(''); setStatus(''); try { await action(); await onChanged(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const upload = (itemId: string, file: File) => run(async () => { const body = new FormData(); body.append('file', file); await request(`imports/items/${itemId}/upload`, 'POST', body); setStatus('Đã tải ảnh vào mục chờ duyệt.'); });
  const review = (itemId: string, action: 'approve' | 'reject') => run(async () => { await request(`imports/items/${itemId}/review`, 'POST', { action }); setSelectedIds(current => current.filter(id => id !== itemId)); setStatus(action === 'approve' ? 'Đã duyệt ảnh.' : 'Đã từ chối ảnh.'); });
  const remove = (item: ImportItem) => {
    if (!window.confirm(`Xóa ảnh nháp "${item.name}" và tệp đã tải lên?`)) return;
    void run(async () => { await request(`imports/items/${item.id}`, 'DELETE'); setSelectedIds(current => current.filter(id => id !== item.id)); setStatus('Đã xóa ảnh nháp.'); });
  };
  const reviewSelected = (action: 'approve' | 'reject') => run(async () => {
    if (action === 'reject' && !window.confirm(`Từ chối ${selectedIds.length} mục đã chọn?`)) return;
    const ids = selectedIds.filter(id => pending.some(item => item.id === id));
    let success = 0;
    const failures: string[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const result = await request<{ succeeded: string[]; failed: { id: string; message: string }[] }>(`projects/${projectId}/imports/review`, 'POST', { itemIds: ids.slice(offset, offset + 100), action });
      success += result.succeeded.length;
      failures.push(...result.failed.map(item => `${item.id}: ${item.message}`));
    }
    setSelectedIds([]);
    setStatus(`Đã ${action === 'approve' ? 'duyệt' : 'từ chối'} ${success} mục.${failures.length ? ` ${failures.length} mục lỗi.` : ''}`);
    if (failures.length) setError(failures.slice(0, 5).join('; '));
  });
  const addAsset = () => run(async () => {
    if (!logicalId.trim() || !assetName.trim() || (!document && !image)) throw new Error('Nhập ID, tên và chọn ít nhất một tệp');
    const batch = await request<Batch>(`projects/${projectId}/imports`, 'POST', { sourceType: 'web', idempotencyKey: crypto.randomUUID() });
    const item = await request<ImportItem>(`imports/batches/${batch.id}/items`, 'POST', { logicalId, name: assetName, type: assetType, markdown: document ? await document.text() : undefined, path: document?.name, requiresBinary: !!image });
    if (image) { const body = new FormData(); body.append('file', image); await request(`imports/items/${item.id}/upload`, 'POST', body); }
    setLogicalId(''); setAssetName(''); setDocument(null); setImage(null); setView('queue'); setStatus('Đã thêm asset vào hàng chờ duyệt.');
  });

  return <section aria-label="Review Inbox">
    <div className="subtabs" role="group" aria-label="Nhập và duyệt tài sản">
      <button type="button" aria-pressed={view === 'queue'} className={view === 'queue' ? 'active' : ''} onClick={() => setView('queue')}>Chờ duyệt <span>{pending.length}</span></button>
      {canEdit && <button type="button" aria-pressed={view === 'drive'} className={view === 'drive' ? 'active' : ''} onClick={() => setView('drive')}>Google Drive</button>}
      {canEdit && <button type="button" aria-pressed={view === 'upload'} className={view === 'upload' ? 'active' : ''} onClick={() => setView('upload')}>Tải thư mục / tệp</button>}
    </div>
    {view === 'drive' && canEdit && <DriveImporter projectId={projectId} batches={batches} onImported={onChanged} />}
    {view === 'upload' && canEdit && <><FolderImporter projectId={projectId} onImported={onChanged} /><ZipImporter projectId={projectId} onImported={onChanged} /><div className="panel import-form"><h3>Thêm asset</h3><p className="muted">Chọn mô tả Markdown/JSON/YAML, ảnh tham chiếu hoặc cả hai.</p><div className="form-grid"><label>Asset ID<input value={logicalId} onChange={event => setLogicalId(event.target.value)} placeholder="CHAR_LIA_001" /></label><label>Tên<input value={assetName} onChange={event => setAssetName(event.target.value)} placeholder="Lia" /></label><label>Loại<select value={assetType} onChange={event => setAssetType(event.target.value)}><option>CHARACTER</option><option>PROP</option><option>LOCATION</option><option>COSTUME</option></select></label><label>Tài liệu<input type="file" accept=".md,.markdown,.json,.yaml,.yml,text/markdown,application/json" onChange={event => setDocument(event.target.files?.[0] || null)} /></label><label>Ảnh<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => setImage(event.target.files?.[0] || null)} /></label></div><button className="primary" disabled={busy} onClick={() => void addAsset()}>Đưa vào Review Inbox</button></div></>}
    {view === 'queue' && <><div className="review-toolbar"><label>Lọc trạng thái<select value={filter} onChange={event => setFilter(event.target.value as 'PENDING' | 'ALL')}><option value="PENDING">Chờ duyệt</option><option value="ALL">Tất cả</option></select></label>{canReview && <><button className="outline" disabled={busy || !visiblePendingIds.length} onClick={() => setSelectedIds(visiblePendingIds)}>Chọn tất cả đang hiện</button><button className="outline" disabled={busy || !selectedIds.length} onClick={() => setSelectedIds([])}>Bỏ chọn</button><button className="primary" disabled={busy || !selectedIds.length} onClick={() => void reviewSelected('approve')}>Duyệt {selectedIds.length} mục</button><button className="outline" disabled={busy || !selectedIds.length} onClick={() => void reviewSelected('reject')}>Từ chối đã chọn</button></>}</div>
      {!visible.length && <div className="empty">{filter === 'PENDING' ? 'Không có mục nào chờ duyệt.' : 'Chưa có lượt nhập.'}</div>}
      {visible.map(batch => <section key={batch.id} className="batch"><div className="batch-head"><strong>{batch.sourceType.toUpperCase()} · {batch.items.length} mục</strong><span>{new Date(batch.createdAt).toLocaleString()}</span></div>{batch.items.map(item => <article key={item.id} className="review-item">{canReview && item.reviewStatus === 'PENDING' && <input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggle(item.id)} aria-label={`Chọn ${item.name}`} />}<div className="review-icon">{item.storageKey ? <img alt={`Ảnh chờ duyệt ${item.name}`} src={`/api/studio/imports/items/${item.id}/media`} loading="lazy" /> : '≡'}</div><div className="review-details"><strong>{item.name}</strong><small>{item.logicalId} · {item.type} · {item.mediaState}</small>{item.error && <p className="error" role="alert">{item.error}</p>}{item.markdown && <details><summary>Xem tài liệu</summary><pre>{item.markdown}</pre></details>}{item.normalizedData && Object.keys(item.normalizedData).length > 0 && <details><summary>Thuộc tính</summary><pre>{JSON.stringify(item.normalizedData, null, 2)}</pre></details>}</div><span className={`badge ${item.reviewStatus.toLowerCase()}`}>{item.reviewStatus}</span><div className="review-actions">{canReview && item.reviewStatus === 'PENDING' && <>{item.mediaState === 'PENDING_BINARY' && <label className="outline">Tải ảnh còn thiếu<input type="file" accept="image/png,image/jpeg,image/webp" className="file-input-hidden" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(item.id, file); event.target.value = ''; }} /></label>}<button disabled={busy} onClick={() => void review(item.id, 'reject')}>Từ chối</button><button className="primary" disabled={busy || item.mediaState === 'PENDING_BINARY'} onClick={() => void review(item.id, 'approve')}>Duyệt</button></>}{canEdit && item.reviewStatus !== 'APPROVED' && <button className="danger-outline" disabled={busy} onClick={() => remove(item)}>Xóa nháp</button>}</div></article>)}</section>)}
    </>}
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
