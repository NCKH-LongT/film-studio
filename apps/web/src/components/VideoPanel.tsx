'use client';
import { useCallback, useEffect, useState } from 'react';

type Take = { id: string; status: string; createdAt: string };

export function VideoPanel({ shotId, initialPrompt, canReview, canEdit, onApproved }: { shotId: string; initialPrompt: string; canReview: boolean; canEdit: boolean; onApproved: () => Promise<void> }) {
  const [takes, setTakes] = useState<Take[]>([]);
  const [editedPrompt, setEditedPrompt] = useState<string | null>(null);
  const prompt = editedPrompt ?? initialPrompt;
  const [duration, setDuration] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const load = useCallback(async () => {
    const response = await fetch(`/api/studio/shots/${shotId}/takes`);
    if (response.ok) setTakes(await response.json());
  }, [shotId]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [load]);

  async function generate() {
    setBusy(true); setError(''); setStatus('Queued');
    try {
      const response = await fetch(`/api/studio/shots/${shotId}/video-generations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'mock', model: 'mock-video', prompt, durationSec: duration, idempotencyKey: crypto.randomUUID() }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || 'Video request failed');
      setStatus('Processing — candidate appears below when ready');
    } catch (cause) { setStatus(''); setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  async function review(id: string, action: 'approve' | 'reject') {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/takes/${id}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || 'Review failed');
      await load();
      if (action === 'approve') await onApproved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  async function deleteRejected(id: string) {
    if (!window.confirm('Xóa take đã từ chối khỏi danh sách? Nếu còn tệp video, hệ thống cũng sẽ xóa tệp đó.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/studio/takes/${id}`, { method: 'DELETE' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(result.message || `HTTP ${response.status}`);
      await load();
      setStatus('Đã xóa take bị từ chối.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  return <div className="video-panel">
    <h4>Video takes</h4>
    {canEdit && <><p className="muted">Mock clips verify the full production flow without a paid provider.</p><div className="inline-form"><textarea aria-label="Video prompt" rows={3} value={prompt} onChange={event => setEditedPrompt(event.target.value)} /><select aria-label="Duration" value={duration} onChange={event => setDuration(Number(event.target.value))}>{[3, 5, 7, 10].map(seconds => <option key={seconds} value={seconds}>{seconds}s</option>)}</select><button className="primary" disabled={busy || !prompt.trim()} onClick={() => void generate()}>Generate mock take</button></div></>}
    {status && <p className="muted" role="status">{status}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {takes.map(take => <div className={`take-card${take.status === 'REJECTED' ? ' no-media' : ''}`} key={take.id}>
      {take.status !== 'REJECTED' && <video controls preload="metadata" src={`/api/studio/takes/${take.id}/media`} />}
      <div><span className={`badge ${take.status.toLowerCase()}`}>{take.status}</span><small>{new Date(take.createdAt).toLocaleString()}</small>
        {canReview && take.status === 'PENDING' && <div className="review-actions"><button disabled={busy} onClick={() => void review(take.id, 'reject')}>Reject</button><button className="primary" disabled={busy} onClick={() => void review(take.id, 'approve')}>Select take</button></div>}
        {canReview && take.status === 'REJECTED' && <button className="danger-outline" disabled={busy} onClick={() => void deleteRejected(take.id)}>Xóa take</button>}
      </div>
    </div>)}
  </div>;
}
