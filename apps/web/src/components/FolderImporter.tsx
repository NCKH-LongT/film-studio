'use client';
import { useState, type InputHTMLAttributes } from 'react';

export function FolderImporter({ projectId, onImported }: { projectId: string; onImported: () => Promise<unknown> }) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const selected = files.filter(file => /\.(png|jpe?g|webp)$/i.test(file.name) && !(file.webkitRelativePath || file.name).split('/').some(part => part.startsWith('.') || part === '__MACOSX'));
  async function upload() {
    if (!selected.length) return;
    setBusy(true); setErrors([]);
    const fileList = selected;
    const names = fileList.map(file => `${file.webkitRelativePath || file.name}:${file.size}:${file.lastModified}`).sort().join('\n');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(names));
    const batchKey = `drive-local-${Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, '0')).join('')}`;
    const failed: string[] = [];
    let completed = 0;
    try {
      for (const file of fileList) {
        const path = file.webkitRelativePath || file.name;
        try {
          const form = new FormData(); form.set('file', file); form.set('relativePath', path); form.set('batchKey', batchKey);
          const response = await fetch(`/api/studio/projects/${encodeURIComponent(projectId)}/local-image-imports`, { method: 'POST', body: form });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`);
        } catch (error) { failed.push(`${path}: ${error instanceof Error ? error.message : String(error)}`); }
        completed++;
        setProgress(`${completed}/${fileList.length} ảnh đã xử lý · ${failed.length} lỗi`);
      }
      setErrors(failed);
      await onImported();
    } catch (error) {
      setErrors([...failed, error instanceof Error ? error.message : String(error)]);
    } finally { setBusy(false); }
  }
  return <section className="panel" aria-label="Nhập thư mục ảnh từ máy">
    <h3>Nhập thư mục ảnh đã tải từ Drive</h3>
    <p className="muted">Tải thư mục ảnh từ Google Drive về máy, giải nén ZIP, rồi chọn thư mục đã giải nén. Hệ thống dùng tên thư mục và tên ảnh để ghép mã C/P/B/F. Cần nạp bộ prompt ảnh trước. Ảnh sẽ vào Review Inbox để duyệt.</p>
    <div className="inline-form">
      <input type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="Chọn thư mục ảnh đã giải nén" {...({ webkitdirectory: 'true', directory: 'true' } as InputHTMLAttributes<HTMLInputElement>)} onChange={event => { setFiles(Array.from(event.target.files || [])); setErrors([]); setProgress(''); }} />
      <button type="button" className="outline" disabled={busy || !selected.length} onClick={() => void upload()}>{busy ? 'Đang nhập…' : `Nhập ${selected.length} ảnh`}</button>
    </div>
    {progress && <p role="status">{progress}</p>}
    {!!errors.length && <details open><summary>{errors.length} ảnh chưa nhập được; sửa tên hoặc cấu trúc rồi chọn lại thư mục</summary><ul>{errors.slice(0, 30).map((error, index) => <li key={index}>{error}</li>)}</ul></details>}
  </section>;
}
