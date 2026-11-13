'use client';
import { useEffect, useState } from 'react';
import { DriveImporter } from './DriveImporter';
import { ZipImporter } from './ZipImporter';
import { FolderImporter } from './FolderImporter';
import { groupReviewEntries, hasImportProblem, isReviewReady, type ReviewEntry } from './review-inbox-groups';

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
  const [filter, setFilter] = useState<'PENDING' | 'PROBLEMS' | 'ALL'>('PENDING');
  const [sectionFilter, setSectionFilter] = useState('ALL');
  const [openGroupKey, setOpenGroupKey] = useState('');
  const [focusItemId, setFocusItemId] = useState('');
  useEffect(() => {
    if (!openGroupKey) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenGroupKey(''); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [openGroupKey]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [staleIds, setStaleIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [logicalId, setLogicalId] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetType, setAssetType] = useState('CHARACTER');
  const [document, setDocument] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const pending = batches.flatMap(batch => batch.items).filter(item => item.reviewStatus === 'PENDING');
  const entries: ReviewEntry<ImportItem>[] = batches.flatMap(batch => batch.items.map(item => ({ item, batch })));
  const filteredEntries = entries.filter(({ item }) => filter === 'ALL' || (filter === 'PENDING' ? item.reviewStatus === 'PENDING' : hasImportProblem(item)));
  const sections = groupReviewEntries(filteredEntries).filter(section => sectionFilter === 'ALL' || section.key === sectionFilter);
  const openGroup = sections.flatMap(section => section.groups).find(group => group.key === openGroupKey);
  const focusedEntry = openGroup?.entries.find(entry => entry.item.id === focusItemId) || openGroup?.entries[0];
  const visibleItems = sections.flatMap(section => section.groups.flatMap(group => group.entries.map(entry => entry.item)));
  const visibleReadyIds = visibleItems.filter(isReviewReady).map(item => item.id);
  const visibleProblemIds = visibleItems.filter(hasImportProblem).map(item => item.id);
  const failedEmptyBatches = filter === 'PENDING' ? [] : batches.filter(batch => batch.status === 'FAILED' && batch.items.length === 0);
  const selectedPending = selectedIds.filter(id => pending.some(item => item.id === id));
  const selectedReady = selectedPending.filter(id => entries.some(entry => entry.item.id === id && isReviewReady(entry.item)));
  const staleReadyIds = staleIds.filter(id => entries.some(entry => entry.item.id === id && isReviewReady(entry.item)));
  const toggle = (id: string) => setSelectedIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const run = async (action: () => Promise<void>) => { setBusy(true); setError(''); setStatus(''); try { await action(); await onChanged(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const upload = (itemId: string, file: File) => run(async () => { const body = new FormData(); body.append('file', file); await request(`imports/items/${itemId}/upload`, 'POST', body); setStatus('Đã tải ảnh vào mục chờ duyệt.'); });
  const review = (itemId: string, action: 'approve' | 'reject') => run(async () => {
    try { await request(`imports/items/${itemId}/review`, 'POST', { action }); }
    catch (cause) { if (cause instanceof Error && cause.message.includes('phiên bản mới hơn')) setStaleIds(current => [...new Set([...current, itemId])]); throw cause; }
    setSelectedIds(current => current.filter(id => id !== itemId)); setStaleIds(current => current.filter(id => id !== itemId));
    setStatus(action === 'approve' ? 'Đã duyệt ảnh.' : 'Đã từ chối ảnh.');
  });
  const remove = (item: ImportItem) => {
    if (!window.confirm(`Xóa ảnh nháp "${item.name}" và tệp đã tải lên?`)) return;
    void run(async () => { await request(`imports/items/${item.id}`, 'DELETE'); setSelectedIds(current => current.filter(id => id !== item.id)); setStatus('Đã xóa ảnh nháp.'); });
  };
  const reviewSelected = (action: 'approve' | 'reject', explicitIds?: string[], supersedeNewer = false) => run(async () => {
    const ids = explicitIds || (action === 'approve' ? selectedReady : selectedPending);
    if (action === 'reject' && !window.confirm(`Từ chối ${ids.length} mục đã chọn?`)) return;
    if (supersedeNewer && !window.confirm(`Duyệt ${ids.length} ảnh nháp và thay các phiên bản hiện hành cùng tên? Liên kết cảnh/shot sẽ chuyển sang ảnh được duyệt; các shot/video liên quan có thể cần tạo lại.`)) return;
    let success = 0;
    const failures: { id: string; message: string }[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const result = await request<{ succeeded: string[]; failed: { id: string; message: string }[] }>(`projects/${projectId}/imports/review`, 'POST', { itemIds: ids.slice(offset, offset + 100), action, ...(supersedeNewer ? { supersedeNewer: true } : {}) });
      success += result.succeeded.length;
      failures.push(...result.failed);
    }
    const failedIds = new Set(failures.map(item => item.id));
    setSelectedIds(current => current.filter(id => !ids.includes(id) || failedIds.has(id)));
    setStaleIds(failures.filter(item => item.message.includes('phiên bản mới hơn')).map(item => item.id));
    setStatus(`Đã ${action === 'approve' ? 'duyệt' : 'từ chối'} ${success} mục.${failures.length ? ` ${failures.length} mục lỗi.` : ''}`);
    if (failures.length) setError(failures.slice(0, 5).map(item => `${item.id}: ${item.message}`).join('; '));
  });
  const deleteProblems = (ids: string[]) => {
    if (!ids.length || !window.confirm(`Xóa ${ids.length} mục lỗi/thiếu ảnh chưa duyệt? Các tệp nháp tương ứng cũng sẽ bị xóa.`)) return;
    void run(async () => {
      let success = 0;
      const failures: string[] = [];
      for (let offset = 0; offset < ids.length; offset += 100) {
        const result = await request<{ succeeded: string[]; failed: { id: string; message: string }[] }>(`projects/${projectId}/imports/problem-items`, 'DELETE', { itemIds: ids.slice(offset, offset + 100) });
        success += result.succeeded.length;
        failures.push(...result.failed.map(item => `${item.id}: ${item.message}`));
      }
      setSelectedIds(current => current.filter(id => !ids.includes(id)));
      setStatus(`Đã xóa ${success} mục lỗi.${failures.length ? ` ${failures.length} mục chưa xóa được.` : ''}`);
      if (failures.length) setError(failures.slice(0, 5).join('; '));
    });
  };
  const deleteFailedBatch = (batchId: string) => {
    if (!window.confirm('Xóa batch nhập thất bại chưa có ảnh?')) return;
    void run(async () => { await request(`projects/${projectId}/imports/batches/${batchId}`, 'DELETE'); setStatus('Đã xóa batch lỗi.'); });
  };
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
    {view === 'queue' && <>
      <div className="review-toolbar">
        <label>Lọc trạng thái
          <select value={filter} onChange={event => setFilter(event.target.value as 'PENDING' | 'PROBLEMS' | 'ALL')}>
            <option value="PENDING">Chờ duyệt</option><option value="PROBLEMS">Ảnh lỗi / thiếu file</option><option value="ALL">Tất cả</option>
          </select>
        </label>
        <label>Loại asset
          <select value={sectionFilter} onChange={event => setSectionFilter(event.target.value)}>
            <option value="ALL">Tất cả loại</option><option value="CHARACTER">Nhân vật</option><option value="LOCATION">Bối cảnh</option><option value="PROP">Props</option><option value="OTHER">Khác</option>
          </select>
        </label>
        {canReview && <>
          <button className="outline" disabled={busy || !visibleReadyIds.length} onClick={() => setSelectedIds(visibleReadyIds)}>Chọn ảnh sẵn sàng</button>
          <button className="outline" disabled={busy || !selectedIds.length} onClick={() => setSelectedIds([])}>Bỏ chọn</button>
          <button className="primary" disabled={busy || !selectedReady.length} onClick={() => void reviewSelected('approve')}>Duyệt {selectedReady.length} ảnh</button>
          {!!staleReadyIds.length && <button className="outline" disabled={busy} onClick={() => void reviewSelected('approve', staleReadyIds, true)}>Duyệt thay bản hiện hành ({staleReadyIds.length})</button>}
          <button className="outline" disabled={busy || !selectedPending.length} onClick={() => void reviewSelected('reject')}>Từ chối {selectedPending.length}</button>
        </>}
        {canEdit && <button className="danger-outline" disabled={busy || !visibleProblemIds.length} onClick={() => deleteProblems(visibleProblemIds)}>Xóa {visibleProblemIds.length} ảnh lỗi</button>}
      </div>
      {!sections.length && !failedEmptyBatches.length && <div className="empty">{filter === 'PROBLEMS' ? 'Không có ảnh lỗi hoặc thiếu file.' : filter === 'PENDING' ? 'Không có mục nào chờ duyệt.' : 'Chưa có lượt nhập.'}</div>}
      {failedEmptyBatches.map(batch => <div key={batch.id} className="review-failed-batch"><div><strong>Batch {batch.sourceType.toUpperCase()} tải lỗi</strong><small>{new Date(batch.createdAt).toLocaleString()}</small><p className="error">{batch.error || 'Không tải được ảnh.'}</p></div>{canEdit && <button className="danger-outline" disabled={busy} onClick={() => deleteFailedBatch(batch.id)}>Xóa batch lỗi</button>}</div>)}
      {sections.map(section => <section key={section.key} className="review-section" aria-label={section.label}>
        <h3>{section.label} <small>{section.groups.reduce((count, group) => count + group.entries.length, 0)} ảnh · {section.groups.length} nhóm</small></h3>
        {section.groups.map(group => {
          const readyIds = group.entries.map(entry => entry.item).filter(isReviewReady).map(item => item.id);
          const problemIds = group.entries.map(entry => entry.item).filter(hasImportProblem).map(item => item.id);
          return <section key={group.key} className="review-group" aria-label={group.name}>
            <div className="review-group-head">
              <div><strong>{group.name}</strong><small>{group.code} · {group.entries.length} ảnh · {readyIds.length} sẵn sàng{problemIds.length ? ` · ${problemIds.length} lỗi` : ''}</small></div>
              <div className="review-group-actions">
                {canReview && <><button className="outline" disabled={busy || !readyIds.length} onClick={() => setSelectedIds(readyIds)}>Chọn nhóm</button><button className="primary" disabled={busy || !readyIds.length} onClick={() => void reviewSelected('approve', readyIds)}>Duyệt nhóm ({readyIds.length})</button></>}
                {canEdit && !!problemIds.length && <button className="danger-outline" disabled={busy} onClick={() => deleteProblems(problemIds)}>Xóa lỗi ({problemIds.length})</button>}
              </div>
            </div>
            <button type="button" className="review-group-cover" onClick={() => { setOpenGroupKey(group.key); setFocusItemId(group.entries[0]?.item.id || ''); }}>
              {group.entries[0]?.item.storageKey ? <img src={`/api/studio/imports/items/${group.entries[0].item.id}/media?size=thumb`} alt="" loading="lazy" /> : <span>Chưa có ảnh</span>}
              <span>Xem {group.entries.length} ảnh của {group.name}</span>
            </button>
          </section>;
        })}
      </section>)}
    </>}
    {openGroup && focusedEntry && <div className="asset-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setOpenGroupKey(''); }}><div className="panel asset-gallery-dialog" role="dialog" aria-modal="true" aria-label={`Duyệt bộ ảnh ${openGroup.name}`}><div className="section-head"><h2>{openGroup.name} · {openGroup.entries.length} ảnh</h2><button type="button" className="outline" autoFocus onClick={() => setOpenGroupKey('')}>Đóng</button></div><div className="image-gallery-columns"><div className="image-gallery-list" aria-label="Danh sách ảnh chờ duyệt">{openGroup.entries.map(({ item }) => <button type="button" key={item.id} className={item.id === focusedEntry.item.id ? 'active' : ''} onClick={() => setFocusItemId(item.id)}>{item.storageKey ? <img src={`/api/studio/imports/items/${item.id}/media?size=thumb`} alt="" loading="lazy" /> : <span>?</span>}<span>{item.name}<small>{item.reviewStatus} · {item.mediaState}</small></span></button>)}</div><div className="image-gallery-detail">{focusedEntry.item.storageKey ? <img src={`/api/studio/imports/items/${focusedEntry.item.id}/media`} alt={focusedEntry.item.name} /> : <p>Ảnh chưa được tải lên.</p>}<h3>{focusedEntry.item.name}</h3><p>{focusedEntry.item.logicalId} · {focusedEntry.item.reviewStatus} · {focusedEntry.batch.sourceType.toUpperCase()}</p>{focusedEntry.item.error && <p className="error">{focusedEntry.item.error}</p>}<div className="review-image-actions">{canReview && focusedEntry.item.reviewStatus === 'PENDING' && <><label><input type="checkbox" checked={selectedIds.includes(focusedEntry.item.id)} onChange={() => toggle(focusedEntry.item.id)} /> Chọn</label>{focusedEntry.item.mediaState === 'PENDING_BINARY' && <label className="outline">Tải ảnh còn thiếu<input type="file" accept="image/png,image/jpeg,image/webp" className="file-input-hidden" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(focusedEntry.item.id, file); event.target.value = ''; }} /></label>}<button type="button" disabled={busy} onClick={() => void review(focusedEntry.item.id, 'reject')}>Từ chối</button><button type="button" className="primary" disabled={busy || !isReviewReady(focusedEntry.item)} onClick={() => void review(focusedEntry.item.id, 'approve')}>Duyệt</button></>}{canEdit && focusedEntry.item.reviewStatus !== 'APPROVED' && <button type="button" className="danger-outline" disabled={busy} onClick={() => remove(focusedEntry.item)}>Xóa nháp</button>}</div><details className="image-more"><summary aria-label="Thông tin ảnh">⋮</summary><small>{new Date(focusedEntry.batch.createdAt).toLocaleString()}</small>{focusedEntry.item.markdown && <pre>{focusedEntry.item.markdown}</pre>}{focusedEntry.item.normalizedData && <pre>{JSON.stringify(focusedEntry.item.normalizedData, null, 2)}</pre>}</details></div></div></div></div>}
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
