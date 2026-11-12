import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
const base=process.env.API_URL||'http://localhost:43181';
async function call(path,token,body,method='GET'){const r=await fetch(`${base}/v1/${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
const r=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`frames-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Frames Test'})});const auth=await r.json();assert.equal(r.status,201);const token=auth.accessToken;
const me=await call('auth/me',token),p=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Frames Film'},'POST');
const batch=await call(`projects/${p.data.id}/imports`,token,{sourceType:'web',idempotencyKey:`frames-${Date.now()}`},'POST');const item=await call(`imports/batches/${batch.data.id}/items`,token,{logicalId:'IMG_FRAME_001',type:'IMAGE',name:'Frame',requiresBinary:true},'POST');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=','base64');const form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),'frame.png');
const up=await fetch(`${base}/v1/imports/items/${item.data.id}/upload`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:form});assert.equal(up.status,201);
await call(`imports/items/${item.data.id}/review`,token,{action:'approve'},'POST');const assets=await call(`projects/${p.data.id}/assets`,token);const versionId=assets.data[0].versions[0].id;
const e=await call(`projects/${p.data.id}/episodes`,token,{number:1,title:'Episode'},'POST'),s=await call(`episodes/${e.data.id}/scenes`,token,{stableId:'EP01-SC01',order:1,title:'Scene',content:{}},'POST');
const first=await call(`scenes/${s.data.id}/shots`,token,{stableId:'SH01',order:1,content:{}},'POST'),second=await call(`scenes/${s.data.id}/shots`,token,{stableId:'SH02',order:2,content:{}},'POST');
const linked=await call(`shots/${first.data.id}/frames`,token,{role:'last',assetVersionId:versionId},'POST');assert.equal(linked.status,201,JSON.stringify(linked.data));
const continued=await call(`shots/${second.data.id}/continue-from/${first.data.id}`,token,{},'POST');assert.equal(continued.status,201,JSON.stringify(continued.data));assert.equal(continued.data[0].assetVersionId,versionId);
const cycle=await call(`shots/${first.data.id}/continue-from/${second.data.id}`,token,{},'POST');assert.equal(cycle.status,409);
console.log(JSON.stringify({ok:true,checks:['approved frame link','first/last continuity','cycle prevention']}));
