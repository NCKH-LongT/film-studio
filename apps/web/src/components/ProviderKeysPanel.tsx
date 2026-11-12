'use client';
import { useCallback, useEffect, useState } from 'react';

type Key = { provider: string; configured: boolean; updatedAt: string | null };
const names: Record<string, string> = { bytedance: 'ByteDance ModelArk', byteplus: 'BytePlus ModelArk', viggle: 'Viggle', kling: 'Kling', firebase: 'Firebase Storage' };

export function ProviderKeysPanel() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => { const response = await fetch('/api/studio/me/provider-keys'); if (!response.ok) throw new Error(`HTTP ${response.status}`); setKeys(await response.json()); }, []);
  useEffect(() => { void load().catch(cause => setError(String(cause))); }, [load]);
  async function save() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/studio/me/provider-keys/${editing}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      setValue(''); setEditing(null); setNotice('Đã lưu credential mã hóa.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function remove(provider: string) {
    if (!window.confirm(`Xóa key ${names[provider]}? Job mới sẽ không dùng key này.`)) return;
    setBusy(true); setError('');
    try { const response = await fetch(`/api/studio/me/provider-keys/${provider}`, { method: 'DELETE' }); if (!response.ok) throw new Error(`HTTP ${response.status}`); await load(); setNotice('Đã xóa key.'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel provider-keys"><p className="eyebrow">ACCOUNT SETTINGS</p><h2>Khóa provider của tôi</h2><p className="muted">Key được mã hóa trên server; sau khi lưu, trang chỉ hiện trạng thái. ByteDance và BytePlus dùng chung luồng ModelArk. Firebase cần JSON service account; có thể thêm <code>storageBucket</code> nếu bucket khác tên mặc định.</p>
    {keys.map(key => <div className="provider-key-row" key={key.provider}><div><strong>{names[key.provider] || key.provider}</strong><small>{key.configured ? `Đã lưu · cập nhật ${new Date(key.updatedAt!).toLocaleString('vi-VN')}` : 'Chưa cấu hình'}</small></div><div className="inline-form"><button type="button" className="outline" disabled={busy} onClick={() => { setEditing(key.provider); setValue(''); }}>{key.configured ? 'Thay key' : 'Thêm key'}</button>{key.configured && <button type="button" className="danger-outline" disabled={busy} onClick={() => void remove(key.provider)}>Xóa</button>}</div></div>)}
    {editing && <div className="provider-key-editor"><label>{names[editing]} · {editing === 'firebase' ? 'JSON service account' : 'API key'}<textarea value={value} rows={editing === 'firebase' ? 8 : 3} autoComplete="off" spellCheck={false} onChange={event => setValue(event.target.value)} /></label><div className="inline-form"><button type="button" className="primary" disabled={busy || value.length < 8} onClick={() => void save()}>Lưu key</button><button type="button" className="outline" onClick={() => { setEditing(null); setValue(''); }}>Hủy</button></div></div>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert" className="error">{error}</p>}
  </section>;
}
