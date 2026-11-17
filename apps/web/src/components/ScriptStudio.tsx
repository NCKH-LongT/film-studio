'use client';
import { useCallback, useEffect, useState } from 'react';
import { GenerationPanel } from './GenerationPanel';
import { ShotPanel } from './ShotPanel';
import { ProductionVideoPromptPanel } from './ProductionVideoPromptPanel';
import { ScriptTransferPanel } from './ScriptTransferPanel';
import { EpisodeShotTools } from './EpisodeShotTools';
import { ShotImportPanel } from './ShotImportPanel';

type Asset = { id: string; logicalId: string; name: string; type: string; versions: { id: string; versionNo: number; storageKey?: string | null; metadata?: Record<string, unknown> | null }[] };
type AssetLink = { id: string; role: string; asset: Pick<Asset, 'id' | 'logicalId' | 'name' | 'type'>; assetVersion: { id: string; versionNo: number; metadata?: Record<string, unknown> | null } };
type Scene = { id: string; stableId: string; title: string; order: number; revision: number; content: { action?: string; dialogue?: string; sourceFormat?: string; sourceSceneNumber?: string; heading?: string; characters?: string[] }; shots: { id: string; stableId: string; order: number; content: Record<string, unknown>; status: string; links: AssetLink[] }[]; links: AssetLink[] };
type Episode = { id: string; number: number; title: string; scenes: Scene[]; versions: { id: string; versionNo: number; status: string }[] };
type ResetPreview = { revision: string; episodes: { id: string; number: number; title: string }[]; counts: { episodes: number; scenes: number; shots: number; takes: number; generationJobs: number; timelines: number; renders: number }; activeJobs: number; assetsPreserved: boolean };
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!response.ok) throw Error(data.message || `HTTP ${response.status}`);
  return data;
}

