'use client';
import { useCallback, useEffect, useState } from 'react';

type User = { id: string; email: string; role: string; quota: { maxProjects: number | null; maxProjectBytes: number | null; maxTokenCalls: number | null; maxVideoSeconds: number | null; usedTokenCalls: number; usedVideoSeconds: number } | null };
type Project = { id: string; name: string; workspaceName: string; createdByUserId: string | null; storageBytes: number; statsUpdatedAt: string | null; stats: { episodes?: number; shots?: number; assets?: number; images?: number; videos?: number; approvedVideos?: number; renders?: number; storage?: { firebase?: { bytes?: number } | null } } | null };
type Summary = { users: User[]; projects: Project[]; totals: { users: number; projects: number; storageBytes: number; assets: number; videos: number }; lastScan: { orphanObjects: number; orphanBytes: number; scannedObjects: number; s3Objects?: number; firebaseObjects?: number; scanErrors?: { projectId: string; message: string }[]; examples: { key: string; bytes: number }[]; updatedAt: string } | null };
const bytes = (value: number) => value >= 1073741824 ? `${(value / 1073741824).toFixed(2)} GB` : `${(value / 1048576).toFixed(1)} MB`;
const numberOrNull = (value: string) => value.trim() === '' ? null : Number(value);

export function AdminResourcesPanel() {
  const [data, setData] = useState<Summary | null>(null);
  const [selectedUser, setSelectedUser] = useState('');
  const [limits, setLimits] = useState({ maxProjects: '', maxProjectBytes: '', maxTokenCalls: '', maxVideoSeconds: '' });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const load = useCallback(async () => { const response = await fetch('/api/studio/admin/resources'); const value = await response.json(); if (!response.ok) throw new Error(value.message || `HTTP ${response.status}`); setData(value); }, []);
  useEffect(() => { void load().catch(cause => setError(String(cause))); }, [load]);
  function selectUser(user: User) { setSelectedUser(user.id); setLimits({ maxProjects: user.quota?.maxProjects?.toString() || '', maxProjectBytes: user.quota?.maxProjectBytes ? String(Math.round(user.quota.maxProjectBytes / 1048576)) : '', maxTokenCalls: user.quota?.maxTokenCalls?.toString() || '', maxVideoSeconds: user.quota?.maxVideoSeconds?.toString() || '' }); }
  async function saveLimits() {
    setBusy(true); setError(''); setNotice('');
    try {
      const body = { maxProjects: numberOrNull(limits.maxProjects), maxProjectBytes: limits.maxProjectBytes.trim() === '' ? null : Math.round(Number(limits.maxProjectBytes) * 1048576), maxTokenCalls: numberOrNull(limits.maxTokenCalls), maxVideoSeconds: numberOrNull(limits.maxVideoSeconds) };
      const response = await fetch(`/api/studio/admin/users/${selectedUser}/quota`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`);
      await load(); setNotice('Đã lưu giới hạn. Để trống nghĩa là không giới hạn.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function reconcile() {
    setBusy(true); setError(''); setNotice('');
    try { const response = await fetch('/api/studio/admin/resources/reconcile', { method: 'POST' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || `HTTP ${response.status}`); await load(); setNotice(`Đã quét ${result.scannedObjects} tệp; phát hiện ${result.orphanObjects} tệp chưa được map.`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="admin-resources"><div className="section-head"><div><p className="eyebrow">ADMIN</p><h2>Tài nguyên hệ thống</h2></div><button type="button" className="outline" disabled={busy} onClick={() => void reconcile()}>{busy ? 'Đang xử lý…' : 'Quét và đối soát kho tệp'}</button></div>
    {data && <><div className="resource-totals"><div><strong>{data.totals.users}</strong><span>User</span></div><div><strong>{data.totals.projects}</strong><span>Dự án</span></div><div><strong>{bytes(data.totals.storageBytes)}</strong><span>Dung lượng snapshot</span></div><div><strong>{data.totals.assets}</strong><span>Bộ asset</span></div><div><strong>{data.totals.videos}</strong><span>Take video</span></div></div>
      <div className="panel"><h3>Người dùng và giới hạn</h3><div className="resource-user-grid">{data.users.map(user => <button type="button" className={`resource-user ${selectedUser === user.id ? 'active' : ''}`} key={user.id} onClick={() => selectUser(user)}><strong>{user.email}</strong><small>{user.role} · {data.projects.filter(project => project.createdByUserId === user.id).length} dự án · {bytes(data.projects.filter(project => project.createdByUserId === user.id).reduce((sum, project) => sum + project.storageBytes, 0))} · {user.quota?.usedTokenCalls || 0} lượt model · {user.quota?.usedVideoSeconds || 0}s video</small></button>)}</div>{selectedUser && <div className="resource-quota-form"><h4>Giới hạn {data.users.find(user => user.id === selectedUser)?.email}</h4><label>Số dự án<input type="number" min={0} value={limits.maxProjects} onChange={event => setLimits({ ...limits, maxProjects: event.target.value })} /></label><label>Dung lượng mỗi dự án (MB)<input type="number" min={0} value={limits.maxProjectBytes} onChange={event => setLimits({ ...limits, maxProjectBytes: event.target.value })} /></label><label>Số lượt gọi model<input type="number" min={0} value={limits.maxTokenCalls} onChange={event => setLimits({ ...limits, maxTokenCalls: event.target.value })} /></label><label>Giây tạo video<input type="number" min={0} value={limits.maxVideoSeconds} onChange={event => setLimits({ ...limits, maxVideoSeconds: event.target.value })} /></label><button type="button" className="primary" disabled={busy} onClick={() => void saveLimits()}>Lưu giới hạn</button></div>}</div>
      <div className="panel"><h3>Dự án</h3><div className="resource-projects">{data.projects.map(project => <article key={project.id}><strong>{project.name}</strong><small>{project.workspaceName} · {project.id}</small><div>{bytes(project.storageBytes)} · {project.stats?.episodes ?? '—'} tập · {project.stats?.shots ?? '—'} shot · {project.stats?.images ?? '—'} ảnh · {project.stats?.videos ?? '—'} take · {project.stats?.renders ?? '—'} render</div><small>{project.statsUpdatedAt ? `Snapshot ${new Date(project.statsUpdatedAt).toLocaleString('vi-VN')}` : 'Chưa có snapshot'}</small></article>)}</div></div>
      <div className="panel"><h3>Tệp chưa map</h3>{data.lastScan ? <><p>Quét {data.lastScan.scannedObjects} tệp lúc {new Date(data.lastScan.updatedAt).toLocaleString('vi-VN')} ({data.lastScan.s3Objects ?? 0} MinIO, {data.lastScan.firebaseObjects ?? 0} Firebase); {data.lastScan.orphanObjects} tệp ({bytes(data.lastScan.orphanBytes)}) chưa có bản ghi liên kết.</p>{!!data.lastScan.scanErrors?.length && <p className="error">Không đọc được Firebase ở {data.lastScan.scanErrors.length} dự án. Kiểm tra credential và xem chi tiết trong kết quả quét.</p>}<details><summary>Xem tối đa 200 tệp đầu tiên và lỗi quét</summary><ul>{data.lastScan.examples.map(item => <li key={item.key}><code>{item.key}</code> · {bytes(item.bytes)}</li>)}{data.lastScan.scanErrors?.map(item => <li key={item.projectId}><code>{item.projectId}</code> · {item.message}</li>)}</ul></details></> : <p className="muted">Chưa đối soát. Bấm “Quét và đối soát kho tệp” khi cần.</p>}</div>
    </>}
    {notice && <p role="status">{notice}</p>}{error && <p className="error" role="alert">{error}</p>}
  </section>;
}
