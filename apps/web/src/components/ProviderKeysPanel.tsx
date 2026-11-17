'use client';
import { useCallback, useEffect, useState } from 'react';

type Key = { provider: string; configured: boolean; updatedAt: string | null };
type WanSettings = { model: string; region: 'intl' | 'china'; keySource: 'personal' | 'system'; keyConfigured: boolean; personalKeyConfigured: boolean; systemKeyConfigured: boolean; canUseSystemKey: boolean; models: { id: string; label: string }[] };
const names: Record<string, string> = { bytedance: 'ByteDance ModelArk', byteplus: 'BytePlus ModelArk', viggle: 'Viggle', kling: 'Kling', wan: 'Alibaba Model Studio · Wan', firebase: 'Firebase Storage' };

export function ProviderKeysPanel() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [wan, setWan] = useState<WanSettings | null>(null);
  const [wanDraft, setWanDraft] = useState<{ model: string; region: 'intl' | 'china'; keySource: 'personal' | 'system' } | null>(null);
  const load = useCallback(async () => {
    const [keysResponse, wanResponse] = await Promise.all([fetch('/api/studio/me/provider-keys'), fetch('/api/studio/me/wan-video-settings')]);
    if (!keysResponse.ok || !wanResponse.ok) throw new Error(`HTTP ${!keysResponse.ok ? keysResponse.status : wanResponse.status}`);
    const [nextKeys, nextWan] = await Promise.all([keysResponse.json() as Promise<Key[]>, wanResponse.json() as Promise<WanSettings>]);
    setKeys(nextKeys); setWan(nextWan); setWanDraft({ model: nextWan.model, region: nextWan.region, keySource: nextWan.keySource });
  }, []);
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
  async function saveWanSettings() {
    if (!wanDraft) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/studio/me/wan-video-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(wanDraft) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      setNotice('Đã lưu model Wan cho các take mới.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel provider-keys"><p className="eyebrow">ACCOUNT SETTINGS</p><h2>Khóa provider của tôi</h2><p className="muted">Key được mã hóa trên server; sau khi lưu, trang chỉ hiện trạng thái. ByteDance và BytePlus dùng chung luồng ModelArk. Firebase cần JSON service account; có thể thêm <code>storageBucket</code> nếu bucket khác tên mặc định.</p>
    {keys.map(key => <div className="provider-key-row" key={key.provider}><div><strong>{names[key.provider] || key.provider}</strong><small>{key.configured ? `Đã lưu · cập nhật ${new Date(key.updatedAt!).toLocaleString('vi-VN')}` : 'Chưa cấu hình'}</small></div><div className="inline-form"><button type="button" className="outline" disabled={busy} onClick={() => { setEditing(key.provider); setValue(''); }}>{key.configured ? 'Thay key' : 'Thêm key'}</button>{key.configured && <button type="button" className="danger-outline" disabled={busy} onClick={() => void remove(key.provider)}>Xóa</button>}</div></div>)}
    {editing && <div className="provider-key-editor"><label>{names[editing]} · {editing === 'firebase' ? 'JSON service account' : 'API key'}<textarea value={value} rows={editing === 'firebase' ? 8 : 3} autoComplete="off" spellCheck={false} onChange={event => setValue(event.target.value)} /></label><div className="inline-form"><button type="button" className="primary" disabled={busy || value.length < 8} onClick={() => void save()}>Lưu key</button><button type="button" className="outline" onClick={() => { setEditing(null); setValue(''); }}>Hủy</button></div></div>}
    {wan && wanDraft && <div className="provider-key-editor"><h3>Model Wan cho take mới</h3><p className="muted">Wan tạo video cho từng shot; bước dựng timeline ghép các take đã duyệt. Key và model phải cùng khu vực Alibaba Model Studio.</p><label>Nguồn API key<select value={wanDraft.keySource} onChange={event => setWanDraft({ ...wanDraft, keySource: event.target.value as 'personal' | 'system' })}><option value="personal">Key cá nhân</option>{wan.canUseSystemKey && <option value="system">Key hệ thống (admin)</option>}</select></label><label>Model<input value={wanDraft.model} list="wan-model-suggestions" disabled={wanDraft.keySource === 'system'} onChange={event => setWanDraft({ ...wanDraft, model: event.target.value })} /></label><datalist id="wan-model-suggestions">{wan.models.map(model => <option key={model.id} value={model.id} label={model.label} />)}</datalist><label>Khu vực<select value={wanDraft.region} disabled={wanDraft.keySource === 'system'} onChange={event => setWanDraft({ ...wanDraft, region: event.target.value as 'intl' | 'china' })}><option value="intl">Quốc tế · Singapore</option><option value="china">Trung Quốc · Bắc Kinh</option></select></label><p className="muted">{wanDraft.keySource === 'system' ? wan.systemKeyConfigured ? 'Đang dùng key, model và khu vực hệ thống.' : 'Key hệ thống chưa cấu hình trong Jenkins.' : wan.personalKeyConfigured ? 'Key cá nhân đã lưu.' : 'Hãy thêm Wan API key cá nhân ở trên.'}</p><button type="button" className="primary" disabled={busy} onClick={() => void saveWanSettings()}>Lưu lựa chọn Wan</button></div>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert" className="error">{error}</p>}
  </section>;
}