export function ScriptStudio({ projectId, assets, canReview, canEdit, canReset, onChanged, brief }: { projectId: string; assets: Asset[]; canReview: boolean; canEdit: boolean; canReset: boolean; onChanged?: () => Promise<void>; brief: { name: string; synopsis: string; genre: string; visualStyle: string; bible?: unknown } }) {
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodeId, setEpisodeId] = useState('');
  const [sceneId, setSceneId] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [sceneTitle, setSceneTitle] = useState('');
  const [action, setAction] = useState('');
  const [dialogue, setDialogue] = useState('');
  const [assetVersionId, setAssetVersionId] = useState('');
  const [mentionQuery, setMentionQuery] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [view, setView] = useState<'editor' | 'shots' | 'video' | 'generation'>('editor');
  const [selectedEpisodeIds, setSelectedEpisodeIds] = useState<string[]>([]);
  const [resetPreview, setResetPreview] = useState<ResetPreview | null>(null);
  const [resetSelection, setResetSelection] = useState<string[] | null>(null);
  const [resetName, setResetName] = useState('');
  const load = useCallback(async () => setEpisodes(await call<Episode[]>(`projects/${projectId}/episodes`)), [projectId]);
  useEffect(() => { void load().catch(e => setError(String(e))); }, [load]);
  const episode = episodes.find(e => e.id === episodeId) || episodes[0];
  const scene = episode?.scenes.find(s => s.id === sceneId) || episode?.scenes[0];
  useEffect(() => {
    setAction(scene?.content?.action || '');
    setDialogue(scene?.content?.dialogue || '');
    setDirty(false);
    setSaved('');
  }, [scene?.id, scene?.revision]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(''); setSaved('');
    try { await fn(); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const saveScene = async () => {
    if (!scene || !dirty || !canEdit) return true;
    if (busy) return false;
    setBusy(true); setError(''); setSaved('Saving…');
    try {
      await call(`scenes/${scene.id}`, 'PUT', { expectedRevision: scene.revision, content: { ...scene.content, action, dialogue } });
      setDirty(false);
      await load();
      setSaved('Saved');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaved('Save failed');
      return false;
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!dirty || busy || !scene || !canEdit) return;
    const timer = setTimeout(() => { void saveScene(); }, 1500);
    return () => clearTimeout(timer);
  }, [dirty, busy, scene?.id, scene?.revision, action, dialogue]);
  const editAction = (value: string) => { setAction(value); setDirty(true); setSaved('Unsaved'); };
  const editDialogue = (value: string) => { setDialogue(value); setDirty(true); setSaved('Unsaved'); };
  const chooseEpisode = async (id: string) => { if (await saveScene()) { setEpisodeId(id); setSceneId(''); } };
  const chooseScene = async (id: string) => { if (await saveScene()) setSceneId(id); };
  const createEpisode = () => run(async () => {
    const number = Math.max(0, ...episodes.map(item => item.number)) + 1;
    const created = await call<Episode>(`projects/${projectId}/episodes`, 'POST', { number, title: episodeTitle || `Episode ${number}` });
    setEpisodeId(created.id); setEpisodeTitle('');
  });
  const createScene = () => run(async () => {
    if (!episode) return;
    const number = Math.max(0, ...episode.scenes.map(item => item.order)) + 1;
    const created = await call<Scene>(`episodes/${episode.id}/scenes`, 'POST', { stableId: `EP${String(episode.number).padStart(2, '0')}-SC${String(number).padStart(2, '0')}`, order: number, title: sceneTitle || `Scene ${number}`, content: { action: '', dialogue: '' } });
    setSceneId(created.id); setSceneTitle('');
  });
  const addShot = () => run(async () => {
    if (!scene) return;
    const number = Math.max(0, ...scene.shots.map(item => item.order)) + 1;
    await call(`scenes/${scene.id}/shots`, 'POST', { stableId: `${scene.stableId}-SH${String(number).padStart(2, '0')}`, order: number, content: { description: action.slice(0, 200), durationSec: 5 } });
  });
  const linkAsset = () => run(async () => {
    if (!scene || !assetVersionId) return;
    if (!scene.links.some(link => link.assetVersion.id === assetVersionId)) await call(`scenes/${scene.id}/assets`, 'POST', { assetVersionId, role: 'reference' });
  });
  const mentionAsset = async (asset: Asset) => {
    if (!scene || !asset.versions[0] || busy) return;
    setBusy(true); setError('');
    try {
      const version = asset.versions[0];
      if (!scene.links.some(link => link.assetVersion.id === version.id)) await call(`scenes/${scene.id}/assets`, 'POST', { assetVersionId: version.id, role: 'mention' });
      editAction(`${action}${action && !action.endsWith(' ') ? ' ' : ''}@${asset.logicalId}`);
      setMentionQuery('');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const approve = () => run(async () => { if (episode) await call(`episodes/${episode.id}/approve`, 'POST'); });
  const approveSelected = () => run(async () => {
    const result = await call<{ succeeded: string[]; failed: { id: string; message: string }[] }>(`projects/${projectId}/episodes/approve`, 'POST', { episodeIds: selectedEpisodeIds });
    setSelectedEpisodeIds([]);
    setSaved(`Đã duyệt ${result.succeeded.length} tập${result.failed.length ? `; ${result.failed.length} tập lỗi: ${result.failed.map(item => item.message).join('; ')}` : '.'}`);
  });
  async function inspectReset(selectedIds?: string[]) {
    if (dirty || busy) return;
    setBusy(true); setError(''); setResetPreview(null); setResetName('');
    try {
      const ids = selectedIds?.length ? selectedIds : undefined;
      const preview = await call<ResetPreview>(`projects/${projectId}/episodes/reset-preview`, 'POST', ids ? { episodeIds: ids } : {});
      setResetSelection(ids || null); setResetPreview(preview);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function confirmReset() {
    if (!resetPreview || resetName !== brief.name || resetPreview.activeJobs || busy) return;
    setBusy(true); setError('');
    try {
      const result = await call<{ deletedEpisodes: number; mediaCleanupFailed: number }>(`projects/${projectId}/episodes/reset`, 'POST', { ...(resetSelection ? { episodeIds: resetSelection } : {}), projectName: resetName, revision: resetPreview.revision });
      setEpisodeId(''); setSceneId(''); setSelectedEpisodeIds([]); setResetPreview(null); setResetSelection(null); setResetName('');
      await load(); await onChanged?.();
      setSaved(`Đã xóa ${result.deletedEpisodes} tập; asset vẫn được giữ.${result.mediaCleanupFailed ? ` ${result.mediaCleanupFailed} tệp media cần dọn lại.` : ''}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setResetPreview(null); }
    finally { setBusy(false); }
  }
  const deleteScene = () => {
    if (!scene || !window.confirm(`Xóa cảnh "${scene.title}" và các shot nháp bên trong?`)) return;
    void run(async () => { await call(`scenes/${scene.id}`, 'DELETE'); setSceneId(''); setSaved('Đã xóa cảnh.'); });
  };
  const deleteShot = (shotId: string) => {
    if (!window.confirm('Xóa shot nháp này?')) return;
    void run(async () => { await call(`shots/${shotId}`, 'DELETE'); setSaved('Đã xóa shot.'); });
  };
  const deleteAllShots = () => {
    if (!scene?.shots.length || !window.confirm(`Xóa toàn bộ ${scene.shots.length} shot nháp của cảnh ${scene.title}?`)) return;
    void run(async () => { const result = await call<{ deleted: number }>(`scenes/${scene.id}/shots`, 'DELETE'); setSaved(`Đã xóa ${result.deleted} shot.`); });
  };
  const copyWorkPrompt = async () => {
    if (!scene) return;
    await navigator.clipboard.writeText(`Use Film Studio app. Read projectId=${projectId}, sceneId=${scene.id}, expectedRevision=${scene.revision}. Continue this scene, preserve pinned asset versions, and submit a draft patch for review.`);
    setSaved('Work prompt copied');
  };
  const mentionMatches = mentionQuery.trim() ? assets.filter(asset => `${asset.name} ${asset.logicalId}`.toLowerCase().includes(mentionQuery.trim().toLowerCase())).slice(0, 8) : [];

  return <div className="script-layout">
    <aside className="script-tree">
      <h3>Episodes</h3>
      {episodes.map(item => <div key={item.id} className="episode-choice">
        {canReview && <input type="checkbox" checked={selectedEpisodeIds.includes(item.id)} onChange={() => setSelectedEpisodeIds(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} aria-label={`Chọn tập ${item.number} để duyệt`} />}
        <button className={`tree-episode ${episode?.id === item.id ? 'active' : ''}`} disabled={busy} onClick={() => void chooseEpisode(item.id)}>EP{String(item.number).padStart(2, '0')} · {item.title}</button>
        {episode?.id === item.id && item.scenes.map(candidate => <button key={candidate.id} className={`tree-scene ${scene?.id === candidate.id ? 'active' : ''}`} disabled={busy} onClick={() => void chooseScene(candidate.id)}>{candidate.title}<small>{candidate.shots.length} shots</small></button>)}
      </div>)}
      {canReview && <div className="tree-form"><button className="outline" disabled={busy || !selectedEpisodeIds.length} onClick={() => void approveSelected()}>Duyệt {selectedEpisodeIds.length} tập đã chọn</button><small>Duyệt toàn bộ cảnh và shot trong từng phiên bản tập.</small></div>}
      {canReset && !!episodes.length && <div className="tree-form"><button className="danger-outline" disabled={busy || dirty || !selectedEpisodeIds.length} onClick={() => void inspectReset(selectedEpisodeIds)}>Xóa {selectedEpisodeIds.length} tập đã chọn</button><button className="danger-outline" disabled={busy || dirty} onClick={() => void inspectReset()}>Xóa toàn bộ tập</button><small>Chỉ chủ workspace được xóa. Hệ thống sẽ xem trước video, job và timeline bị ảnh hưởng; asset đã duyệt được giữ.</small></div>}
      {canEdit && <div className="tree-form"><input placeholder="New episode title" value={episodeTitle} onChange={event => setEpisodeTitle(event.target.value)} /><button className="outline" disabled={busy} onClick={() => void createEpisode()}>＋ Episode</button></div>}
    </aside>
    <section className="script-main">
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      {saved && <p role="status">{saved}</p>}
      <ScriptTransferPanel key={projectId} projectId={projectId} canEdit={canEdit} disabled={busy || dirty} onImported={load} />
      {!episode ? <div className="empty">Create an episode to begin writing.</div> : <>
        <div className="script-toolbar"><div><p className="eyebrow">EPISODE {String(episode.number).padStart(2, '0')}</p><h2>{episode.title}</h2><small>{episode.versions[0] ? `Approved v${episode.versions[0].versionNo}` : 'No approved version'} · {episode.scenes.length} scenes</small></div>{canReview && <button className="outline" disabled={busy || dirty || !episode.scenes.length} onClick={() => void approve()}>Duyệt phiên bản tập</button>}</div>
        <EpisodeShotTools episode={episode} episodes={episodes} brief={brief} />
        {!scene ? <div className="empty">Add a scene to this episode.</div> : <>
          <div className="section-head"><div><h3>{scene.title}</h3><p className="muted">{scene.stableId} · revision {scene.revision}{scene.content?.sourceSceneNumber ? ` · nguồn cảnh ${scene.content.sourceSceneNumber}` : ''}</p></div>{canEdit && !episode.versions.length && <button className="danger-outline" disabled={busy} onClick={deleteScene}>Xóa cảnh nháp</button>}</div>
          {scene.content?.heading && <div className="script-source"><strong>{scene.content.heading}</strong><span>Nhân vật: {scene.content.characters?.join(', ') || 'Chưa khai báo'}</span></div>}
          <div className="subtabs" role="group" aria-label="Chi tiết cảnh">{([['editor','Kịch bản & asset'],['shots',`Shot (${scene.shots.length})`],['video','Prompt video'],['generation','AI & góp ý']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>{label}</button>)}</div>
          {view === 'editor' && <>
          <label className="editor-label">Action<textarea rows={9} value={action} disabled={busy || !canEdit} onChange={event => editAction(event.target.value)} placeholder="What happens in this scene?" /></label>
          <label className="editor-label">Dialogue<textarea rows={5} value={dialogue} disabled={busy || !canEdit} onChange={event => editDialogue(event.target.value)} placeholder="Character: Dialogue" /></label>
          <div className="editor-actions"><span role="status">{saved}</span><button className="outline" onClick={() => void copyWorkPrompt()}>Copy Work prompt</button>{canEdit && <button className="primary" disabled={busy || !dirty} onClick={() => void saveScene()}>{busy ? 'Saving…' : 'Save scene'}</button>}</div>
          <div className="script-subsection"><h4>Referenced assets</h4><div className="chips">{scene.links.map(link => <span key={link.id} className="chip">@{link.asset.logicalId} · v{link.assetVersion.versionNo}</span>)}</div>
            {scene.shots.some(shot => shot.links.length > 0) && <div><h5>Ảnh đã ghim theo shot</h5>{scene.shots.filter(shot => shot.links.length > 0).map(shot => <p key={shot.id}><strong>{shot.stableId}:</strong> {shot.links.map(link => `@${link.asset.logicalId} v${link.assetVersion.versionNo}`).join(' · ')}</p>)}</div>}
            {canEdit && <><div className="inline-form"><input aria-label="Find asset to mention" placeholder="Search asset ID or name" value={mentionQuery} onChange={event => setMentionQuery(event.target.value)} />{mentionMatches.map(asset => <button key={asset.id} className="outline" disabled={busy} onClick={() => void mentionAsset(asset)}>@{asset.logicalId}</button>)}</div>
            <div className="inline-form"><select value={assetVersionId} onChange={event => setAssetVersionId(event.target.value)}><option value="">Choose approved asset</option>{assets.flatMap(asset => asset.versions.map(version => <option key={version.id} value={version.id}>{asset.name} · {typeof version.metadata?.imageName === 'string' ? version.metadata.imageName : `v${version.versionNo}`}</option>))}</select><button className="outline" disabled={busy || !assetVersionId} onClick={() => void linkAsset()}>Attach</button></div></>}
          </div>
          </>}
          {view === 'shots' && <div className="script-subsection"><div className="section-head"><h4>Shots</h4><div className="inline-form">{canEdit && !episode.versions.length && !!scene.shots.length && <button className="danger-outline" disabled={busy} onClick={deleteAllShots}>Xóa tất cả shot</button>}{canEdit && <button className="outline" disabled={busy} onClick={() => void addShot()}>＋ Add shot</button>}</div></div>{canEdit && <ShotImportPanel key={scene.id} sceneId={scene.id} sceneStableId={scene.stableId} existing={scene.shots} onImported={load} />}{scene.shots.map((shot, index) => <ShotPanel key={shot.id} shot={shot} previousShotId={scene.shots[index - 1]?.id} assets={assets} pinnedVersions={[...shot.links, ...scene.links].map(link => link.assetVersion)} pinnedLinks={shot.links} inheritedLinks={scene.links} readOnly={!canEdit} canReview={canReview} onLinked={load} onDelete={canEdit && !episode.versions.length ? () => deleteShot(shot.id) : undefined} />)}</div>}
          {view === 'video' && <ProductionVideoPromptPanel projectId={projectId} sceneId={scene.id} shots={scene.shots} assets={assets} canReview={canReview} onLinked={load} />}
          {view === 'generation' && <GenerationPanel projectId={projectId} sceneId={scene.id} onApproved={load} />}
        </>}
        {canEdit && <div className="inline-form new-scene"><input placeholder="New scene title" value={sceneTitle} onChange={event => setSceneTitle(event.target.value)} /><button className="outline" disabled={busy} onClick={() => void createScene()}>＋ Add scene</button></div>}
      </>}
    </section>
    {resetPreview && <div className="modal-backdrop" role="presentation" onClick={() => setResetPreview(null)}><section className="modal-card episode-reset-dialog" role="dialog" aria-modal="true" aria-labelledby="episode-reset-title" onClick={event => event.stopPropagation()}>
      <h2 id="episode-reset-title">Xóa {resetPreview.counts.episodes} tập?</h2>
      <p>{resetPreview.episodes.map(item => `EP${item.number} ${item.title}`).join(', ')}</p>
      <p>Thao tác sẽ xóa {resetPreview.counts.scenes} cảnh, {resetPreview.counts.shots} shot, {resetPreview.counts.takes} take, {resetPreview.counts.generationJobs} job, {resetPreview.counts.timelines} timeline và {resetPreview.counts.renders} bản render liên quan. Asset Library vẫn được giữ.</p>
      {resetPreview.activeJobs > 0 && <p className="error" role="alert">Có {resetPreview.activeJobs} job đang chạy. Hãy đợi job hoàn tất.</p>}
      <label>Nhập chính xác tên phim để xác nhận: <strong>{brief.name}</strong><input value={resetName} onChange={event => setResetName(event.target.value)} autoComplete="off" /></label>
      <div className="inline-form"><button type="button" className="outline" onClick={() => setResetPreview(null)}>Hủy</button><button type="button" className="danger-outline" disabled={busy || resetPreview.activeJobs > 0 || resetName !== brief.name} onClick={() => void confirmReset()}>Xóa tập và dữ liệu phụ thuộc</button></div>
    </section></div>}
  </div>;
}
