'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScriptStudio } from '../components/ScriptStudio';
import { BridgePanel } from '../components/BridgePanel';
import { ProjectOverview } from '../components/ProjectOverview';
import { ProjectBriefForm, emptyBrief, type ProjectBrief } from '../components/ProjectBriefForm';
import { AiStudioPanel } from '../components/AiStudioPanel';
import { AssetLibrary, currentVersions, type Asset } from '../components/AssetLibrary';
import { ReviewInboxPanel, type Batch } from '../components/ReviewInboxPanel';
import { ProjectDeleteDialog } from '../components/ProjectDeleteDialog';
import { JobMonitorPanel } from '../components/JobMonitorPanel';
import { AdminUsersPanel } from '../components/AdminUsersPanel';
import { AdminResourcesPanel } from '../components/AdminResourcesPanel';
import { ProviderKeysPanel } from '../components/ProviderKeysPanel';
import { ProfilePanel } from '../components/ProfilePanel';
import { TurnstileWidget } from '../components/TurnstileWidget';

type Project = ProjectBrief & { id: string; workspaceId: string; deletingAt?: string | null; episodes?: { id: string; number: number; title: string }[] };
type Membership = { workspaceId: string; role: 'OWNER' | 'EDITOR' | 'REVIEWER' | 'VIEWER'; workspace: { id: string; name: string } };
type User = { id: string; email: string; role: 'ADMIN' | 'USER'; memberships: Membership[] };
type MainTab = 'overview' | 'imports' | 'assets' | 'script' | 'ai' | 'jobs';

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { ...init, headers: { ...(init?.body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...init?.headers } });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.message || data.error || `HTTP ${response.status}`); }
  return response.json() as Promise<T>;
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectListLoaded, setProjectListLoaded] = useState(false);
  const initialLinkHandled = useRef(false);
  const [selected, setSelected] = useState<Project | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [imageSeed, setImageSeed] = useState<{ projectId: string; logicalId: string; name: string; type: string; prompt: string; sourceVersionId: string } | null>(null);
  const [tab, setTab] = useState<MainTab>('overview');
  const [utility, setUtility] = useState<'keys' | 'resources' | 'profile' | null>(null);
  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [paymentOpenSignal, setPaymentOpenSignal] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  useEffect(() => { void fetch('/api/public-config').then(response => response.json()).then(data => setTurnstileSiteKey(String(data.turnstileSiteKey || ''))).catch(() => undefined); }, []);
  useEffect(() => { if (new URLSearchParams(window.location.search).has('payment')) setUtility('profile'); }, []);
  const reload = useCallback(async () => {
    try {
      const me = await api<User>('auth/me');
      setUser(me);
      setProjects(await api<Project[]>('projects'));
      setProjectListLoaded(true);
    } catch { setUser(null); setProjectListLoaded(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!user) { setWalletBalance(null); return; }
    if (user.role === 'ADMIN') { setWalletBalance(null); return; }
    let active = true;
    let version = 0;
    const refreshWallet = async () => {
      const requestVersion = ++version;
      try { const data = await api<{ balance: string | null }>('me/token-balance'); if (active && requestVersion === version) setWalletBalance(data.balance); }
      catch { /* The next focus or profile refresh can retry. */ }
    };
    const onWalletUpdated = (event: Event) => { version += 1; setWalletBalance((event as CustomEvent<string | null>).detail); };
    const onVisible = () => { if (!document.hidden) void refreshWallet(); };
    window.addEventListener('film-wallet-updated', onWalletUpdated);
    window.addEventListener('focus', refreshWallet);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(onVisible, 30000);
    void refreshWallet();
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('film-wallet-updated', onWalletUpdated); window.removeEventListener('focus', refreshWallet); document.removeEventListener('visibilitychange', onVisible); };
  }, [user?.id, user?.role]);
  useEffect(() => {
    if (!projectListLoaded || initialLinkHandled.current) return;
    const id = new URLSearchParams(window.location.search).get('project');
    if (id) {
      const project = projects.find(item => item.id === id);
      if (project) {
        const requestedTab = new URLSearchParams(window.location.search).get('tab');
        const tabs: MainTab[] = ['overview', 'imports', 'assets', 'script', 'ai', 'jobs'];
        setSelected(project); setTab(tabs.find(tab => tab === requestedTab) || 'overview'); setUtility(null);
      } else setError('Dự án không tồn tại hoặc bạn không có quyền truy cập.');
    }
    initialLinkHandled.current = true;
  }, [projects, projectListLoaded]);
  const loadProject = useCallback(async (id: string) => {
    const [project, imports, library] = await Promise.all([
      api<Project>(`projects/${id}`),
      api<Batch[]>(`projects/${id}/imports`),
      api<Asset[]>(`projects/${id}/assets`)
    ]);
    setSelected(project); setBatches(imports); setAssets(library);
  }, []);
  useEffect(() => { if (selected?.id && !selected.deletingAt) void loadProject(selected.id).catch(cause => setError(String(cause))); }, [selected?.id, selected?.deletingAt, loadProject]);
  const activeDriveBatchIds = batches.filter(batch => batch.sourceType === 'drive' && ['QUEUED', 'PROCESSING'].includes(batch.status)).map(batch => batch.id).join(',');
  useEffect(() => {
    if (!selected?.id || !activeDriveBatchIds) return;
    const projectId = selected.id;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        if (!document.hidden) {
          const statuses = await api<{ id: string; status: string }[]>(`projects/${projectId}/import-status`);
          if (cancelled) return;
          const stillActive = statuses.some(batch => activeDriveBatchIds.split(',').includes(batch.id) && ['QUEUED', 'PROCESSING'].includes(batch.status));
          if (!stillActive) {
            const [project, imports, library] = await Promise.all([api<Project>(`projects/${projectId}`), api<Batch[]>(`projects/${projectId}/imports`), api<Asset[]>(`projects/${projectId}/assets`)]);
            if (!cancelled) { setSelected(project); setBatches(imports); setAssets(library); }
            return;
          }
        }
      } catch { /* A later poll can recover from a transient network error. */ }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 5000);
    };
    timer = window.setTimeout(() => void poll(), 5000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [selected?.id, activeDriveBatchIds]);
  const run = async (action: () => Promise<void>) => { setBusy(true); setError(''); try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const authenticate = () => run(async () => {
    if (turnstileSiteKey && !turnstileToken) throw new Error('Hãy hoàn tất xác minh Cloudflare');
    const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, turnstileToken }) });
    setTurnstileToken(''); setTurnstileReset(value => value + 1);
    if (!response.ok) { const data = await response.json(); throw new Error(data.message || data.error || 'Đăng nhập thất bại'); }
    await reload();
  });
  const createProject = async (brief: ProjectBrief) => {
    if (!user?.memberships[0]) throw new Error('Chưa có workspace');
    const project = await api<Project>('projects', { method: 'POST', body: JSON.stringify({ workspaceId: user.memberships[0].workspaceId, ...brief }) });
    await reload(); await loadProject(project.id); setTab('overview');
  };
  const updateProject = async (brief: ProjectBrief) => {
    if (!selected) return;
    await api(`projects/${selected.id}`, { method: 'PATCH', body: JSON.stringify(brief) });
    await loadProject(selected.id);
  };
  const deleteProject = async (confirmation: string) => {
    if (!deleteTarget) return;
    await api(`projects/${deleteTarget.id}`, { method: 'DELETE', body: JSON.stringify({ confirmation }) });
    setDeleteTarget(null);
    if (selected?.id === deleteTarget.id) setSelected(null);
    setBatches([]); setAssets([]); setTab('overview');
    await reload();
  };
  const logout = () => run(async () => { await fetch('/api/auth/logout', { method: 'POST' }); setUser(null); setSelected(null); setProjects([]); setUtility(null); });
  const role = user?.memberships.find(member => member.workspaceId === selected?.workspaceId)?.role;
  const canReview = role === 'OWNER' || role === 'EDITOR' || role === 'REVIEWER';
  const canEdit = role === 'OWNER' || role === 'EDITOR';
  const pendingCount = batches.flatMap(batch => batch.items).filter(item => item.reviewStatus === 'PENDING').length;
  const approvedImageCount = assets.reduce((sum, asset) => sum + currentVersions(asset).length, 0);

  if (!user) return <main className="auth-shell"><section className="auth-card">
    <div className="brand-mark">F</div><p className="eyebrow">AI FILM STUDIO</p><h1>Every film begins somewhere.</h1>
    <p className="muted">A home for your ideas, references and production decisions.</p>
    <form onSubmit={event => { event.preventDefault(); void authenticate(); }}><label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required /></label><label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} required /></label><TurnstileWidget siteKey={turnstileSiteKey} onToken={setTurnstileToken} resetSignal={turnstileReset} /><button className="primary wide" disabled={busy || !!turnstileSiteKey && !turnstileToken}>{busy ? 'Working…' : 'Sign in'}</button></form>
    {error && <p className="error" role="alert">{error}</p>}
  </section></main>;

  return <div className="app-shell">
    <aside className="sidebar"><div className="logo"><span className="brand-mark">F</span><span>Film Studio<small>PRODUCTION WORKSPACE</small></span></div>
      <div className="nav-label">WORKSPACE</div><button className={`nav ${!selected && !utility ? 'active' : ''}`} onClick={() => { setSelected(null); setUtility(null); }}>▦ &nbsp; Dashboard</button>
      <div className="nav-label">PROJECTS</div>{projects.map(project => <button key={project.id} className={`nav ${selected?.id === project.id && !utility ? 'active' : ''}`} onClick={() => { if (project.deletingAt) { setDeleteTarget(project); return; } setSelected(project); setTab('overview'); setUtility(null); }}><span className="project-dot" /> {project.name}{project.deletingAt ? ' · đang xóa' : ''}</button>)}
      <div className="nav-label">CÀI ĐẶT</div><button className={`nav ${utility === 'profile' ? 'active' : ''}`} onClick={() => setUtility('profile')}>◉ &nbsp; Hồ sơ & token</button><button className={`nav ${utility === 'keys' ? 'active' : ''}`} onClick={() => setUtility('keys')}>⌁ &nbsp; API keys của tôi</button>{user.role === 'ADMIN' && <button className={`nav ${utility === 'resources' ? 'active' : ''}`} onClick={() => setUtility('resources')}>▤ &nbsp; Tài nguyên hệ thống</button>}
      <div className="sidebar-bottom"><span>{user.email}</span><button onClick={() => void logout()}>Sign out</button></div>
    </aside>
    <main className="main"><header className="topbar"><div className="crumb">Workspace <span>/</span> {utility === 'profile' ? 'Hồ sơ & token' : utility === 'keys' ? 'API keys' : utility === 'resources' ? 'Tài nguyên' : selected?.name || 'Dashboard'}</div><div className="top-actions"><span className="header-wallet" aria-live="polite">Token: <strong>{user.role === 'ADMIN' ? 'Không giới hạn' : walletBalance === null ? '…' : BigInt(walletBalance).toLocaleString('vi-VN')}</strong></span>{user.role === 'USER' && <button type="button" className="header-buy" onClick={() => { setUtility('profile'); setPaymentOpenSignal(value => value + 1); }}>Mua thêm token</button>}</div></header>
      <div className="content">
        {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>Đóng</button></div>}
        {utility === 'profile' ? <ProfilePanel paymentOpenSignal={paymentOpenSignal} /> : utility === 'keys' ? <ProviderKeysPanel /> : utility === 'resources' && user.role === 'ADMIN' ? <AdminResourcesPanel /> : !selected ? <>
          <div className="hero"><p className="eyebrow">YOUR STUDIO</p><h1>Bring your story to life.</h1><p>Keep scripts, visual assets and approvals in one place.</p></div>
          <div className="section-head"><div><p className="eyebrow">OVERVIEW</p><h2>Projects</h2></div><span>{projects.length} dự án</span></div>
          <div className="project-grid">{projects.map(project => <div className="project-card" key={project.id}><button className="project-card-open" disabled={!!project.deletingAt} onClick={() => { setSelected(project); setTab('overview'); }}><div className="project-art">✦</div><strong>{project.name}</strong><span>{project.language.toUpperCase()} · {project.aspectRatio}</span><span className="card-link">{project.deletingAt ? 'Đang dọn dữ liệu' : 'Mở dự án →'}</span></button>{project.deletingAt && user.memberships.find(member => member.workspaceId === project.workspaceId)?.role === 'OWNER' && <button className="outline" onClick={() => setDeleteTarget(project)}>Hoàn tất xóa</button>}</div>)}<div className="new-card project-create"><span className="plus">＋</span><strong>Tạo phim mới</strong><ProjectBriefForm initial={emptyBrief} submitLabel="Tạo phim" onSubmit={createProject} /></div></div>
          {user.role === 'ADMIN' && <AdminUsersPanel currentUserId={user.id} workspaces={user.memberships} onOpenProject={projectId => void run(async () => { await loadProject(projectId); setTab('overview'); setUtility(null); })} />}
        </> : <>
          <div className="project-heading"><div><p className="eyebrow">FILM PROJECT</p><h1>{selected.name}</h1><p className="muted">{selected.genre || 'Chưa chọn thể loại'} · {selected.targetDurationMin} phút · {selected.language.toUpperCase()} · {selected.aspectRatio} · {selected.episodes?.length || 0} tập</p></div><div className="heading-actions"><button className="outline" onClick={() => void loadProject(selected.id)}>Tải lại</button>{role === 'OWNER' && <button className="danger-outline" onClick={() => setDeleteTarget(selected)}>Xóa dự án</button>}</div></div>
          <div className="tabs" role="group" aria-label="Chức năng dự án">
            {([['overview', 'Tổng quan'], ['imports', `Review Inbox (${pendingCount})`], ['assets', `Asset Library (${approvedImageCount} ảnh)`], ['script', 'Script Studio'], ['ai', 'AI Studio'], ['jobs', 'Tác vụ']] as [MainTab, string][]).map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}<a href={`/projects/${selected.id}/timeline`}>Timeline ↗</a>
          </div>
          {tab === 'overview' && <>
            <ProjectOverview key={selected.id} projectId={selected.id} />
            <p className="muted">{batches.length} lượt nhập · {pendingCount} mục chờ duyệt</p>
            <div className="panel"><p className="eyebrow">NEXT STEP</p><h2>Tiếp tục sản xuất</h2><p>Nhập ảnh, duyệt bản nháp và kiểm tra các cảnh còn thiếu asset.</p><div className="inline-form"><button className="primary" onClick={() => setTab('imports')}>Mở Review Inbox →</button><button className="outline" onClick={() => setTab('script')}>Mở Script Studio →</button></div></div>
            <div className="panel"><h2>Brief phim</h2><p>{selected.synopsis || 'Thêm nội dung chính để AI có ngữ cảnh viết phim.'}</p><div className="brief-summary"><span>Thể loại: {selected.genre || 'Chưa đặt'}</span><span>Độ dài: {selected.targetDurationMin} phút</span><span>Khán giả: {selected.audience || 'Chưa đặt'}</span><span>Phong cách: {selected.visualStyle || 'Chưa đặt'}</span></div>{canEdit && <details><summary>Chỉnh cấu hình phim</summary><ProjectBriefForm key={selected.id} initial={selected} submitLabel="Lưu cấu hình" onSubmit={updateProject} /></details>}</div>
            {role === 'OWNER' && <BridgePanel workspaceId={selected.workspaceId} projectId={selected.id} />}
          </>}
          {tab === 'imports' && <ReviewInboxPanel key={selected.id} projectId={selected.id} batches={batches} canReview={canReview} canEdit={canEdit} onChanged={() => loadProject(selected.id)} />}
          {tab === 'assets' && <AssetLibrary projectId={selected.id} projectName={selected.name} canPrune={role === 'OWNER'} assets={assets} onAdd={() => setTab('imports')} onOpenAi={() => setTab('ai')} onChanged={() => loadProject(selected.id)} onRegenerate={canEdit ? (asset, version) => { setImageSeed({ projectId: selected.id, logicalId: asset.logicalId, name: asset.name, type: asset.type, prompt: String(version.metadata?.prompt || version.markdown || asset.name).slice(0, 2000), sourceVersionId: version.id }); setTab('ai'); } : undefined} />}
          {tab === 'script' && <ScriptStudio projectId={selected.id} assets={assets} canReview={canReview} canEdit={canEdit} canReset={role === 'OWNER'} onChanged={() => loadProject(selected.id)} brief={selected} />}
          {tab === 'ai' && <AiStudioPanel projectId={selected.id} brief={selected} assets={assets} canEdit={canEdit} canReview={canReview} imageSeed={imageSeed?.projectId === selected.id ? imageSeed : null} onPlanApplied={async () => { await loadProject(selected.id); setTab('script'); }} onImageReadyForReview={async () => { await loadProject(selected.id); }} />}
          {tab === 'jobs' && <JobMonitorPanel key={selected.id} projectId={selected.id} />}
        </>}
      </div>
    </main>
    {deleteTarget && <ProjectDeleteDialog name={deleteTarget.name} deleting={!!deleteTarget.deletingAt} onCancel={() => setDeleteTarget(null)} onDelete={deleteProject} />}
  </div>;
}
