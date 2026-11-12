import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const exec=promisify(execFile),base=process.env.API_URL||'http://127.0.0.1:53183';
const ffmpeg=createRequire(import.meta.url)('../apps/render-worker/node_modules/ffmpeg-static');
async function call(path,token,body,method='GET'){
  const response=await fetch(`${base}/v1/${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));return {status:response.status,data};
}
const registration=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`update-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Update Test'})});
assert.equal(registration.status,201);const token=(await registration.json()).accessToken;
const me=await call('auth/me',token),project=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Update Flow'},'POST');assert.equal(project.status,201);
const id=project.data.id,episode=await call(`projects/${id}/episodes`,token,{number:1,title:'Pilot'},'POST');
const emptyOverview=await call(`projects/${id}/overview`,token);assert.equal(emptyOverview.status,200);assert.equal(emptyOverview.data.shots,0);
const outsiderRegistration=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`outsider-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Other Workspace'})});
const outsider=(await outsiderRegistration.json()).accessToken;
assert.equal((await call(`projects/${id}/overview`,outsider)).status,403);
const scene=await call(`episodes/${episode.data.id}/scenes`,token,{stableId:'EP01-SC01',order:1,title:'Opening',content:{action:'A door opens'}},'POST');
const document={schemaVersion:'1.0',sceneStableId:'EP01-SC01',shots:[{stableId:'EP01-SC01-SH01',order:1,content:{description:'The door',durationSec:5}},{stableId:'EP01-SC01-SH02',order:2,content:{description:'The room',durationSec:5}}]};
assert.equal((await call(`scenes/${scene.data.id}/shots/import`,token,document,'POST')).data.imported,2);
assert.equal((await call(`scenes/${scene.data.id}/shots/import`,token,document,'POST')).status,409);
let stats=await call(`projects/${id}/overview`,token);assert.equal(stats.status,200,JSON.stringify(stats.data));assert.equal(stats.data.shots,2);
assert.equal((await call(`scenes/${scene.data.id}/shots`,token,undefined,'DELETE')).data.deleted,2);
assert.equal((await call(`scenes/${scene.data.id}/shots/import`,token,document,'POST')).data.imported,2);
const shots=(await call(`projects/${id}/episodes`,token)).data[0].scenes[0].shots;
const bad=await call(`scenes/${scene.data.id}/shots/import`,token,{...document,sceneStableId:'WRONG'},'POST');assert.equal(bad.status,400);
const dir=await mkdtemp(join(tmpdir(),'film-update-test-'));
try{
  const wav=join(dir,'music.wav');await exec(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=1','-y',wav]);
  const form=new FormData();form.append('file',new Blob([await readFile(wav)],{type:'audio/wav'}),'music.wav');
  const upload=await fetch(`${base}/v1/projects/${id}/timeline/music`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:form});const music=await upload.json();assert.equal(upload.status,201,JSON.stringify(music));assert.ok(music.storageKey.startsWith(`audio/${id}/`));
  const preview=await fetch(`${base}/v1/projects/${id}/timeline/music?key=${encodeURIComponent(music.storageKey)}`,{headers:{authorization:`Bearer ${token}`,range:'bytes=0-99'}});assert.equal(preview.status,206);assert.equal((await preview.arrayBuffer()).byteLength,100);
  const blocked=await fetch(`${base}/v1/projects/${id}/timeline/music?key=${encodeURIComponent(music.storageKey)}`,{headers:{authorization:`Bearer ${outsider}`}});assert.equal(blocked.status,403);
  const other=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Other'},'POST');
  const invalid=await call(`projects/${other.data.id}/timeline`,token,{tracks:{clips:[],music},fps:24,aspectRatio:'16:9'},'PUT');assert.equal(invalid.status,400);
  assert.equal((await call(`episodes/${episode.data.id}/approve`,token,{},'POST')).status,201);
  assert.equal((await call(`shots/${shots[0].id}`,token,undefined,'DELETE')).status,409);
  stats=await call(`projects/${id}/overview`,token);assert.equal(stats.data.episodeStats[0].scriptApproved,true);assert.equal(stats.data.episodeStats[0].shots,2);assert.ok(stats.data.storage.bytes>0);
  assert.equal((await call(`projects/${id}`,token,{confirmation:'Update Flow'},'DELETE')).status,200);
  assert.equal((await call(`projects/${other.data.id}`,token,{confirmation:'Other'},'DELETE')).status,200);
  console.log(JSON.stringify({ok:true,shots:stats.data.shots,storageBytes:stats.data.storage.bytes,music:music.storageKey,checks:['workspace permissions','shot import','duplicate rejection','batch delete','approved protection','overview','music upload/preview']}));
}finally{await rm(dir,{recursive:true,force:true});}
