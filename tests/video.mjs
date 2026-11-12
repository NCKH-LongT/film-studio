import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
const { HeadObjectCommand, PutObjectCommand, S3Client } = createRequire(new URL('../apps/api/package.json', import.meta.url))('@aws-sdk/client-s3');
const base=process.env.API_URL||'http://localhost:43181';
async function call(path,token,body,method='GET'){const r=await fetch(`${base}/v1/${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
const r=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`video-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Video Test'})});const auth=await r.json();assert.equal(r.status,201);const token=auth.accessToken;
const me=await call('auth/me',token),p=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'Video Film'},'POST');
const batch=await call(`projects/${p.data.id}/imports`,token,{sourceType:'web',idempotencyKey:`video-${Date.now()}`},'POST'),item=await call(`imports/batches/${batch.data.id}/items`,token,{logicalId:'IMG_FIRST_001',type:'IMAGE',name:'First',requiresBinary:true},'POST');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=','base64'),form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),'first.png');const up=await fetch(`${base}/v1/imports/items/${item.data.id}/upload`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:form});assert.equal(up.status,201);await call(`imports/items/${item.data.id}/review`,token,{action:'approve'},'POST');
const assets=await call(`projects/${p.data.id}/assets`,token),versionId=assets.data[0].versions[0].id,e=await call(`projects/${p.data.id}/episodes`,token,{number:1,title:'Episode'},'POST'),s=await call(`episodes/${e.data.id}/scenes`,token,{stableId:'EP01-SC01',order:1,title:'Scene',content:{action:'Lia arrives.'}},'POST'),shot=await call(`scenes/${s.data.id}/shots`,token,{stableId:'SH01',order:1,content:{description:'Lia arrives',durationSec:3}},'POST');
await call(`episodes/${e.data.id}/approve`,token,{},'POST');await call(`shots/${shot.data.id}/frames`,token,{role:'first',assetVersionId:versionId},'POST');
const job=await call(`shots/${shot.data.id}/video-generations`,token,{provider:'mock',model:'mock-video',prompt:'Lia arrives',durationSec:3,idempotencyKey:`take-${Date.now()}`},'POST');assert.equal(job.status,201,JSON.stringify(job.data));
let takes=[];for(let i=0;i<50;i++){const x=await call(`shots/${shot.data.id}/takes`,token);takes=x.data;if(takes.length)break;await new Promise(resolve=>setTimeout(resolve,250));}assert.equal(takes.length,1);
assert.ok(takes[0].storageKey.startsWith('pending-takes/'));
const media=await fetch(`${base}/v1/takes/${takes[0].id}/media`,{headers:{authorization:`Bearer ${token}`}});assert.equal(media.status,200);const bytes=Buffer.from(await media.arrayBuffer());assert.ok(bytes.length>1000);assert.equal(bytes.toString('ascii',4,8),'ftyp');
const approved=await call(`takes/${takes[0].id}/review`,token,{action:'approve'},'POST');assert.equal(approved.status,201,JSON.stringify(approved.data));
assert.ok(approved.data.storageKey.startsWith('takes/'));
const s3=new S3Client({region:'us-east-1',endpoint:process.env.S3_ENDPOINT||'http://localhost:43190',forcePathStyle:true,credentials:{accessKeyId:process.env.S3_ACCESS_KEY||'filmdev',secretAccessKey:process.env.S3_SECRET_KEY||'filmdevpassword'}});
await s3.send(new HeadObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:approved.data.storageKey}));
await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:takes[0].storageKey})),error=>error.$metadata?.httpStatusCode===404);
let frames=[];for(let i=0;i<50;i++){const x=await call(`shots/${shot.data.id}/frames`,token);frames=x.data;if(frames.some(f=>f.role==='actual_last'))break;await new Promise(resolve=>setTimeout(resolve,250));}assert.ok(frames.some(f=>f.role==='actual_last'));
const rejectedJob=await call(`shots/${shot.data.id}/video-generations`,token,{provider:'mock',model:'mock-video',prompt:'Alternate rejected take',durationSec:3,idempotencyKey:`reject-${Date.now()}`},'POST');assert.equal(rejectedJob.status,201,JSON.stringify(rejectedJob.data));
let rejectedTake;for(let i=0;i<50;i++){const x=await call(`shots/${shot.data.id}/takes`,token);rejectedTake=x.data.find(value=>value.id!==takes[0].id);if(rejectedTake)break;await new Promise(resolve=>setTimeout(resolve,250));}assert.ok(rejectedTake);
const rejected=await call(`takes/${rejectedTake.id}/review`,token,{action:'reject'},'POST');assert.equal(rejected.status,201,JSON.stringify(rejected.data));
const missing=await fetch(`${base}/v1/takes/${rejectedTake.id}/media`,{headers:{authorization:`Bearer ${token}`}});assert.equal(missing.status,404);
await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:rejectedTake.storageKey})),error=>error.$metadata?.httpStatusCode===404);
const db = new PrismaClient();
try {
  // Simulate a prior cleanup failure: a rejected take still points to a stored file.
  await s3.send(new PutObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:rejectedTake.storageKey,Body:bytes,ContentType:'video/mp4'}));
  await db.videoTake.update({where:{id:rejectedTake.id},data:{storageKey:rejectedTake.storageKey}});
  assert.equal((await call(`takes/${takes[0].id}`,token,undefined,'DELETE')).status,409);
  const outsiderResponse=await fetch(`${base}/v1/auth/register`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`video-outsider-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'Other Video Workspace'})});
  const outsider=await outsiderResponse.json();assert.equal(outsiderResponse.status,201);
  assert.equal((await call(`takes/${rejectedTake.id}`,outsider.accessToken,undefined,'DELETE')).status,403);
  const deleted=await call(`takes/${rejectedTake.id}`,token,undefined,'DELETE');
  assert.equal(deleted.status,200,JSON.stringify(deleted.data));assert.equal(deleted.data.deleted,true);assert.equal(deleted.data.deletedMedia,true);
  assert.equal(await db.videoTake.count({where:{id:rejectedTake.id}}),0);
  await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:rejectedTake.storageKey})),error=>error.$metadata?.httpStatusCode===404);
  assert.equal((await call(`takes/${rejectedTake.id}`,token,undefined,'DELETE')).status,404);
} finally { await db.$disconnect(); s3.destroy(); }
console.log(JSON.stringify({ok:true,bytes:bytes.length,checks:['temporary preview MP4','approval moves media to durable storage','actual last frame extraction','reject removes preview','explicit rejected take deletion and leftover media cleanup']}));
