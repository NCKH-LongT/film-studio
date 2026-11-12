'use client';
import { useEffect, useState } from 'react';
import { TemplateDownloadIcon } from './TemplateDownloadIcon';

type Batch = { id: string; status: string; error?: string | null; sourceUrl?: string | null; items: { type: string; normalizedData?: Record<string, unknown>; reviewStatus: string; mediaState: string; storageKey?: string | null }[] };
export function DriveImporter({ projectId, batches, onImported }: { projectId: string; batches: Batch[]; onImported: () => Promise<unknown> }) {
  const [url, setUrl] = useState('');
  const [promptFile, setPromptFile] = useState<File | null>(null);
  const [catalogConfigured, setCatalogConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const driveBatches = batches.filter(batch => batch.sourceUrl);
  useEffect(() => {
    let active = true;
    void fetch(`/api/studio/projects/${projectId}/image-prompts`).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json().catch(() => null) as Promise<{ revision?: number } | null>;
    }).then(catalog => { if (active) setCatalogConfigured(!!catalog?.revision); }).catch(() => { if (active) setCatalogConfigured(null); });
    return () => { active = false; };
  }, [projectId]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setStatus('');
    const promptInput = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]');
    try {
      if (promptFile) {
        if (promptFile.size > 300000) throw new Error('Tệp prompt vượt quá giới hạn 300 KB');
        const text = await promptFile.text();
        const currentResponse = await fetch(`/api/studio/projects/${projectId}/image-prompts`);
        if (!currentResponse.ok) throw new Error(`Không đọc được bộ prompt hiện tại (HTTP ${currentResponse.status})`);
        const current = await currentResponse.json().catch(() => null) as { revision?: number } | null;
        const saveResponse = await fetch(`/api/studio/projects/${projectId}/image-prompts`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, expectedRevision: current?.revision || 0 }) });
        const saved = await saveResponse.json().catch(() => ({}));
        if (!saveResponse.ok) throw new Error(saved.message || `Bộ prompt không hợp lệ (HTTP ${saveResponse.status})`);
        setCatalogConfigured(true);
        setPromptFile(null);
        if (promptInput) promptInput.value = '';
        setStatus(`Đã lưu bộ prompt với ${saved.entries?.length || 0} mã ảnh. Đang đưa ảnh vào hàng đợi.`);
      }
      const response = await fetch(`/api/studio/projects/${projectId}/drive-imports`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folderUrl: url.trim() }) });
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.message || `HTTP ${response.status}`); }
      setUrl(''); setPromptFile(null); await onImported();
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
  async function retry(batchId: string) {
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/imports/batches/${encodeURIComponent(batchId)}/retry`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setStatus('Đã xếp hàng thử lại batch. Hệ thống quét lại Drive và chỉ tải ảnh còn thiếu.');
      await onImported();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel drive-importer" aria-label="Nhập ảnh từ Google Drive">
    <h3>Nhập bộ ảnh từ Google Drive</h3>
    <p className="muted">Dán link thư mục công khai. Có thể dùng ba thư mục Nhân vật, Props, Bối cảnh hoặc các bộ ảnh ngay dưới gốc. Nếu dùng bộ ảnh ngay dưới gốc, chọn thêm tệp prompt C/P/B/F để hệ thống phân loại và gắn ảnh vào cảnh. Ảnh thật luôn chờ duyệt.</p>
    <form onSubmit={event => void submit(event)} className="drive-import-form">
      <label>Link thư mục Google Drive<input type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://drive.google.com/drive/folders/..." /></label>
      <div className="drive-prompt-field"><label>Bộ prompt ảnh C/P/B/F (tùy chọn, .txt hoặc .md)<input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={event => setPromptFile(event.target.files?.[0] || null)} /></label><TemplateDownloadIcon href="/templates/image-prompt-catalog-sample.txt" label="Tải bộ prompt ảnh mẫu" /></div>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Đang tạo job…' : 'Tải bộ ảnh'}</button>
    </form>
    {catalogConfigured === false && <p className="muted">Chưa có bộ prompt ảnh trong dự án. Bạn vẫn tải được ảnh vào Review Inbox; hãy nạp bộ prompt trước khi duyệt các bộ ảnh nằm ngay dưới gốc Drive.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {driveBatches.map(batch => <div className="drive-import-status" key={batch.id}>
      <strong>{batch.status === 'READY' ? 'Đã tải xong' : batch.status === 'PARTIAL' ? 'Một số ảnh tải lỗi' : batch.status === 'FAILED' ? 'Tải thất bại' : batch.status === 'PROCESSING' ? 'Đang tải ảnh…' : 'Đang chờ xử lý'}</strong>
      <span>{batch.items.length} ảnh · {batch.items.filter(item => !!item.storageKey).length} đã tải · {batch.items.filter(item => item.reviewStatus === 'PENDING' && !item.storageKey).length} còn thiếu · {batch.items.filter(item => item.reviewStatus === 'PENDING').length} chờ duyệt</span>
      {catalogConfigured === false && batch.items.some(item => item.type === 'IMAGE' && item.reviewStatus === 'PENDING' && !item.normalizedData?.catalogCode) && <p className="muted">Ảnh đã tải nhưng chưa có mã C/P/B/F. Chọn tệp prompt ở trên rồi nhập lại cùng link để phân loại trước khi duyệt.</p>}
      {['FAILED', 'PARTIAL'].includes(batch.status) && <button type="button" className="outline" disabled={busy} onClick={() => void retry(batch.id)}>{busy ? 'Đang xử lý…' : 'Thử lại batch · chỉ tải ảnh thiếu'}</button>}
      {['READY', 'PARTIAL'].includes(batch.status) && batch.items.some(item => item.reviewStatus === 'PENDING' && item.mediaState === 'READY') && <button className="outline" disabled={busy} onClick={() => void approveReady(batch.id)}>Duyệt tất cả ảnh đã tải</button>}
      {batch.error && <p role="alert">{batch.error}</p>}
    </div>)}
    {status && <p role="status">{status}</p>}
  </section>;
}
