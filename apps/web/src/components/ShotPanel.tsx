'use client';
import { useCallback, useEffect, useState } from 'react';
import { VideoPanel } from './VideoPanel';
type Asset = { id: string; name: string; versions: { id: string; versionNo: number; storageKey?: string }[] };
type Shot = { id: string; stableId: string; content: Record<string, unknown>; status: string };
type Frame = { id: string; role: string; assetVersionId: string; status: string };
export function ShotPanel({ shot, previousShotId, assets }: { shot: Shot; previousShotId?: string; assets: Asset[] }) {
  const [frames,setFrames]=useState<Frame[]>([]);const [first,setFirst]=useState('');const [last,setLast]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const load=useCallback(async()=>{const r=await fetch(`/api/studio/shots/${shot.id}/frames`);if(r.ok)setFrames(await r.json());},[shot.id]);
  useEffect(()=>{void load();},[load]);
  async function link(role:'first'|'last',assetVersionId:string){setBusy(true);setError('');try{const r=await fetch(`/api/studio/shots/${shot.id}/frames`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role,assetVersionId})});const x=await r.json();if(!r.ok)throw Error(x.message||'Frame link failed');await load();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
  async function continueFrom(){if(!previousShotId)return;setBusy(true);setError('');try{const r=await fetch(`/api/studio/shots/${shot.id}/continue-from/${previousShotId}`,{method:'POST'});const x=await r.json();if(!r.ok)throw Error(x.message||'Continuity link failed');await load();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
  const options=assets.flatMap(a=>a.versions.filter(v=>v.storageKey).map(v=><option key={v.id} value={v.id}>{a.name} · v{v.versionNo}</option>));
  return <div className="shot-panel"><div className="shot-row"><strong>{shot.stableId}</strong><span>{String(shot.content.description||'')}</span><small>{shot.status}</small></div><div className="frame-grid">{(['first','last'] as const).map(role=>{const f=frames.find(x=>x.role===role);return <div key={role}><small>{role.toUpperCase()} FRAME</small>{f?<img alt={`${role} frame`} src={`/api/studio/assets/versions/${f.assetVersionId}/media`}/>:<div className="frame-empty">No frame</div>}<select aria-label={`${role} frame asset`} value={role==='first'?first:last} onChange={e=>role==='first'?setFirst(e.target.value):setLast(e.target.value)}><option value="">Select image asset</option>{options}</select><button className="outline" disabled={busy||!(role==='first'?first:last)} onClick={()=>void link(role,role==='first'?first:last)}>Set {role}</button></div>})}</div>{previousShotId&&<button className="outline" disabled={busy} onClick={()=>void continueFrom()}>Use previous shot's last frame as first</button>}{error&&<p className="error" role="alert">{error}</p>}<VideoPanel shotId={shot.id} onApproved={load} /></div>;
}
