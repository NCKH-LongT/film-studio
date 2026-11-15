'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

type Profile = {
  user: { email: string; role: 'ADMIN' | 'USER'; displayName: string; discordConfigured: boolean };
  wallet: { balance: string | null; spent: string; unlimited: boolean };
  pricing: { vndPer1000: number; seedreamPerImage: number; seedancePerSecond: number };
  entries: { id: string; kind: string; delta: string; note: string; createdAt: string }[];
  purchases: { id: string; orderCode: string; tokens: number; amountVnd: number; status: string; checkoutUrl: string | null; createdAt: string }[];
  usage: { id: string; provider: string; model: string; workflow: string; status: string; billedTokens: number; meteredTokens: number; providerUsage: unknown; createdAt: string }[];
  usageSummary: { provider: string; _sum: { billedTokens: number | null; meteredTokens: number | null }; _count: { id: number } }[];
};
type Summary = { users: { id: string; email: string; role: string; wallet: { balance: string; spent: string }; usage: { meteredTokens: number | null; billedTokens: number | null } }[]; purchases: { id: string; email: string; tokens: number; amountVnd: number; status: string; createdAt: string }[]; adjustments: { id: string; kind: string; email: string; tokens: string; note: string; createdAt: string }[] };
type Tab = 'overview' | 'payments' | 'activity' | 'admin';
type SyncResult = { status: string; providerStatus?: string; tokens: number };
const count = (value: number | string) => typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value).toLocaleString('vi-VN') : Number(value).toLocaleString('vi-VN');
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers }, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
  return data as T;
}

