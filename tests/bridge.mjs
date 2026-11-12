import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const base=process.env.API_URL||'http://localhost:43181';
async function call(path,token,body,method='GET'){const r=await fetch(`${base}/v1/${path}`,{method,headers:{...(token?{authorization:`Bearer ${token}`}:{}) ,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
const root=mkdtempSync(join(tmpdir(),'film-bridge-'));
try {
  mkdirSync(join(root,'manifests')); mkdirSync(join(root,'assets'));
  const auth=await call('auth/register',null,{email:`bridge-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Bridge Test'},'POST');assert.equal(auth.status,201);
  const token=auth.data.accessToken,me=await call('auth/me',token),workspaceId=me.data.memberships[0].workspaceId;
  const project=await call('projects',token,{workspaceId,name:'Bridge Film'},'POST');assert.equal(project.status,201);
  const pair=await call('bridge/pair/start',token,{workspaceId},'POST');assert.equal(pair.status,201,JSON.stringify(pair.data));
  execFileSync('pnpm',['--filter','@film/local-bridge','dev','pair',base,pair.data.code,root,project.data.id],{stdio:'pipe'});
  const id='CHAR_BRIDGE_001';
  writeFileSync(join(root,'manifests','export-manifest.json'),JSON.stringify({schemaVersion:'1.0',projectKey:'bridge',exportId:`bridge-${Date.now()}`,source:'test',items:[{logicalId:id,type:'character_image',path:'assets/character.md'},{logicalId:id,type:'character_image',path:'assets/master.png'}]}));
  writeFileSync(join(root,'assets','character.md'),`---\nschema_version: "1.0"\nid: ${id}\ntype: character\nname: Bridge Character\n---\n# Bridge Character\n`);
  writeFileSync(join(root,'assets','master.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=','base64'));
  execFileSync('pnpm',['--filter','@film/local-bridge','dev','scan',root],{stdio:'pipe'});
  const batches=await call(`projects/${project.data.id}/imports`,token); assert.equal(batches.data.length,1); assert.equal(batches.data[0].items[0].mediaState,'READY');
  const device=JSON.parse(readFileSync(join(root,'.filmstudio','bridge.json'),'utf8'));
  const revoked=await call(`bridge/devices/${device.deviceId}/revoke`,token,{},'POST'); assert.equal(revoked.status,201);
  const denied=await call(`projects/${project.data.id}/imports`,device.token,{sourceType:'bridge',idempotencyKey:`revoked-${Date.now()}`},'POST'); assert.equal(denied.status,401);
  console.log(JSON.stringify({ok:true,checks:['pair','folder scan','SQLite outbox','upload','revocation']}));
} finally { rmSync(root,{recursive:true,force:true}); }
