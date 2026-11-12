import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
const base = process.env.API_URL || 'http://localhost:43181';
async function call(path, token, body, method='GET') { const r=await fetch(`${base}/v1/${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}); return {status:r.status,data:await r.json()}; }
const r=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`script-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Script Test'})});
const auth=await r.json(); assert.equal(r.status,201); const token=auth.accessToken;
const me=await call('auth/me',token); const project=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Script Pilot'},'POST');
const id=project.data.id; const e=await call(`projects/${id}/episodes`,token,{number:1,title:'Episode One'},'POST'); assert.equal(e.status,201);
const s=await call(`episodes/${e.data.id}/scenes`,token,{stableId:'EP01-SC01',order:1,title:'Opening',content:{action:'Lia arrives.'}},'POST'); assert.equal(s.status,201);
const stale=await call(`scenes/${s.data.id}`,token,{expectedRevision:0,content:{action:'Wrong edit'}},'PUT'); assert.equal(stale.status,409);
const updated=await call(`scenes/${s.data.id}`,token,{expectedRevision:1,content:{action:'Lia enters the office.'}},'PUT'); assert.equal(updated.status,200); assert.equal(updated.data.revision,2);
const shot=await call(`scenes/${s.data.id}/shots`,token,{stableId:'EP01-SC01-SH01',order:1,content:{durationSec:5,description:'Wide shot'}},'POST'); assert.equal(shot.status,201);
const approved=await call(`episodes/${e.data.id}/approve`,token,{},'POST'); assert.equal(approved.status,201);
const packet=await call(`projects/${id}/work-packet?sceneId=${s.data.id}`,token); assert.equal(packet.status,200); assert.equal(packet.data.revisionId,`${s.data.id}:2`);
const session=await call(`projects/${id}/work-sessions`,token,{sceneId:s.data.id},'POST'); assert.equal(session.status,201);
const patch=await call(`work-sessions/${session.data.id}/patches`,token,{baseRevision:packet.data.revisionId,summary:'Strengthen entrance',idempotencyKey:`patch-${Date.now()}`,patch:[{op:'replace',path:'/content/action',value:'Lia enters with a plan.'}]},'POST'); assert.equal(patch.status,201);
const review=await call(`proposals/${patch.data.id}/review`,token,{action:'approve'},'POST'); assert.equal(review.status,201,JSON.stringify(review.data));
const episodes=await call(`projects/${id}/episodes`,token); assert.equal(episodes.data[0].scenes[0].content.action,'Lia enters with a plan.'); assert.equal(episodes.data[0].scenes[0].shots[0].status,'STALE'); assert.equal(episodes.data[0].versions.length,2);
console.log(JSON.stringify({ok:true,projectId:id,checks:['scene revision conflict','immutable script snapshot','work packet','reviewed patch','shot invalidation']}));
