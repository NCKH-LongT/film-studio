'use client';
import { useState } from 'react';
export function BridgePanel({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const [code, setCode] = useState(''); const [expires, setExpires] = useState(''); const [error, setError] = useState('');
  async function start() { setError(''); const r=await fetch('/api/studio/bridge/pair/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId})});const x=await r.json(); if(!r.ok){setError(x.message||'Cannot pair bridge');return;}setCode(x.code);setExpires(new Date(x.expiresAt).toLocaleTimeString()); }
  return <div className="panel"><p className="eyebrow">DESKTOP CONNECTION</p><h2>Import from a selected folder</h2><p>Pair Local Bridge, then scan the folder where you exported Markdown and images. Every item still waits for review.</p><button className="outline" onClick={()=>void start()}>Generate pairing code</button>{code&&<div className="bridge-code"><strong>{code}</strong><small>Expires at {expires}</small><code>pnpm --filter @film/local-bridge dev pair http://localhost:43181 {code} /path/to/selected/folder {projectId}</code></div>}{error&&<p className="error" role="alert">{error}</p>}</div>;
}
