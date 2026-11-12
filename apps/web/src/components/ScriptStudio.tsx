'use client';
import { useCallback, useEffect, useState } from 'react';
import { GenerationPanel } from './GenerationPanel';
import { ShotPanel } from './ShotPanel';
import { ProductionVideoPromptPanel } from './ProductionVideoPromptPanel';

type Asset = { id: string; logicalId: string; name: string; type: string; versions: { id: string; versionNo: number; storageKey?: string | null; metadata?: Record<string, unknown> | null }[] };
type Scene = { id: string; stableId: string; title: string; order: number; revision: number; content: { action?: string; dialogue?: string; sourceFormat?: string; sourceSceneNumber?: string; heading?: string; characters?: string[] }; shots: { id: string; stableId: string; order: number; content: Record<string, unknown>; status: string }[]; links: { id: string; role: string; asset: Asset; assetVersion: { id: string; versionNo: number; metadata?: Record<string, unknown> | null } }[] };
type Episode = { id: string; number: number; title: string; scenes: Scene[]; versions: { id: string; versionNo: number; status: string }[] };
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!response.ok) throw Error(data.message || `HTTP ${response.status}`);
  return data;
}

export function ScriptStudio({ projectId, assets }: { projectId: string; assets: Asset[] }) {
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
    if (!scene || !dirty) return true;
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
    if (!dirty || busy || !scene) return;
    const timer = setTimeout(() => { void saveScene(); }, 1500);
    return () => clearTimeout(timer);
  }, [dirty, busy, scene?.id, scene?.revision, action, dialogue]);
  const editAction = (value: string) => { setAction(value); setDirty(true); setSaved('Unsaved'); };
  const editDialogue = (value: string) => { setDialogue(value); setDirty(true); setSaved('Unsaved'); };
  const chooseEpisode = async (id: string) => { if (await saveScene()) { setEpisodeId(id); setSceneId(''); } };
  const chooseScene = async (id: string) => { if (await saveScene()) setSceneId(id); };
  const createEpisode = () => run(async () => {
    const number = episodes.length + 1;
    const created = await call<Episode>(`projects/${projectId}/episodes`, 'POST', { number, title: episodeTitle || `Episode ${number}` });
    setEpisodeId(created.id); setEpisodeTitle('');
  });
  const createScene = () => run(async () => {
    if (!episode) return;
    const number = episode.scenes.length + 1;
    const created = await call<Scene>(`episodes/${episode.id}/scenes`, 'POST', { stableId: `EP${String(episode.number).padStart(2, '0')}-SC${String(number).padStart(2, '0')}`, order: number, title: sceneTitle || `Scene ${number}`, content: { action: '', dialogue: '' } });
    setSceneId(created.id); setSceneTitle('');
  });
  const addShot = () => run(async () => {
    if (!scene) return;
    const number = scene.shots.length + 1;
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
  const copyWorkPrompt = async () => {
    if (!scene) return;
    await navigator.clipboard.writeText(`Use Film Studio app. Read projectId=${projectId}, sceneId=${scene.id}, expectedRevision=${scene.revision}. Continue this scene, preserve pinned asset versions, and submit a draft patch for review.`);
    setSaved('Work prompt copied');
  };
  const mentionMatches = mentionQuery.trim() ? assets.filter(asset => `${asset.name} ${asset.logicalId}`.toLowerCase().includes(mentionQuery.trim().toLowerCase())).slice(0, 8) : [];

  return <div className="script-layout">
    <aside className="script-tree">
      <h3>Episodes</h3>
      {episodes.map(item => <div key={item.id}>
        <button className={`tree-episode ${episode?.id === item.id ? 'active' : ''}`} disabled={busy} onClick={() => void chooseEpisode(item.id)}>EP{String(item.number).padStart(2, '0')} · {item.title}</button>
        {episode?.id === item.id && item.scenes.map(candidate => <button key={candidate.id} className={`tree-scene ${scene?.id === candidate.id ? 'active' : ''}`} disabled={busy} onClick={() => void chooseScene(candidate.id)}>{candidate.title}<small>{candidate.shots.length} shots</small></button>)}
      </div>)}
      <div className="tree-form"><input placeholder="New episode title" value={episodeTitle} onChange={event => setEpisodeTitle(event.target.value)} /><button className="outline" disabled={busy} onClick={() => void createEpisode()}>＋ Episode</button></div>
    </aside>
    <section className="script-main">
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      {!episode ? <div className="empty">Create an episode to begin writing.</div> : <>
        <div className="script-toolbar"><div><p className="eyebrow">EPISODE {String(episode.number).padStart(2, '0')}</p><h2>{episode.title}</h2><small>{episode.versions[0] ? `Approved v${episode.versions[0].versionNo}` : 'No approved version'} · {episode.scenes.length} scenes</small></div><button className="outline" disabled={busy || dirty || !episode.scenes.length} onClick={() => void approve()}>Approve script version</button></div>
        {!scene ? <div className="empty">Add a scene to this episode.</div> : <>
          <h3>{scene.title}</h3><p className="muted">{scene.stableId} · revision {scene.revision}{scene.content?.sourceSceneNumber ? ` · nguồn cảnh ${scene.content.sourceSceneNumber}` : ''}</p>
          {scene.content?.heading && <div className="script-source"><strong>{scene.content.heading}</strong><span>Nhân vật: {scene.content.characters?.join(', ') || 'Chưa khai báo'}</span></div>}
          <label className="editor-label">Action<textarea rows={9} value={action} disabled={busy} onChange={event => editAction(event.target.value)} placeholder="What happens in this scene?" /></label>
          <label className="editor-label">Dialogue<textarea rows={5} value={dialogue} disabled={busy} onChange={event => editDialogue(event.target.value)} placeholder="Character: Dialogue" /></label>
          <div className="editor-actions"><span role="status">{saved}</span><button className="outline" onClick={() => void copyWorkPrompt()}>Copy Work prompt</button><button className="primary" disabled={busy || !dirty} onClick={() => void saveScene()}>{busy ? 'Saving…' : 'Save scene'}</button></div>
          <div className="script-subsection"><h4>Referenced assets</h4><div className="chips">{scene.links.map(link => <span key={link.id} className="chip">@{link.asset.logicalId} · v{link.assetVersion.versionNo}</span>)}</div>
            <div className="inline-form"><input aria-label="Find asset to mention" placeholder="Search asset ID or name" value={mentionQuery} onChange={event => setMentionQuery(event.target.value)} />{mentionMatches.map(asset => <button key={asset.id} className="outline" disabled={busy} onClick={() => void mentionAsset(asset)}>@{asset.logicalId}</button>)}</div>
            <div className="inline-form"><select value={assetVersionId} onChange={event => setAssetVersionId(event.target.value)}><option value="">Choose approved asset</option>{assets.flatMap(asset => asset.versions.map(version => <option key={version.id} value={version.id}>{asset.name} · {typeof version.metadata?.imageName === 'string' ? version.metadata.imageName : `v${version.versionNo}`}</option>))}</select><button className="outline" disabled={busy || !assetVersionId} onClick={() => void linkAsset()}>Attach</button></div>
          </div>
          <div className="script-subsection"><div className="section-head"><h4>Shots</h4><button className="outline" disabled={busy} onClick={() => void addShot()}>＋ Add shot</button></div>{scene.shots.map((shot, index) => <ShotPanel key={shot.id} shot={shot} previousShotId={scene.shots[index - 1]?.id} assets={assets} pinnedVersions={scene.links.map(link => link.assetVersion)} />)}</div>
          <ProductionVideoPromptPanel projectId={projectId} sceneId={scene.id} shots={scene.shots} assets={assets} onLinked={load} />
          <GenerationPanel projectId={projectId} sceneId={scene.id} onApproved={load} />
        </>}
        <div className="inline-form new-scene"><input placeholder="New scene title" value={sceneTitle} onChange={event => setSceneTitle(event.target.value)} /><button className="outline" disabled={busy} onClick={() => void createScene()}>＋ Add scene</button></div>
      </>}
    </section>
  </div>;
}
