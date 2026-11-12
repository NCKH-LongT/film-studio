'use client';
import { useEffect, useState } from 'react';

export function ProjectDeleteDialog({ name, deleting, onCancel, onDelete }: { name: string; deleting: boolean; onCancel: () => void; onDelete: (confirmation: string) => Promise<void> }) {
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { const listener = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onCancel(); }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener); }, [busy, onCancel]);
  async function submit() { setBusy(true); setError(''); try { await onDelete(confirmation); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } }
  return <div className="project-delete-backdrop"><section className="project-delete-dialog panel" role="dialog" aria-modal="true" aria-labelledby="project-delete-title"><h2 id="project-delete-title">Xóa dự án {name}</h2><p>Toàn bộ tập, cảnh, shot, ảnh, video, bản dựng và dữ liệu liên quan trên server sẽ bị xóa. Không thể hoàn tác. Ảnh gốc trong Google Drive không bị thay đổi.</p>{deleting && <p role="status">Lần xóa trước đang dở; bấm lại để hoàn tất dọn dẹp.</p>}<label>Nhập chính xác tên phim để xác nhận<input autoFocus value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" /></label>{error && <p className="error" role="alert">{error}</p>}<div className="dialog-actions"><button className="outline" type="button" disabled={busy} onClick={onCancel}>Hủy</button><button className="danger" type="button" disabled={busy || confirmation !== name} onClick={() => void submit()}>{busy ? 'Đang xóa…' : 'Xóa toàn bộ dự án'}</button></div></section></div>;
}
