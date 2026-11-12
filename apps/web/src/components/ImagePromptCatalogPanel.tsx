'use client';
import { useCallback, useEffect, useState } from 'react';
import { TemplateDownloadIcon } from './TemplateDownloadIcon';

type Entry = { code: string; name: string; kind: string; scenes: string; body: string; aspectRatio: string };
type Scene = { scene: string; heading: string; castAndProps: string; note: string; references: string[] };
type Catalog = { revision: number; sourceText: string; title: string; style: string; entries: Entry[]; scenes: Scene[]; mapping?: { linked: number; unresolved: number }; mappingError?: string };
type Composed = { mode: 'asset' | 'scene'; prompt: string; fileName?: string; references: string[]; missingReferences: string[]; referenceAssets: { fileName: string; assetVersionId: string; driveFileId: string | null }[] };
type PortraitWorkflow = { code: string; variant: string; fileName: string; imagePrompt: string; workInstruction: string; modelArkGuidance: string };
async function request<T>(projectId: string, path = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/projects/${projectId}/image-prompts${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || `HTTP ${response.status}`);
  return data;
}

export function ImagePromptCatalogPanel({ projectId, onDraftReady }: { projectId: string; onDraftReady: () => Promise<void> }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [mode, setMode] = useState<'asset' | 'scene'>('asset');
  const [code, setCode] = useState('');
  const [scene, setScene] = useState('');
  const [variant, setVariant] = useState('');
  const [composed, setComposed] = useState<Composed | null>(null);
  const [portraitWorkflow, setPortraitWorkflow] = useState<PortraitWorkflow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const load = useCallback(async () => {
    const data = await request<Catalog | null>(projectId);
    setCatalog(data); setSourceText(data?.sourceText || '');
    setCode(previous => data?.entries.some(entry => entry.code === previous) ? previous : data?.entries[0]?.code || '');
    setScene(previous => data?.scenes.some(card => card.scene === previous) ? previous : data?.scenes[0]?.scene || '');
    setComposed(null); setPortraitWorkflow(null);
  }, [projectId]);
  useEffect(() => { void load().catch(cause => setError(cause instanceof Error ? cause.message : String(cause))); }, [load]);
  async function run(task: () => Promise<void>) {
    setBusy(true); setError(''); setStatus('');
    try { await task(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  function selection() { return mode === 'asset' ? { code, variant: variant.trim() || 'default' } : { scene }; }
  const currentEntry = catalog?.entries.find(entry => entry.code === code);
  const currentScene = catalog?.scenes.find(card => card.scene === scene);
  return <section className="panel image-prompt-catalog" aria-label="Bộ prompt ảnh tham chiếu">
    <p className="eyebrow">REFERENCE IMAGE PROMPTS</p><h2>Bộ prompt ảnh theo mã và cảnh</h2>
    <p className="muted">Nạp bộ prompt dạng văn bản, chọn mã C/P/B/F hoặc cảnh. Hệ thống ghép phong cách chung với mô tả riêng và tên ảnh chuẩn. Sao chép prompt sang ChatGPT/Work; ảnh thật về qua Drive hoặc Review Inbox.</p>
    <details className="catalog-source" open={!catalog}><summary>{catalog ? 'Xem/chỉnh bộ prompt' : 'Nạp bộ prompt ảnh'}</summary>
      <label>Tệp prompt (.txt hoặc .md)<input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(setSourceText).catch(() => setError('Không đọc được tệp')); }} /></label>
      <TemplateDownloadIcon href="/templates/image-prompt-catalog-sample.txt" label="Tải bộ prompt ảnh mẫu" />
      <label>Nội dung prompt<textarea rows={8} maxLength={150000} value={sourceText} onChange={event => setSourceText(event.target.value)} placeholder="Bộ prompt tạo ảnh...\nPhong cách chung\n...\nNhân vật và phục trang\nC01 | ...\nTra cứu theo từng cảnh" /></label>
      <button className="primary" disabled={busy || !sourceText.trim()} onClick={() => void run(async () => { const saved = await request<Catalog>(projectId, '', 'PUT', { text: sourceText, expectedRevision: catalog?.revision || 0 }); setCatalog(saved); setCode(saved.entries[0]?.code || ''); setScene(saved.scenes[0]?.scene || ''); setComposed(null); setPortraitWorkflow(null); setStatus(`Đã lưu ${saved.entries.length} mục và ${saved.scenes.length} cảnh.${saved.mapping ? ` Đã gắn ${saved.mapping.linked} ảnh; còn ${saved.mapping.unresolved} tham chiếu thiếu.` : ''}`); if (saved.mappingError) setError(`Bộ prompt đã lưu nhưng chưa map được: ${saved.mappingError}`); })}>Lưu bộ prompt</button>
      {catalog && <button className="outline" disabled={busy} onClick={() => void run(load)}>Tải lại</button>}
    </details>
    {catalog && <>
      <div className="catalog-summary"><strong>{catalog.title}</strong><span>{catalog.entries.length} mục · {catalog.scenes.length} cảnh · bản {catalog.revision}</span></div>
      <div className="segmented catalog-mode"><button className={mode === 'asset' ? 'active' : ''} onClick={() => { setMode('asset'); setComposed(null); setPortraitWorkflow(null); }}>Ảnh tham chiếu</button><button className={mode === 'scene' ? 'active' : ''} onClick={() => { setMode('scene'); setComposed(null); setPortraitWorkflow(null); }}>Ảnh cảnh</button></div>
      {mode === 'asset' ? <div className="form-grid"><label>Mã ảnh<select value={code} onChange={event => { setCode(event.target.value); setComposed(null); setPortraitWorkflow(null); }}>{['CHARACTER','PROP','LOCATION','IMAGE'].map(kind => <optgroup key={kind} label={kind}>{catalog.entries.filter(entry => entry.kind === kind).map(entry => <option value={entry.code} key={entry.code}>{entry.code} · {entry.name}</option>)}</optgroup>)}</select></label><label>Biến thể / phiên bản<input value={variant} onChange={event => { setVariant(event.target.value); setComposed(null); setPortraitWorkflow(null); }} placeholder="Để trống = mặc định; B, night, B__v02" /></label></div> : <label>Cảnh<select value={scene} onChange={event => { setScene(event.target.value); setComposed(null); }}>{catalog.scenes.map(card => <option value={card.scene} key={card.scene}>{card.scene} · {card.heading}</option>)}</select></label>}
      {mode === 'asset' && currentEntry && <p className="catalog-entry-summary">{currentEntry.kind} · {currentEntry.aspectRatio} · dùng trong cảnh: {currentEntry.scenes || 'chưa ghi'}</p>}
      {mode === 'scene' && currentScene && <p className="catalog-entry-summary">REF theo cảnh: {currentScene.references.join(', ') || 'không có'}</p>}
      <button className="primary" disabled={busy || (mode === 'asset' ? !code : !scene)} onClick={() => void run(async () => { setComposed(await request<Composed>(projectId, '/compose', 'POST', selection())); })}>Ghép prompt</button>
      {mode === 'asset' && <button className="outline" disabled={busy || !code} onClick={() => void run(async () => { setPortraitWorkflow(await request<PortraitWorkflow>(projectId, '/portrait-workflow', 'POST', selection())); })}>Prompt ảnh cho ChatGPT Work / Seedance</button>}
      {portraitWorkflow && mode === 'asset' && <div className="catalog-composed"><strong>{portraitWorkflow.fileName}</strong><p className="muted">{portraitWorkflow.modelArkGuidance}</p><label>Prompt tạo ảnh<textarea readOnly rows={10} value={portraitWorkflow.imagePrompt} /></label><label>Hướng dẫn gửi trong ChatGPT Work<textarea readOnly rows={14} value={portraitWorkflow.workInstruction} /></label><div className="catalog-actions"><button className="outline" onClick={() => void run(async () => { await navigator.clipboard.writeText(portraitWorkflow.workInstruction); setStatus('Đã sao chép hướng dẫn ChatGPT Work.'); })}>Sao chép hướng dẫn</button><a className="outline" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Mở ChatGPT Work ↗</a></div><p className="muted">Sau khi MCP nhận ảnh PNG thật, duyệt ảnh trong Review Inbox. Nếu không truyền được file qua MCP, dùng nút “Tạo item chờ ảnh” rồi tải PNG thủ công trong Review Inbox.</p></div>}
      {composed && <div className="catalog-composed"><div className="catalog-actions"><strong>{composed.fileName || `Cảnh ${scene}`}</strong><button className="outline" onClick={() => void run(async () => { await navigator.clipboard.writeText(composed.prompt); setStatus('Đã sao chép prompt.'); })}>Sao chép prompt</button>{composed.mode === 'asset' && <button className="outline" disabled={busy} onClick={() => void run(async () => { await request(projectId, '/drafts', 'POST', selection()); setStatus('Đã tạo item chờ ảnh trong Review Inbox.'); await onDraftReady(); })}>Tạo item chờ ảnh</button>}</div>
        <textarea readOnly rows={12} value={composed.prompt} aria-label="Prompt ảnh đã ghép" />
        {!!composed.referenceAssets.length && <div className="catalog-ref-grid">{composed.referenceAssets.map(ref => <div key={ref.assetVersionId}><img src={`/api/studio/assets/versions/${ref.assetVersionId}/media?size=thumb`} alt={ref.fileName} loading="lazy" decoding="async" /><small>{ref.fileName}</small></div>)}</div>}
        {!!composed.missingReferences.length && <p className="error" role="status">Chưa có ảnh tham chiếu đã duyệt: {composed.missingReferences.join(', ')}. Hãy gắn tệp thật hoặc dùng Drive; hệ thống không thay bằng ảnh khác.</p>}
      </div>}
    </>}
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
