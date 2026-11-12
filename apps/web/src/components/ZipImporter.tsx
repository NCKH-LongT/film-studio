'use client';
import { useState } from 'react';
import { TemplateDownloadIcon } from './TemplateDownloadIcon';
export function ZipImporter({ projectId, onImported }: { projectId: string; onImported: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function upload() {
    if (!file) return; setBusy(true); setError('');
    try {
      const data = new FormData(); data.append('file', file);
      const res = await fetch(`/api/studio/projects/${projectId}/import-zip`, { method: 'POST', body: data });
      const body = await res.json(); if (!res.ok) throw Error(body.message || 'ZIP import failed');
      setFile(null); await onImported();
    } catch(e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <div className="panel"><h3>Nhập gói ZIP</h3><p className="muted">Gói ZIP gồm <code>manifests/export-manifest.json</code>, tài liệu Markdown và ảnh. Tải gói mẫu hoặc prompt hướng dẫn AI bằng các biểu tượng bên cạnh.</p><div className="inline-form"><input aria-label="Export ZIP" type="file" accept=".zip,application/zip" onChange={e=>setFile(e.target.files?.[0] || null)} /><TemplateDownloadIcon href="/templates/film-studio-import-sample.zip" label="Tải gói ZIP mẫu" /><TemplateDownloadIcon href="/templates/zip-import-ai-prompt.md" label="Tải prompt yêu cầu AI tạo gói ZIP" /><button className="outline" disabled={!file||busy} onClick={()=>void upload()}>{busy?'Đang nhập…':'Import ZIP'}</button></div>{error&&<p className="error" role="alert">{error}</p>}</div>;
}
