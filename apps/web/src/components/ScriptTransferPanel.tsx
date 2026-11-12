'use client';
import { useState } from 'react';
import type { ScriptTransferDocument } from '@film/schemas';

type Mode = 'merge' | 'override';
type Preview = {
  revisionMatches: boolean;
  totalChanges: number;
  counts: { episodesAdded: number; episodesUpdated: number; scenesAdded: number; scenesUpdated: number; shotsAdded: number; shotsUpdated: number };
  changes: { kind: string; action: string; label: string }[];
};

function fileName(name: string, extension: string) {
  return `${name.normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'film-script'}.${extension}`;
}
function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
type ExportedEpisodeLinks = { number: number; scenes: { stableId: string; links: { role: string; asset: { logicalId: string; name: string }; assetVersion: { id: string; versionNo: number } }[] }[] };
function markdown(script: ScriptTransferDocument, linkedEpisodes: ExportedEpisodeLinks[]) {
  const lines = [`# ${script.projectName}`, '', `Project ID: \`${script.projectId}\``, `Xuất lúc: ${script.exportedAt}`, '', '> Bản Markdown để đọc và kiểm tra. Muốn nhập lại, hãy sửa tệp JSON được xuất cùng chỗ.', ''];
  const links = new Map(linkedEpisodes.flatMap(episode => episode.scenes.map(scene => [`${episode.number}/${scene.stableId}`, scene.links] as const)));
  for (const episode of script.episodes) {
    lines.push(`## Tập ${episode.number}: ${episode.title}`, '');
    for (const scene of episode.scenes) {
      lines.push(`### Cảnh ${scene.stableId}: ${scene.title}`, '', `Thứ tự: ${scene.order}`, '');
      const pinned = links.get(`${episode.number}/${scene.stableId}`) || [];
      if (pinned.length) lines.push('**Asset đã ghim**', '', ...pinned.map(link => `- ${link.role}: @${link.asset.logicalId} (${link.asset.name}) · v${link.assetVersion.versionNo} · \`${link.assetVersion.id}\``), '');
      if (typeof scene.content.heading === 'string') lines.push(`**Bối cảnh:** ${scene.content.heading}`, '');
      if (typeof scene.content.action === 'string') lines.push('**Hành động**', '', scene.content.action, '');
      if (typeof scene.content.dialogue === 'string') lines.push('**Lời thoại**', '', scene.content.dialogue, '');
      lines.push('<details><summary>Toàn bộ dữ liệu cảnh</summary>', '', '````json', JSON.stringify(scene.content, null, 2), '````', '', '</details>', '');
      for (const shot of scene.shots) {
        lines.push(`#### Shot ${shot.stableId}`, '', `Thứ tự: ${shot.order}`, '');
        if (typeof shot.content.description === 'string') lines.push(shot.content.description, '');
        lines.push('````json', JSON.stringify(shot.content, null, 2), '````', '');
      }
    }
  }
  return lines.join('\n');
}

