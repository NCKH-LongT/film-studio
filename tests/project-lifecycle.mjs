import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const requireApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { S3Client, ListObjectsV2Command, PutObjectCommand } = requireApi('@aws-sdk/client-s3');
const db = new PrismaClient();
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://127.0.0.1:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
const bucket = process.env.S3_BUCKET || 'film-studio';
const base = process.env.API_URL || 'http://127.0.0.1:43185';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');

async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
async function ok(path, token, body, method = 'GET') {
  const result = await call(path, token, body, method);
  assert.ok(result.status >= 200 && result.status < 300, `${path}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

try {
  const nonce = randomUUID();
  const owner = await ok('auth/register', null, { email: `owner-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'Lifecycle Test' }, 'POST');
  const stranger = await ok('auth/register', null, { email: `stranger-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'Other Workspace' }, 'POST');
  const me = await ok('auth/me', owner.accessToken);
  const project = await ok('projects', owner.accessToken, { workspaceId: me.memberships[0].workspaceId, name: `Lifecycle ${nonce}` }, 'POST');
  const batch = await ok(`projects/${project.id}/imports`, owner.accessToken, { sourceType: 'web', idempotencyKey: nonce }, 'POST');
  const first = await ok(`imports/batches/${batch.id}/items`, owner.accessToken, { logicalId: 'CHAR_TEST', type: 'CHARACTER', name: 'Test', requiresBinary: true }, 'POST');
  const second = await ok(`imports/batches/${batch.id}/items`, owner.accessToken, { logicalId: 'PROP_TEST', type: 'PROP', name: 'Prop', requiresBinary: true }, 'POST');
  const file = new FormData(); file.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  await ok(`imports/items/${first.id}/upload`, owner.accessToken, file, 'POST');
  assert.equal((await call(`projects/${project.id}/imports/review`, stranger.accessToken, { itemIds: [first.id], action: 'approve' }, 'POST')).status, 403);
  const reviewed = await ok(`projects/${project.id}/imports/review`, owner.accessToken, { itemIds: [first.id, second.id], action: 'approve' }, 'POST');
  assert.deepEqual(reviewed.succeeded, [first.id]);
  assert.equal(reviewed.failed[0].id, second.id);
  const rejected = await ok(`projects/${project.id}/imports/review`, owner.accessToken, { itemIds: [second.id], action: 'reject' }, 'POST');
  assert.deepEqual(rejected.succeeded, [second.id]);
  assert.equal((await call(`imports/items/${first.id}`, owner.accessToken, undefined, 'DELETE')).status, 409);
  const draft = await ok(`imports/batches/${batch.id}/items`, owner.accessToken, { logicalId: 'PROP_DRAFT', type: 'PROP', name: 'Ảnh nháp', requiresBinary: true }, 'POST');
  const draftFile = new FormData(); draftFile.append('file', new Blob([png], { type: 'image/png' }), 'draft.png');
  await ok(`imports/items/${draft.id}/upload`, owner.accessToken, draftFile, 'POST');
  assert.equal((await call(`imports/items/${draft.id}`, stranger.accessToken, undefined, 'DELETE')).status, 403);
  await ok(`imports/items/${draft.id}`, owner.accessToken, undefined, 'DELETE');
  assert.equal(await db.importItem.count({ where: { id: draft.id } }), 0);
  const draftObjects = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `imports/${project.id}/${draft.id}/` }));
  assert.equal(draftObjects.KeyCount || 0, 0);
  const episode = await ok(`projects/${project.id}/episodes`, owner.accessToken, { number: 1, title: 'Mở đầu' }, 'POST');
  const scene1 = await ok(`episodes/${episode.id}/scenes`, owner.accessToken, { stableId: 'SC01', order: 1, title: 'Cảnh nháp', content: { action: 'Mở màn' } }, 'POST');
  const shot1 = await ok(`scenes/${scene1.id}/shots`, owner.accessToken, { stableId: 'SH01', order: 1, content: { description: 'Cận cảnh' } }, 'POST');
  await ok(`shots/${shot1.id}`, owner.accessToken, undefined, 'DELETE');
  await ok(`scenes/${scene1.id}`, owner.accessToken, undefined, 'DELETE');
  const scene2 = await ok(`episodes/${episode.id}/scenes`, owner.accessToken, { stableId: 'SC02', order: 2, title: 'Cảnh chính', content: { action: 'Nhân vật xuất hiện' } }, 'POST');
  await ok(`scenes/${scene2.id}/shots`, owner.accessToken, { stableId: 'SH01', order: 1, content: { description: 'Toàn cảnh' } }, 'POST');
  const approved = await ok(`projects/${project.id}/episodes/approve`, owner.accessToken, { episodeIds: [episode.id] }, 'POST');
  assert.deepEqual(approved.succeeded, [episode.id]);
  const approvedAgain = await ok(`projects/${project.id}/episodes/approve`, owner.accessToken, { episodeIds: [episode.id] }, 'POST');
  assert.deepEqual(approvedAgain.succeeded, [episode.id]);
  assert.equal(await db.scriptVersion.count({ where: { episodeId: episode.id } }), 1);
  assert.equal((await call(`scenes/${scene2.id}`, owner.accessToken, undefined, 'DELETE')).status, 409);
  assert.equal((await call(`projects/${project.id}`, stranger.accessToken, { confirmation: project.name }, 'DELETE')).status, 403);
  assert.equal((await call(`projects/${project.id}`, owner.accessToken, { confirmation: 'sai tên' }, 'DELETE')).status, 400);
  for (const name of ['ai-candidates', 'takes', 'frames', 'renders']) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `${name}/${project.id}/test/orphan.bin`, Body: png }));
  const deleted = await ok(`projects/${project.id}`, owner.accessToken, { confirmation: project.name }, 'DELETE');
  assert.equal(deleted.deleted, true);
  assert.ok(deleted.deletedMedia >= 5);
  assert.equal(await db.project.count({ where: { id: project.id } }), 0);
  assert.equal(await db.asset.count({ where: { projectId: project.id } }), 0);
  assert.equal(await db.importBatch.count({ where: { projectId: project.id } }), 0);
  assert.equal(await db.episode.count({ where: { projectId: project.id } }), 0);
  for (const name of ['imports', 'ai-candidates', 'takes', 'frames', 'renders']) {
    const objects = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${name}/${project.id}/` }));
    assert.equal(objects.KeyCount || 0, 0, `${name} media remains`);
  }
  console.log(JSON.stringify({ ok: true, checks: ['workspace access', 'batch review', 'draft scene/shot deletion', 'episode approval', 'project database and media deletion'] }));
} finally {
  await db.$disconnect();
  s3.destroy();
}