export function ProfilePanel({ paymentOpenSignal = 0 }: { paymentOpenSignal?: number }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [syncingOrder, setSyncingOrder] = useState('');
  const paymentReturnHandled = useRef(false);
  const [name, setName] = useState('');
  const [webhook, setWebhook] = useState('');
  const [tokens, setTokens] = useState(1000);
  const [grantUserId, setGrantUserId] = useState('');
  const [grantTokens, setGrantTokens] = useState(1000);
  const [grantReason, setGrantReason] = useState('');
  const [tokenAction, setTokenAction] = useState<'grant' | 'revoke'>('grant');
  const grantRequestId = useRef('');
  const [pricing, setPricing] = useState({ vndPer1000: 0, seedreamPerImage: 0, seedancePerSecond: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const data = await request<Profile>('me/profile');
    setProfile(data); setName(data.user.displayName); setPricing(data.pricing);
    window.dispatchEvent(new CustomEvent('film-wallet-updated', { detail: data.wallet.balance }));
    if (data.user.role === 'ADMIN') setSummary(await request<Summary>('admin/token-summary'));
    else setSummary(null);
  }, []);
  useEffect(() => { void load().catch(error => setError(String(error))); }, [load]);
  useEffect(() => { if (paymentOpenSignal) setTab('payments'); }, [paymentOpenSignal]);
  useEffect(() => {
    if (!profile || paymentReturnHandled.current) return;
    paymentReturnHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const payment = params.get('payment');
    if (!payment) return;
    setTab('payments');
    const orderCode = params.get('orderCode');
    for (const key of ['payment', 'orderCode', 'code', 'status', 'cancel', 'id']) params.delete(key);
    window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
    if (payment === 'cancel') { setNotice('Bạn đã hủy thanh toán. Số dư không thay đổi.'); return; }
    if (payment !== 'success' || !orderCode || !/^\d{1,16}$/.test(orderCode)) { setError('Thiếu mã đơn PayOS. Mở đơn đang chờ và bấm Kiểm tra lại.'); return; }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const check = async () => {
      attempts += 1;
      setSyncingOrder(orderCode);
      try {
        const result = await request<SyncResult>(`me/token-purchases/${orderCode}/sync`, { method: 'POST' });
        if (stopped) return;
        await load();
        if (result.status === 'PAID') { setNotice(`Đã xác nhận thanh toán và cộng ${count(result.tokens)} token.`); setSyncingOrder(''); return; }
        if (result.providerStatus === 'CANCELLED') { setNotice('PayOS báo đơn đã hủy; token chưa được cộng.'); setSyncingOrder(''); return; }
        setNotice('Đang chờ PayOS xác nhận thanh toán…');
      } catch (cause) { if (!stopped) setError(cause instanceof Error ? cause.message : String(cause)); }
      if (stopped) return;
      if (attempts < 10) timer = setTimeout(() => void check(), 3000);
      else { setSyncingOrder(''); setNotice('Chưa xác nhận được đơn. Bạn có thể bấm Kiểm tra lại trong danh sách giao dịch.'); }
    };
    void check();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [profile?.user.email, load]);
  async function act(action: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await action(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); } }
  async function syncOrder(orderCode: string) {
    setSyncingOrder(orderCode);
    try { await act(async () => {
      const result = await request<SyncResult>(`me/token-purchases/${orderCode}/sync`, { method: 'POST' });
      await load();
      setNotice(result.status === 'PAID' ? `Đã xác nhận thanh toán và cộng ${count(result.tokens)} token.` : `PayOS: ${result.providerStatus || result.status}. Chưa cộng token.`);
    }); } finally { setSyncingOrder(''); }
  }
  if (!profile) return <div className="panel">Đang tải hồ sơ…{error && <p role="alert" className="error">{error}</p>}</div>;
  return <div className="profile-page">
    <header className="profile-hero"><div><p className="eyebrow">TÀI KHOẢN FILM STUDIO</p><h1>Hồ sơ & token</h1><p>{profile.user.email}</p></div><div className="profile-balance"><span>Số dư token</span><strong>{profile.user.role === 'ADMIN' ? 'Không giới hạn' : count(profile.wallet.balance || 0)}</strong><small>{profile.user.role === 'ADMIN' ? 'Quản trị viên' : 'Token Film Studio'}</small></div></header>
    <div className="profile-metrics"><div><span>Đã dùng từ ví</span><strong>{count(profile.wallet.spent)}</strong></div><div><span>Tác vụ AI hoàn tất</span><strong>{count(profile.usageSummary.reduce((sum, row) => sum + row._count.id, 0))}</strong></div><div><span>Đơn thanh toán</span><strong>{count(profile.purchases.length)}</strong></div></div>
    <nav className="profile-tabs" aria-label="Mục hồ sơ">{([['overview', 'Tổng quan'], ...(profile.user.role === 'USER' ? [['payments', 'Thanh toán']] : []), ['activity', 'Hoạt động'], ...(profile.user.role === 'ADMIN' ? [['admin', 'Quản trị']] : [])] as [Tab, string][]).map(([key, label]) => <button key={key} type="button" className={tab === key ? 'active' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>)}</nav>
    {error && <p role="alert" className="profile-alert error">{error}</p>}{notice && <p role="status" className="profile-alert">{notice}</p>}
    <div className="profile-grid">
    {tab === 'overview' && <section className="panel"><p className="eyebrow">HỒ SƠ</p><h2>Thông tin cá nhân</h2><p className="muted">{profile.user.role === 'ADMIN' ? 'Quản trị viên · token không giới hạn' : 'Quản lý thông tin và thông báo cá nhân'}</p>
      <form onSubmit={event => { event.preventDefault(); void act(async () => { await request('me/profile', { method: 'PUT', body: JSON.stringify({ displayName: name, ...(webhook.trim() ? { discordWebhookUrl: webhook.trim() } : {}) }) }); setWebhook(''); await load(); setNotice('Đã lưu hồ sơ'); }); }}>
        <label>Tên hiển thị<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
        <label>Discord webhook cá nhân<input type="url" value={webhook} placeholder={profile.user.discordConfigured ? 'Đã cấu hình; để trống nếu không đổi' : 'https://discord.com/api/webhooks/…'} onChange={event => setWebhook(event.target.value)} /></label>
        <div className="profile-actions"><button className="primary" disabled={busy}>Lưu hồ sơ</button>{profile.user.discordConfigured && <button type="button" className="outline" disabled={busy} onClick={() => void act(async () => { await request('me/discord/test', { method: 'POST' }); setNotice('Đã gửi tin nhắn thử tới Discord cá nhân.'); })}>Thử Discord</button>}{profile.user.discordConfigured && <button type="button" className="outline" disabled={busy} onClick={() => void act(async () => { await request('me/profile', { method: 'PUT', body: JSON.stringify({ discordWebhookUrl: null }) }); await load(); setNotice('Đã tắt Discord cá nhân.'); })}>Tắt Discord</button>}</div>
      </form>
    </section>}
    {tab === 'payments' && profile.user.role === 'USER' && <section className="panel"><p className="eyebrow">NẠP TOKEN</p><h2>Mua token qua PayOS</h2><p className="muted">{count(profile.pricing.vndPer1000)} VND / 1.000 token</p><label>Số token<input type="number" min={1000} max={1000000} step={1000} value={tokens} onChange={event => setTokens(Number(event.target.value))} /></label><p>Tạm tính {count(tokens / 1000 * profile.pricing.vndPer1000)} VND</p><button className="primary" disabled={busy || !profile.pricing.vndPer1000} onClick={() => void act(async () => { const result = await request<{ checkoutUrl: string }>('me/token-checkout', { method: 'POST', body: JSON.stringify({ tokens }) }); window.location.assign(result.checkoutUrl); })}>Đến trang thanh toán</button></section>}
    {tab === 'payments' && <section className="panel"><p className="eyebrow">ĐỐI SOÁT</p><h2>Trạng thái thanh toán</h2><p>PayOS xác nhận qua webhook. Nếu đã trả tiền mà đơn còn chờ, bấm <strong>Kiểm tra lại</strong> bên dưới để đối chiếu trực tiếp với PayOS.</p><p className="muted">Token chỉ được cộng sau khi PayOS xác nhận đúng đơn và đủ số tiền.</p></section>}
    {tab === 'admin' && profile.user.role === 'ADMIN' && <section className="panel"><p className="eyebrow">QUẢN TRỊ TOKEN</p><h2>Giá và mức sử dụng</h2><form onSubmit={event => { event.preventDefault(); void act(async () => { await request('admin/token-pricing', { method: 'PUT', body: JSON.stringify(pricing) }); await load(); setNotice('Đã lưu cấu hình giá'); }); }}><label>VND / 1.000 token<input type="number" min={0} value={pricing.vndPer1000} onChange={event => setPricing({ ...pricing, vndPer1000: Number(event.target.value) })} /></label><label>Token / ảnh Seedream<input type="number" min={0} value={pricing.seedreamPerImage} onChange={event => setPricing({ ...pricing, seedreamPerImage: Number(event.target.value) })} /></label><label>Token / giây Seedance<input type="number" min={0} value={pricing.seedancePerSecond} onChange={event => setPricing({ ...pricing, seedancePerSecond: Number(event.target.value) })} /></label><button className="primary" disabled={busy}>Lưu giá</button></form></section>}
    {tab === 'admin' && profile.user.role === 'ADMIN' && <section className="panel"><p className="eyebrow">QUẢN TRỊ TOKEN</p><h2>Điều chỉnh token người dùng</h2><form onSubmit={event => { event.preventDefault(); void act(async () => {
      if (!grantRequestId.current) grantRequestId.current = crypto.randomUUID();
      const recipient = summary?.users.find(user => user.id === grantUserId);
      await request(`admin/users/${encodeURIComponent(grantUserId)}/tokens${tokenAction === 'revoke' ? '/revoke' : ''}`, { method: 'POST', body: JSON.stringify({ tokens: grantTokens, reason: grantReason, requestId: grantRequestId.current }) });
      await load(); grantRequestId.current = ''; setGrantReason(''); setNotice(`Đã ${tokenAction === 'revoke' ? 'thu hồi' : 'cấp'} ${count(grantTokens)} token ${tokenAction === 'revoke' ? 'từ' : 'cho'} ${recipient?.email || 'người dùng'}.`);
    }); }}>
      <label>Thao tác<select value={tokenAction} onChange={event => { setTokenAction(event.target.value as 'grant' | 'revoke'); grantRequestId.current = ''; }}><option value="grant">Cấp token</option><option value="revoke">Thu hồi token</option></select></label>
      <label>Người nhận<select required value={grantUserId} onChange={event => { setGrantUserId(event.target.value); grantRequestId.current = ''; }}><option value="">Chọn tài khoản</option>{summary?.users.filter(user => user.role === 'USER').map(user => <option key={user.id} value={user.id}>{user.email} · hiện có {count(user.wallet.balance)} token</option>)}</select></label>
      <label>Số token<input type="number" min={1} max={tokenAction === 'revoke' ? Math.min(10000000, Number(summary?.users.find(user => user.id === grantUserId)?.wallet.balance || 0)) : 10000000} step={1} required value={grantTokens} onChange={event => { setGrantTokens(Number(event.target.value)); grantRequestId.current = ''; }} /></label>
      <label>Ghi chú<input maxLength={200} value={grantReason} placeholder="Ví dụ: token dùng thử" onChange={event => { setGrantReason(event.target.value); grantRequestId.current = ''; }} /></label>
      <button className={tokenAction === 'revoke' ? 'danger-outline' : 'primary'} type="submit" disabled={busy || !grantUserId || tokenAction === 'revoke' && (grantTokens < 1 || BigInt(grantTokens) > BigInt(summary?.users.find(user => user.id === grantUserId)?.wallet.balance || 0))}>{tokenAction === 'revoke' ? 'Thu hồi token' : 'Cấp token'}</button>
    </form></section>}
    {tab === 'admin' && <section className="panel profile-wide"><div className="profile-section-head"><div><p className="eyebrow">THÔNG BÁO</p><h2>Discord quản trị</h2></div><button type="button" className="outline" disabled={busy} onClick={() => void act(async () => { await request('admin/discord/test', { method: 'POST' }); setNotice('Đã gửi tin nhắn thử tới Discord quản trị.'); })}>Gửi tin nhắn thử</button></div><p className="muted">Dùng DISCORD_ADMIN_WEBHOOK_URL trên API server. Nếu thử thất bại, kiểm tra biến môi trường của container API.</p></section>}
    {tab === 'overview' && <section className="panel"><p className="eyebrow">MỨC SỬ DỤNG</p><h2>Tạo nội dung</h2><div className="profile-provider-list">{profile.usageSummary.length ? profile.usageSummary.map(row => <div key={row.provider}><strong>{row.provider}</strong><span>{count(row._count.id)} tác vụ</span><span>{count(row._sum.meteredTokens || 0)} định mức · {count(row._sum.billedTokens || 0)} đã trừ</span></div>) : <p className="muted">Chưa có tác vụ AI hoàn tất.</p>}</div><button type="button" className="outline" onClick={() => setTab('activity')}>Xem lịch sử sử dụng</button></section>}
    {tab === 'activity' && <section className="panel profile-wide"><h2>Tác vụ tạo nội dung</h2><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Provider</th><th>Trạng thái</th><th>Định mức</th><th>Đã trừ</th><th>Provider usage</th></tr></thead><tbody>{profile.usage.map(job => <tr key={job.id}><td>{new Date(job.createdAt).toLocaleString('vi-VN')}</td><td>{job.provider} · {job.model}</td><td>{job.status}</td><td>{count(job.meteredTokens)}</td><td>{count(job.billedTokens)}</td><td>{job.providerUsage ? JSON.stringify(job.providerUsage).slice(0, 120) : 'Chưa có số liệu'}</td></tr>)}</tbody></table>{!profile.usage.length && <p className="muted">Chưa có tác vụ AI.</p>}</div></section>}
    {tab === 'activity' && <section className="panel profile-wide"><h2>Giao dịch token</h2><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Loại</th><th>Token</th><th>Chi tiết</th></tr></thead><tbody>{profile.entries.map(entry => <tr key={entry.id}><td>{new Date(entry.createdAt).toLocaleString('vi-VN')}</td><td>{entry.kind}</td><td>{count(entry.delta)}</td><td>{entry.note}</td></tr>)}</tbody></table>{!profile.entries.length && <p className="muted">Chưa có giao dịch token.</p>}</div></section>}
    {tab === 'payments' && <section className="panel profile-wide"><h2>Đơn PayOS</h2><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Mã đơn</th><th>Token</th><th>VND</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{profile.purchases.map(purchase => <tr key={purchase.id}><td>{new Date(purchase.createdAt).toLocaleString('vi-VN')}</td><td>{purchase.orderCode}</td><td>{count(purchase.tokens)}</td><td>{count(purchase.amountVnd)}</td><td><span className={`profile-status ${purchase.status === 'PAID' ? 'paid' : ''}`}>{purchase.status}</span></td><td>{['PENDING', 'LINK_ERROR'].includes(purchase.status) && <button type="button" className="outline" disabled={busy || !!syncingOrder} onClick={() => void syncOrder(purchase.orderCode)}>{syncingOrder === purchase.orderCode ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>}{purchase.status === 'PENDING' && purchase.checkoutUrl && <a href={purchase.checkoutUrl} target="_blank" rel="noreferrer">Thanh toán ↗</a>}</td></tr>)}</tbody></table>{!profile.purchases.length && <p className="muted">Chưa có đơn thanh toán.</p>}</div></section>}
    {tab === 'admin' && summary && <section className="panel profile-wide"><h2>Người dùng và số dư</h2><div className="profile-scroll"><table><thead><tr><th>Email</th><th>Role</th><th>Số dư</th><th>Đã trừ ví</th><th>Định mức nội dung</th></tr></thead><tbody>{summary.users.map(user => <tr key={user.id}><td>{user.email}</td><td>{user.role}</td><td>{user.role === 'ADMIN' ? 'Không giới hạn' : count(user.wallet.balance)}</td><td>{count(user.wallet.spent)}</td><td>{count(user.usage.meteredTokens || 0)}</td></tr>)}</tbody></table></div></section>}
    {tab === 'admin' && summary && <section className="panel profile-wide"><h2>Điều chỉnh token gần đây</h2><div className="profile-scroll"><table><thead><tr><th>Thời gian</th><th>Người dùng</th><th>Loại</th><th>Token</th><th>Ghi chú</th></tr></thead><tbody>{summary.adjustments.map(entry => <tr key={entry.id}><td>{new Date(entry.createdAt).toLocaleString('vi-VN')}</td><td>{entry.email}</td><td>{entry.kind === 'ADMIN_REVOKE' ? 'Thu hồi' : 'Cấp'}</td><td>{entry.tokens.startsWith('-') ? '' : '+'}{count(entry.tokens)}</td><td>{entry.note}</td></tr>)}</tbody></table></div></section>}
    {tab === 'admin' && summary && <section className="panel profile-wide"><h2>Thanh toán gần đây</h2><div className="profile-scroll"><table><thead><tr><th>Email</th><th>Token</th><th>VND</th><th>Trạng thái</th></tr></thead><tbody>{summary.purchases.map(purchase => <tr key={purchase.id}><td>{purchase.email}</td><td>{count(purchase.tokens)}</td><td>{count(purchase.amountVnd)}</td><td>{purchase.status}</td></tr>)}</tbody></table></div></section>}
    </div>
  </div>;
}