export function ScriptTransferPanel({ projectId, canEdit, disabled, onImported }: { projectId: string; canEdit: boolean; disabled: boolean; onImported: () => Promise<void> }) {
  const [script, setScript] = useState<ScriptTransferDocument | null>(null);
  const [mode, setMode] = useState<Mode>('override');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  async function exportFile(format: 'json' | 'md') {
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/script-transfer`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      const document = data as ScriptTransferDocument;
      let linkedEpisodes: ExportedEpisodeLinks[] = [];
      if (format === 'md') {
        const linksResponse = await fetch(`/api/studio/projects/${projectId}/episodes`);
        const linksData = await linksResponse.json();
        if (!linksResponse.ok) throw new Error(linksData.message || `HTTP ${linksResponse.status}`);
        linkedEpisodes = linksData as ExportedEpisodeLinks[];
      }
      download(fileName(document.projectName, format), format === 'json' ? JSON.stringify(document, null, 2) + '\n' : markdown(document, linkedEpisodes), format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8');
      setStatus(format === 'json' ? 'Đã xuất JSON để chỉnh sửa và nhập lại.' : 'Đã xuất Markdown để kiểm tra.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function inspect(document: ScriptTransferDocument, selectedMode: Mode) {
    setPreview(null); setError(''); setStatus(''); setBusy(true);
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/script-transfer/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ document, mode: selectedMode }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setPreview(result as Preview);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function chooseFile(file?: File) {
    if (!file) return;
    setScript(null); setPreview(null); setError('');
    try {
      if (file.size > 1_900_000) throw new Error('Tệp JSON vượt quá 1,9 MB');
      const document = JSON.parse(await file.text()) as ScriptTransferDocument;
      setScript(document);
      await inspect(document, mode);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Tệp JSON không hợp lệ'); }
  }
  async function importFile() {
    if (!script || !preview?.revisionMatches || !preview.totalChanges || disabled) return;
    if (!window.confirm(mode === 'override' ? `Ghi đè nội dung cùng mã và bổ sung ${preview.totalChanges} thay đổi? Cảnh/shot không có trong tệp vẫn được giữ; video phụ thuộc sẽ cần kiểm tra lại.` : `Bổ sung ${preview.totalChanges} mục mới? Nội dung hiện có sẽ được giữ nguyên.`)) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/script-transfer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ document: script, mode }) });
      const result = await response.json();
      if (!response.ok) { if (response.status === 409) setPreview(null); throw new Error(result.message || `HTTP ${response.status}`); }
      await onImported();
      setScript(null); setPreview(null);
      setStatus(`Đã nhập ${result.applied} thay đổi. ${result.staleShots ? `${result.staleShots} shot cần kiểm tra hoặc tạo lại video.` : ''}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  return <details className="script-transfer">
    <summary>Xuất / nhập kịch bản</summary>
    <p className="muted">Tải Markdown để đọc toàn bộ tập, cảnh và shot. Tải JSON để chỉnh sửa rồi nhập lại vào đúng dự án. Dữ liệu asset đã ghim và phiên bản duyệt cũ được giữ nguyên.</p>
    <div className="script-transfer-actions"><button className="outline" disabled={busy || disabled} onClick={() => void exportFile('md')}>Tải Markdown</button><button className="outline" disabled={busy || disabled} onClick={() => void exportFile('json')}>Tải JSON chỉnh sửa</button></div>
    {canEdit && <div className="script-transfer-import">
      <label>Tệp kịch bản JSON<input type="file" accept=".json,application/json" disabled={busy || disabled} onChange={event => { void chooseFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
      <label>Chế độ nhập<select value={mode} disabled={busy || disabled} onChange={event => { const next = event.target.value as Mode; setMode(next); if (script) void inspect(script, next); }}><option value="override">Ghi đè nội dung cùng mã</option><option value="merge">Chỉ bổ sung mục mới</option></select></label>
      {preview && <div className="script-transfer-preview" role="status">
        {!preview.revisionMatches && <p className="error">Kịch bản trên web đã thay đổi sau khi xuất tệp. Hãy xuất JSON mới, chuyển phần sửa sang đó rồi xem trước lại.</p>}
        <strong>{preview.totalChanges} thay đổi</strong>
        <p>Tập: +{preview.counts.episodesAdded} / sửa {preview.counts.episodesUpdated} · Cảnh: +{preview.counts.scenesAdded} / sửa {preview.counts.scenesUpdated} · Shot: +{preview.counts.shotsAdded} / sửa {preview.counts.shotsUpdated}</p>
        {!!preview.changes.length && <details><summary>Xem thay đổi ({Math.min(preview.changes.length, 40)} mục đầu)</summary><ul>{preview.changes.map((change, index) => <li key={`${change.kind}-${index}`}>{change.action === 'add' ? 'Thêm' : 'Sửa'} {change.label}</li>)}</ul></details>}
        <p className="muted">Các tập, cảnh và shot không có trong tệp sẽ không bị xóa.</p>
        <button className="primary" disabled={busy || disabled || !preview.revisionMatches || !preview.totalChanges} onClick={() => void importFile()}>Nhập kịch bản</button>
      </div>}
    </div>}
    {disabled && <p className="muted">Hãy lưu xong nội dung cảnh đang sửa trước khi xuất hoặc nhập.</p>}
    {status && <p role="status">{status}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </details>;
}
