import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
const base=process.env.API_URL||'http://localhost:43181';
async function call(path,token,body,method='GET'){const r=await fetch(`${base}/v1/${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
const r=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`gen-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Generation Test'})});const auth=await r.json();assert.equal(r.status,201);const token=auth.accessToken;
const me=await call('auth/me',token),p=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Generation Film'},'POST');
const e=await call(`projects/${p.data.id}/episodes`,token,{number:1,title:'Episode'},'POST');const s=await call(`episodes/${e.data.id}/scenes`,token,{stableId:'EP01-SC01',order:1,title:'Opening',content:{action:'Lia enters.'}},'POST');
const request=await call(`projects/${p.data.id}/scenes/${s.data.id}/suggestions`,token,{provider:'mock',model:'mock-text',instruction:'Add tension',idempotencyKey:`generation-${Date.now()}`},'POST');assert.equal(request.status,201,JSON.stringify(request.data));
let job;for(let i=0;i<20;i++){const jobs=await call(`projects/${p.data.id}/jobs`,token);job=jobs.data.find(j=>j.id===request.data.id);if(job?.status==='READY')break;await new Promise(resolve=>setTimeout(resolve,250));}
assert.equal(job?.status,'READY',JSON.stringify(job));assert.match(job.result.text,/Add tension/);
const approved=await call(`jobs/${job.id}/review`,token,{action:'approve'},'POST');assert.equal(approved.status,201,JSON.stringify(approved.data));
const episodes=await call(`projects/${p.data.id}/episodes`,token);assert.match(episodes.data[0].scenes[0].content.action,/Add tension/);
console.log(JSON.stringify({ok:true,checks:['BullMQ worker','mock suggestion','human review','approved script version']}));
