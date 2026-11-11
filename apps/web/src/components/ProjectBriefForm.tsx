'use client';
import { useState } from 'react';

export type ProjectBrief = {
  name: string; synopsis: string; genre: string; targetDurationMin: number;
  audience: string; visualStyle: string; language: string; aspectRatio: '16:9' | '9:16';
};
export const emptyBrief: ProjectBrief = { name: '', synopsis: '', genre: '', targetDurationMin: 60, audience: '', visualStyle: '', language: 'vi', aspectRatio: '16:9' };

export function ProjectBriefForm({ initial, submitLabel, onSubmit }: { initial: ProjectBrief; submitLabel: string; onSubmit: (brief: ProjectBrief) => Promise<void> }) {
  const [brief, setBrief] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof ProjectBrief>(key: K, value: ProjectBrief[K]) => { setBrief(current => ({ ...current, [key]: value })); setSaved(false); };
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(brief); setSaved(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <form className="brief-form" onSubmit={event => void submit(event)}>
    <label>Tên phim<input value={brief.name} maxLength={120} required onChange={event => set('name', event.target.value)} placeholder="Tên dự án phim" /></label>
    <label>Nội dung / ý tưởng chính<textarea value={brief.synopsis} maxLength={5000} rows={4} onChange={event => set('synopsis', event.target.value)} placeholder="Nhân vật, xung đột và điều bạn muốn kể" /></label>
    <div className="brief-two"><label>Thể loại<input value={brief.genre} maxLength={120} onChange={event => set('genre', event.target.value)} placeholder="Phiêu lưu, tâm lý..." /></label><label>Độ dài mục tiêu (phút)<input type="number" min={1} max={600} required value={brief.targetDurationMin} onChange={event => set('targetDurationMin', Number(event.target.value))} /></label></div>
    <div className="brief-two"><label>Khán giả mục tiêu<input value={brief.audience} maxLength={120} onChange={event => set('audience', event.target.value)} placeholder="Gia đình, 16+..." /></label><label>Phong cách hình ảnh<input value={brief.visualStyle} maxLength={500} onChange={event => set('visualStyle', event.target.value)} placeholder="Điện ảnh, hoạt hình..." /></label></div>
    <div className="brief-two"><label>Ngôn ngữ<input value={brief.language} minLength={2} maxLength={10} required onChange={event => set('language', event.target.value)} /></label><label>Khung hình<select value={brief.aspectRatio} onChange={event => set('aspectRatio', event.target.value as '16:9' | '9:16')}><option value="16:9">16:9 ngang</option><option value="9:16">9:16 dọc</option></select></label></div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="brief-actions"><button className="primary" disabled={busy}>{busy ? 'Đang lưu…' : submitLabel}</button>{saved && <span role="status">Đã lưu</span>}</div>
  </form>;
}
