'use client';
import { useCallback, useEffect, useState } from 'react';

type AdminUser = { id: string; email: string; role: 'ADMIN' | 'USER'; createdAt: string; memberships: { workspaceId: string; role: string; workspace: { name: string } }[] };
type Workspace = { workspaceId: string; role: string; workspace: { name: string } };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
  return data as T;
}

export function AdminUsersPanel({ currentUserId, workspaces }: { currentUserId: string; workspaces: Workspace[] }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [role, setRole] = useState<'ADMIN' | 'USER'>('USER');
  const [workspaceId, setWorkspaceId] = useState(''), [workspaceName, setWorkspaceName] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const ownedWorkspaces = workspaces.filter(item => item.role === 'OWNER');
  const load = useCallback(async () => { try { setUsers(await request<AdminUser[]>('admin/users')); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } }, []);
  useEffect(() => { void load(); }, [load]);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const user = await request<AdminUser>('admin/users', { method: 'POST', body: JSON.stringify({ email, password, role, ...(workspaceId ? { workspaceId } : { workspaceName }) }) });
      setEmail(''); setPassword(''); setUsers(current => [user, ...current]); setNotice(`Đã tạo tài khoản ${user.email}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function changeRole(user: AdminUser, nextRole: 'ADMIN' | 'USER') {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(`admin/users/${user.id}/role`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) });
      setUsers(current => current.map(item => item.id === user.id ? { ...item, role: nextRole } : item));
      setNotice(`Đã đổi quyền ${user.email} thành ${nextRole}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel admin-users">
    <p className="eyebrow">ADMIN</p><h2>Quản lý tài khoản</h2><p>Chỉ admin tạo tài khoản. Role ADMIN/USER quản lý quyền hệ thống; quyền dự án vẫn theo workspace.</p>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <form className="admin-user-form" onSubmit={event => void create(event)}>
      <label>Email<input type="email" autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} required /></label>
      <label>Mật khẩu ban đầu<input type="password" minLength={10} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
      <label>Role<select value={role} onChange={event => setRole(event.target.value as 'ADMIN' | 'USER')}><option value="USER">USER</option><option value="ADMIN">ADMIN</option></select></label>
      <label>Workspace<select value={workspaceId} onChange={event => setWorkspaceId(event.target.value)}><option value="">Tạo workspace riêng</option>{ownedWorkspaces.map(item => <option key={item.workspaceId} value={item.workspaceId}>{item.workspace.name} · quyền EDITOR</option>)}</select></label>
      {!workspaceId && <label>Tên workspace mới<input value={workspaceName} maxLength={120} onChange={event => setWorkspaceName(event.target.value)} required /></label>}
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Tạo tài khoản'}</button>
    </form>
    <div className="admin-user-list" aria-label="Danh sách tài khoản">{users.map(item => <div className="admin-user-row" key={item.id}>
      <div><strong>{item.email}</strong><small>{item.memberships.map(member => `${member.workspace.name} · ${member.role}`).join(', ') || 'Chưa có workspace'}</small></div>
      <label>Role<select aria-label={`Role của ${item.email}`} value={item.role} disabled={busy || item.id === currentUserId || item.email.toLowerCase() === 'truonglongkt2021@gmail.com'} onChange={event => void changeRole(item, event.target.value as 'ADMIN' | 'USER')}><option value="USER">USER</option><option value="ADMIN">ADMIN</option></select></label>
    </div>)}</div>
  </section>;
}
