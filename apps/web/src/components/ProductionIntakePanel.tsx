'use client';
import { useState } from 'react';
import { TemplateDownloadIcon } from './TemplateDownloadIcon';

type Preview = { title: string; part: string; episodes: number; scenes: number; durationSec: number; designs: number; plannedReferences: number; scriptSha: string; catalogSha: string };

export function ProductionIntakePanel({ projectId, onImported }: { projectId: string; onImported: () => Promise<void> }) {
  const [scriptFile, setScriptFile] = useState<File | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  async function submit(action: 'preview' | 'import') {
    if (!scriptFile || !imageFile) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const [scriptText, imagePromptText] = await Promise.all([scriptFile.text(), imageFile.text()]);
      const response = await fetch(`/api/studio/projects/${projectId}/production-import${action === 'preview' ? '/preview' : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scriptText, imagePromptText }) });
      const result = await response.json();
      if (!response.ok) throw new Error(Array.isArray(result.message) ? result.message.join('; ') : result.message || `HTTP ${response.status}`);
      setPreview(result);
      if (action === 'import') { setStatus(result.alreadyImported ? 'Hai tệp đã được nhập trước đó.' : 'Đã tạo tập, cảnh, shot nháp và bản đồ ảnh.'); await onImported(); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel ai-form" aria-label="Nhập kịch bản và prompt ảnh">
    <p className="eyebrow">PRODUCTION INTAKE</p><h2>Nhập kịch bản và bộ prompt ảnh</h2>
    <p>Chọn hai tệp văn bản cùng phim. Hệ thống kiểm tra số tập, thời lượng, mã cảnh và mã ảnh trước khi tạo bản đồ sản xuất.</p>
    <div className="brief-two">
      <div><label>Kịch bản (.txt/.md)<input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={event => { setScriptFile(event.target.files?.[0] || null); setPreview(null); }} /></label><TemplateDownloadIcon href="/templates/production-script-sample.txt" label="Tải kịch bản mẫu" /></div>
      <div><label>Bộ prompt ảnh (.txt/.md)<input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={event => { setImageFile(event.target.files?.[0] || null); setPreview(null); }} /></label><TemplateDownloadIcon href="/templates/image-prompt-catalog-sample.txt" label="Tải bộ prompt ảnh mẫu" /></div>
    </div>
    <div className="inline-form"><button className="outline" disabled={busy || !scriptFile || !imageFile} onClick={() => void submit('preview')}>Kiểm tra hai tệp</button><button className="primary" disabled={busy || !preview || !scriptFile || !imageFile} onClick={() => void submit('import')}>{busy ? 'Đang xử lý…' : 'Tạo bản đồ sản xuất'}</button></div>
    {preview && <div className="catalog-summary"><strong>{preview.title}</strong><span>{preview.part} · {preview.episodes} tập · {preview.scenes} cảnh · {preview.durationSec} giây · {preview.designs} thiết kế · {preview.plannedReferences} lượt tham chiếu</span></div>}
    <p className="muted">Nhập vào dự án mới hoặc dự án chưa có tập. Ảnh tham chiếu cần tải lên và duyệt riêng; tên tệp phải khớp bản đồ ảnh.</p>
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
