'use client';
import { useState } from 'react';

type Batch = { id: string; status: string; error?: string | null; sourceUrl?: string | null; items: { reviewStatus: string; mediaState: string }[] };
export function DriveImporter({ projectId, batches, onImported }: { projectId: string; batches: Batch[]; onImported: () => Promise<unknown> }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const driveBatches = batches.filter(batch => batch.sourceUrl);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/drive-imports`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folderUrl: url.trim() }) });
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.message || `HTTP ${response.status}`); }
      setUrl(''); await onImported();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function approveReady(batchId: string) {
    setBusy(true); setError(''); setStatus('');
    let approved = 0;
    try {
      for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(`/api/studio/imports/batches/${batchId}/review-ready`, { method: 'POST' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
        approved += result.approved;
        setStatus(`Đã duyệt ${approved} ảnh. Còn ${result.remaining} ảnh sẵn sàng.`);
        if (!result.remaining) break;
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally {
      try { await onImported(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      setBusy(false);
    }
  }
  return <section className="panel drive-importer" aria-label="Nhập ảnh từ Google Drive">
    <h3>Nhập bộ ảnh từ Google Drive</h3>
    <p className="muted">Dán link thư mục công khai. Dùng ba thư mục Nhân vật, Props, Bối cảnh; hoặc nạp bộ prompt ảnh trong AI Studio rồi đặt các thư mục tên chính ngay dưới gốc Drive. Ảnh tải về sẽ chờ bạn duyệt.</p>
    <form onSubmit={event => void submit(event)} className="drive-import-form">
      <label>Link thư mục Google Drive<input type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://drive.google.com/drive/folders/..." /></label>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Đang tạo job…' : 'Tải bộ ảnh'}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {driveBatches.map(batch => <div className="drive-import-status" key={batch.id}>
      <strong>{batch.status === 'READY' ? 'Đã tải xong' : batch.status === 'PARTIAL' ? 'Một số ảnh tải lỗi' : batch.status === 'FAILED' ? 'Tải thất bại' : batch.status === 'PROCESSING' ? 'Đang tải ảnh…' : 'Đang chờ xử lý'}</strong>
      <span>{batch.items.length} ảnh · {batch.items.filter(item => item.reviewStatus === 'PENDING').length} chờ duyệt</span>
      {['READY', 'PARTIAL'].includes(batch.status) && batch.items.some(item => item.reviewStatus === 'PENDING' && item.mediaState === 'READY') && <button className="outline" disabled={busy} onClick={() => void approveReady(batch.id)}>Duyệt tất cả ảnh đã tải</button>}
      {batch.error && <p role="alert">{batch.error}</p>}
    </div>)}
    {status && <p role="status">{status}</p>}
  </section>;
}
