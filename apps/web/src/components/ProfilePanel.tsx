'use client';
import { useCallback, useEffect, useState } from 'react';

type Profile = {
  user: { email: string; role: 'ADMIN' | 'USER'; displayName: string; discordConfigured: boolean };
  wallet: { balance: string | null; spent: string; unlimited: boolean };
  pricing: { vndPer1000: number; seedreamPerImage: number; seedancePerSecond: number };
  entries: { id: string; kind: string; delta: string; note: string; createdAt: string }[];
  purchases: { id: string; orderCode: string; tokens: number; amountVnd: number; status: string; checkoutUrl: string | null; createdAt: string }[];
  usage: { id: string; provider: string; model: string; workflow: string; status: string; billedTokens: number; meteredTokens: number; providerUsage: unknown; createdAt: string }[];
  usageSummary: { provider: string; _sum: { billedTokens: number | null; meteredTokens: number | null }; _count: { id: number } }[];
};
type Summary = { users: { id: string; email: string; role: string; wallet: { balance: string; spent: string }; usage: { meteredTokens: number | null; billedTokens: number | null } }[]; purchases: { id: string; email: string; tokens: number; amountVnd: number; status: string; createdAt: string }[] };
const count = (value: number | string) => typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value).toLocaleString('vi-VN') : Number(value).toLocaleString('vi-VN');
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers }, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
  return data as T;
}

