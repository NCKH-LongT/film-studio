'use client';
import { useEffect, useState } from 'react';

type Reference = { code: string; name: string; fileName: string; role: string; assetVersionId: string | null };
type MapScene = { id: string; number: string; references: Reference[] };
type ProductionMap = { episodes: { scenes: MapScene[] }[] } | null;
type Package = { provider: string; workflow: string; prompt: string; docs: string; guidance: string; attachments: Reference[]; firstFrameAssetVersionId: string | null; missingPrerequisites: string[]; readyForManualHandoff: boolean; automaticSubmissionAvailable: false };

export function ProductionVideoPromptPanel({ projectId, sceneId, shots }: { projectId: string; sceneId: string; shots: { id: string; stableId: string }[] }) {
  const [map, setMap] = useState<ProductionMap>(null);
  const [shotId, setShotId] = useState('');
  const [provider, setProvider] = useState('seedance');
  const [pack, setPack] = useState<Package | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => { let active = true; setPack(null); setMap(null); setError(''); setShotId(shots[0]?.id || ''); void fetch(`/api/studio/projects/${projectId}/production-map`).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`); if (active) setMap(data); }).catch(cause => { if (active) setError(String(cause)); }); return () => { active = false; }; }, [projectId, sceneId, shots[0]?.id]);
  const scene = map?.episodes.flatMap(episode => episode.scenes).find(item => item.id === sceneId);
  if (!map && !error) return null;
  if (!scene && !error) return null;
  async function generate() {
    if (!shotId) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const response = await fetch(`/api/studio/shots/${shotId}/production-prompt?provider=${provider}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setPack(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function resolve() {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/projects/${projectId}/production-map/resolve`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      const refreshed = await fetch(`/api/studio/projects/${projectId}/production-map`);
      setMap(await refreshed.json()); setPack(null); setStatus(`Đã gắn ${result.linked} ảnh, còn ${result.unresolved} ảnh thiếu.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <div className="script-subsection production-prompt" aria-label="Bản đồ ảnh và prompt video">
    <h4>Bản đồ ảnh cảnh {scene?.number}</h4>
    <p className="muted">Ảnh có dấu ✓ đã duyệt và ghim đúng phiên bản. Ảnh thiếu cần nhập qua Drive hoặc Review Inbox.</p>
    <div className="chips">{scene?.references.map(ref => <span className="chip" key={`${ref.code}:${ref.fileName}`} title={ref.name}>{ref.role === 'voice' ? '♪' : ref.assetVersionId ? '✓' : '○'} {ref.code} · {ref.role === 'voice' ? `${ref.name} (giọng)` : ref.fileName}</span>)}</div>
    <button className="outline" disabled={busy} onClick={() => void resolve()}>Gắn lại ảnh đã duyệt</button>
    <div className="inline-form"><select aria-label="Shot để tạo prompt" value={shotId} onChange={event => { setShotId(event.target.value); setPack(null); }}>{shots.map(shot => <option key={shot.id} value={shot.id}>{shot.stableId}</option>)}</select><select aria-label="Nhà cung cấp video" value={provider} onChange={event => { setProvider(event.target.value); setPack(null); }}><option value="seedance">Seedance</option><option value="kling">Kling</option><option value="viggle">Viggle</option></select><button className="primary" disabled={busy || !shotId} onClick={() => void generate()}>Tạo gói prompt</button></div>
    {pack && <div className="catalog-composed"><strong>{pack.provider.toUpperCase()} · {pack.workflow}</strong><p>{pack.guidance}</p><textarea readOnly rows={14} value={pack.prompt} aria-label="Prompt video theo shot" /><div className="inline-form"><button className="outline" onClick={() => void navigator.clipboard.writeText(pack.prompt).then(() => setStatus('Đã sao chép prompt.')).catch(() => setError('Không sao chép được prompt.'))}>Sao chép prompt</button><a href={pack.docs} target="_blank" rel="noopener noreferrer">Tài liệu provider ↗</a></div>
      {!!pack.attachments.length && <div className="catalog-ref-grid">{pack.attachments.map(ref => <div key={`${ref.code}:${ref.fileName}`}>{ref.assetVersionId ? <a href={`/api/studio/assets/versions/${ref.assetVersionId}/media`} target="_blank" rel="noopener noreferrer"><img src={`/api/studio/assets/versions/${ref.assetVersionId}/media`} alt={ref.fileName} /></a> : <div className="review-icon">○</div>}<small>{ref.fileName}</small></div>)}</div>}
      {pack.missingPrerequisites.length ? <p className="error" role="status">Còn thiếu: {pack.missingPrerequisites.join(', ')}</p> : <p role="status">Đủ ảnh cho gói chuẩn bị thủ công.</p>}
      <p className="muted">Gói này để chuẩn bị và tải ảnh lên provider thủ công. Film Studio chưa gửi job trả phí qua API.</p>
    </div>}
    {status && <p role="status">{status}</p>}{error && <p className="error" role="alert">{error}</p>}
  </div>;
}