export function ProfilePanel() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [name, setName] = useState('');
  const [webhook, setWebhook] = useState('');
  const [tokens, setTokens] = useState(1000);
  const [pricing, setPricing] = useState({ vndPer1000: 0, seedreamPerImage: 0, seedancePerSecond: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const data = await request<Profile>('me/profile');
    setProfile(data); setName(data.user.displayName); setPricing(data.pricing);
    if (data.user.role === 'ADMIN') setSummary(await request<Summary>('admin/token-summary'));
    else setSummary(null);
  }, []);
  useEffect(() => { void load().catch(error => setError(String(error))); }, [load]);
  async function act(action: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await action(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); } }
  if (!profile) return <div className="panel">Đang tải hồ sơ…{error && <p role="alert" className="error">{error}</p>}</div>;
  return <div className="profile-grid">
    <section className="panel"><p className="eyebrow">HỒ SƠ</p><h2>{profile.user.email}</h2><p>{profile.user.role === 'ADMIN' ? 'Quản trị viên · token không giới hạn' : `Số dư: ${count(profile.wallet.balance || 0)} token`}</p><p className="muted">Đã dùng: {count(profile.wallet.spent)} token Film Studio</p>
      <form onSubmit={event => { event.preventDefault(); void act(async () => { await request('me/profile', { method: 'PUT', body: JSON.stringify({ displayName: name, ...(webhook.trim() ? { discordWebhookUrl: webhook.trim() } : {}) }) }); setWebhook(''); await load(); setNotice('Đã lưu hồ sơ'); }); }}>
        <label>Tên hiển thị<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
        <label>Discord webhook cá nhân<input type="url" value={webhook} placeholder={profile.user.discordConfigured ? 'Đã cấu hình; để trống nếu không đổi' : 'https://discord.com/api/webhooks/…'} onChange={event => setWebhook(event.target.value)} /></label>
        <div className="inline-form"><button className="primary" disabled={busy}>Lưu hồ sơ</button>{profile.user.discordConfigured && <button type="button" className="outline" disabled={busy} onClick={() => void act(async () => { await request('me/profile', { method: 'PUT', body: JSON.stringify({ discordWebhookUrl: null }) }); await load(); })}>Tắt Discord</button>}</div>
      </form>
    </section>
    {profile.user.role !== 'ADMIN' && <section className="panel"><p className="eyebrow">NẠP TOKEN</p><h2>Mua token qua PayOS</h2><p className="muted">{count(profile.pricing.vndPer1000)} VND / 1.000 token</p><label>Số token<input type="number" min={1000} max={1000000} step={1000} value={tokens} onChange={event => setTokens(Number(event.target.value))} /></label><p>Tạm tính {count(tokens / 1000 * profile.pricing.vndPer1000)} VND</p><button className="primary" disabled={busy || !profile.pricing.vndPer1000} onClick={() => void act(async () => { const result = await request<{ checkoutUrl: string }>('me/token-checkout', { method: 'POST', body: JSON.stringify({ tokens }) }); window.location.assign(result.checkoutUrl); })}>Đến trang thanh toán</button></section>}
    {profile.user.role === 'ADMIN' && <section className="panel"><p className="eyebrow">QUẢN TRỊ TOKEN</p><h2>Giá và mức sử dụng</h2><form onSubmit={event => { event.preventDefault(); void act(async () => { await request('admin/token-pricing', { method: 'PUT', body: JSON.stringify(pricing) }); await load(); setNotice('Đã lưu cấu hình giá'); }); }}><label>VND / 1.000 token<input type="number" min={0} value={pricing.vndPer1000} onChange={event => setPricing({ ...pricing, vndPer1000: Number(event.target.value) })} /></label><label>Token / ảnh Seedream<input type="number" min={0} value={pricing.seedreamPerImage} onChange={event => setPricing({ ...pricing, seedreamPerImage: Number(event.target.value) })} /></label><label>Token / giây Seedance<input type="number" min={0} value={pricing.seedancePerSecond} onChange={event => setPricing({ ...pricing, seedancePerSecond: Number(event.target.value) })} /></label><button className="primary" disabled={busy}>Lưu giá</button></form></section>}
    {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status">{notice}</p>}
    <section className="panel profile-wide"><h2>Thống kê tạo nội dung</h2><div className="brief-summary">{profile.usageSummary.map(row => <span key={row.provider}>{row.provider}: {row._count.id} tác vụ · {count(row._sum.meteredTokens || 0)} token theo định mức · {count(row._sum.billedTokens || 0)} token đã trừ</span>)}</div><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Provider</th><th>Trạng thái</th><th>Định mức</th><th>Đã trừ</th><th>Provider usage</th></tr></thead><tbody>{profile.usage.map(job => <tr key={job.id}><td>{new Date(job.createdAt).toLocaleString('vi-VN')}</td><td>{job.provider} · {job.model}</td><td>{job.status}</td><td>{count(job.meteredTokens)}</td><td>{count(job.billedTokens)}</td><td>{job.providerUsage ? JSON.stringify(job.providerUsage).slice(0, 120) : 'Chưa có số liệu'}</td></tr>)}</tbody></table></div></section>
    <section className="panel profile-wide"><h2>Giao dịch token</h2><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Loại</th><th>Token</th><th>Chi tiết</th></tr></thead><tbody>{profile.entries.map(entry => <tr key={entry.id}><td>{new Date(entry.createdAt).toLocaleString('vi-VN')}</td><td>{entry.kind}</td><td>{count(entry.delta)}</td><td>{entry.note}</td></tr>)}</tbody></table></div><h3>Đơn PayOS</h3><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Token</th><th>VND</th><th>Trạng thái</th></tr></thead><tbody>{profile.purchases.map(purchase => <tr key={purchase.id}><td>{new Date(purchase.createdAt).toLocaleString('vi-VN')}</td><td>{count(purchase.tokens)}</td><td>{count(purchase.amountVnd)}</td><td>{purchase.status === 'PENDING' && purchase.checkoutUrl ? <a href={purchase.checkoutUrl} target="_blank" rel="noreferrer">Thanh toán ↗</a> : purchase.status}</td></tr>)}</tbody></table></div></section>
    {summary && <section className="panel profile-wide"><h2>Admin · người dùng và giao dịch</h2><div className="profile-scroll"><table><thead><tr><th>Email</th><th>Role</th><th>Số dư</th><th>Đã trừ ví</th><th>Định mức nội dung</th></tr></thead><tbody>{summary.users.map(user => <tr key={user.id}><td>{user.email}</td><td>{user.role}</td><td>{user.role === 'ADMIN' ? 'Không giới hạn' : count(user.wallet.balance)}</td><td>{count(user.wallet.spent)}</td><td>{count(user.usage.meteredTokens || 0)}</td></tr>)}</tbody></table></div><h3>Thanh toán gần đây</h3><div className="profile-scroll"><table><thead><tr><th>Email</th><th>Token</th><th>VND</th><th>Trạng thái</th></tr></thead><tbody>{summary.purchases.map(purchase => <tr key={purchase.id}><td>{purchase.email}</td><td>{count(purchase.tokens)}</td><td>{count(purchase.amountVnd)}</td><td>{purchase.status}</td></tr>)}</tbody></table></div></section>}
  </div>;
}
