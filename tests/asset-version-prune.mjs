import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
const requireApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { S3Client, HeadObjectCommand } = requireApi('@aws-sdk/client-s3');

const base = process.env.API_URL || 'http://127.0.0.1:43181';
const pngA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');
const pngB = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4z8DwH4QZYAwAR8oH+Xm0fdIAAAAASUVORK5CYII=', 'base64');
async function call(path, token, body, method = 'GET', expected = 200) {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  assert.equal(response.status, expected, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const auth = await call('auth/register', null, { email: `prune-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Prune test' }, 'POST', 201);
const token = auth.accessToken;
const me = await call('auth/me', token);
const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'Prune test' }, 'POST', 201);
const projectId = project.id;
async function image(fileName, bytes, logicalId = 'CHAR_PRUNE', name = 'Martin', type = 'CHARACTER') {
  const batch = await call(`projects/${projectId}/imports`, token, { sourceType: 'web', idempotencyKey: randomUUID() }, 'POST', 201);
  const item = await call(`imports/batches/${batch.id}/items`, token, { logicalId, name, type, metadata: { fileName, imageName: fileName }, requiresBinary: true }, 'POST', 201);
  const form = new FormData(); form.append('file', new Blob([bytes], { type: 'image/png' }), fileName);
  await call(`imports/items/${item.id}/upload`, token, form, 'POST', 201);
  await call(`imports/items/${item.id}/review`, token, { action: 'approve' }, 'POST', 201);
  const assets = await call(`projects/${projectId}/assets`, token);
  return assets.find(asset => asset.logicalId === logicalId).versions[0];
}
const old = await image('Martin front.png', pngA);
const side = await image('Martin side.png', pngA);
const latest = await image('Martin front.png', pngB);
const alternative = await image('Helena.png', pngA, 'CHAR_HELENA', 'Helena');
const propOld = await image('Zippo.png', pngA, 'PROP_ZIPPO', 'Zippo', 'PROP');
const propLatest = await image('Zippo.png', pngB, 'PROP_ZIPPO', 'Zippo', 'PROP');
const locationOld = await image('Shop.png', pngA, 'LOC_SHOP', 'Shop', 'LOCATION');
const locationLatest = await image('Shop.png', pngB, 'LOC_SHOP', 'Shop', 'LOCATION');
const episode = await call(`projects/${projectId}/episodes`, token, { number: 1, title: 'Tập 1' }, 'POST', 201);
const scene = await call(`episodes/${episode.id}/scenes`, token, { stableId: 'SC01', order: 1, title: 'Cảnh 1', content: { action: 'Martin đi bộ.' } }, 'POST', 201);
const shot = await call(`scenes/${scene.id}/shots`, token, { stableId: 'SH01', order: 1, content: { description: 'Martin đi bộ.', durationSec: 5, assetIds: ['CHAR_PRUNE'] } }, 'POST', 201);
await call(`scenes/${scene.id}/assets`, token, { assetVersionId: old.id, role: 'character' }, 'POST', 201);
const db = new PrismaClient();
let shotLink;
try {
  shotLink = await db.storyAssetLink.create({ data: { shotId: shot.id, assetId: (await db.assetVersion.findUnique({ where: { id: old.id } })).assetId, assetVersionId: old.id, role: 'character' } });
} finally { await db.$disconnect(); }
await call(`episodes/${episode.id}/approve`, token, {}, 'POST', 201);
const changed = await call(`shots/${shot.id}/assets/${shotLink.id}`, token, { assetVersionId: alternative.id }, 'PUT');
assert.equal(changed.assetVersionId, alternative.id);
const changedShot = (await call(`projects/${projectId}/episodes`, token))[0].scenes[0].shots[0];
assert.deepEqual(changedShot.content.referenceFileNames, ['Helena.png']);
assert.deepEqual(changedShot.content.assetIds, ['CHAR_HELENA']);
assert.equal(changedShot.status, 'STALE');
await call(`episodes/${episode.id}/approve`, token, {}, 'POST', 201);
const prompt = await call(`shots/${shot.id}/production-prompt?provider=seedance`, token);
assert.equal(prompt.missingPrerequisites.length, 0);
assert(prompt.attachments.some(item => item.assetVersionId === alternative.id));
assert(prompt.imageChoices.some(item => item.id === side.id));
assert(prompt.imageChoices.some(item => item.id === alternative.id));
assert(prompt.imageChoices.some(item => item.id === latest.id));
assert(!prompt.imageChoices.some(item => item.id === old.id));
assert(prompt.availableImageIds.includes(latest.id));
assert.equal((await call(`projects/${projectId}/assets/old-versions`, token)).oldImages, 1);
const other = await call('auth/register', null, { email: `prune-other-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Other workspace' }, 'POST', 201);
await call(`projects/${projectId}/assets/prune`, other.accessToken, { confirmation: project.name }, 'POST', 403);
await call(`projects/${projectId}/assets/prune`, token, { confirmation: 'wrong' }, 'POST', 400);
const guardDb = new PrismaClient();
try {
  const active = await guardDb.generationJob.create({ data: { projectId, targetType: 'video', targetId: shot.id, provider: 'mock', model: 'mock-video', workflow: 'test', input: {}, status: 'QUEUED', idempotencyKey: randomUUID() } });
  await call(`projects/${projectId}/assets/prune`, token, { confirmation: project.name }, 'POST', 409);
  await guardDb.generationJob.update({ where: { id: active.id }, data: { status: 'FAILED' } });
  const importing = await guardDb.importBatch.create({ data: { projectId, sourceType: 'drive', idempotencyKey: randomUUID(), status: 'PROCESSING' } });
  await call(`projects/${projectId}/assets/prune`, token, { confirmation: project.name }, 'POST', 409);
  await guardDb.importBatch.update({ where: { id: importing.id }, data: { status: 'FAILED' } });
} finally { await guardDb.$disconnect(); }
const result = await call(`projects/${projectId}/assets/prune`, token, { confirmation: project.name }, 'POST', 201);
assert.equal(result.removed, 1);
assert.equal(result.mediaDeleted, 1);
assert.deepEqual(result.cleanupErrors, []);
const assets = await call(`projects/${projectId}/assets`, token);
assert.deepEqual(new Set(assets.find(asset => asset.logicalId === 'CHAR_PRUNE').versions.filter(version => version.storageKey).map(version => version.id)), new Set([latest.id, side.id]));
assert.deepEqual(new Set(assets.find(asset => asset.logicalId === 'PROP_ZIPPO').versions.filter(version => version.storageKey).map(version => version.id)), new Set([propOld.id, propLatest.id]));
assert.deepEqual(new Set(assets.find(asset => asset.logicalId === 'LOC_SHOP').versions.filter(version => version.storageKey).map(version => version.id)), new Set([locationOld.id, locationLatest.id]));
const episodes = await call(`projects/${projectId}/episodes`, token);
assert(episodes[0].scenes[0].links.some(link => link.assetVersionId === latest.id));
assert(episodes[0].scenes[0].shots[0].links.some(link => link.assetVersionId === alternative.id));
assert.equal((await call(`projects/${projectId}/assets/old-versions`, token)).pendingCleanup, 0);
await call(`assets/versions/${old.id}/media`, token, undefined, 'GET', 404);
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: old.storageKey })), error => error.$metadata?.httpStatusCode === 404);
const chatgptFront = await image('Martin front.png', Buffer.concat([pngB, Buffer.from('chatgpt-variant')]));
await call(`shots/${shot.id}/frames`, token, { role: 'first', assetVersionId: chatgptFront.id }, 'POST', 201);
const sourceDb = new PrismaClient();
try {
  const seedreamJob = await sourceDb.generationJob.create({ data: { projectId, targetType: 'asset', targetId: (await sourceDb.assetVersion.findUnique({ where: { id: latest.id } })).assetId, provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', workflow: 'asset_image', input: {}, result: { sha256: latest.storageKey.split('/').at(-1) }, status: 'READY', idempotencyKey: randomUUID() } });
  await sourceDb.assetVersion.update({ where: { id: latest.id }, data: { sourceKind: 'ai', metadata: { fileName: 'Martin front.png', imageName: 'Martin front.png', provider: 'byteplus', generationJobId: seedreamJob.id } } });
} finally { await sourceDb.$disconnect(); }
const characterPreview = await call(`projects/${projectId}/assets/characters/non-seedream`, token);
assert.equal(characterPreview.keep, 1);
assert.equal(characterPreview.remove, 3);
assert.equal(characterPreview.referencesWithoutSameImage, 1);
await call(`projects/${projectId}/assets/characters/non-seedream`, other.accessToken, undefined, 'GET', 403);
await call(`projects/${projectId}/assets/characters/non-seedream/purge`, token, { confirmation: 'wrong' }, 'POST', 400);
const purged = await call(`projects/${projectId}/assets/characters/non-seedream/purge`, token, { confirmation: project.name }, 'POST', 201);
assert.equal(purged.removed, 3);
assert.equal(purged.remaining, 0);
assert.deepEqual(purged.cleanupErrors, []);
assert.deepEqual((await call(`projects/${projectId}/assets`, token)).filter(asset => asset.type === 'CHARACTER').flatMap(asset => asset.versions.filter(version => version.storageKey).map(version => version.id)), [latest.id]);
assert.equal((await call(`projects/${projectId}/episodes`, token))[0].scenes[0].shots[0].links.length, 0);
assert((await call(`shots/${shot.id}/frames`, token)).some(frame => frame.role === 'first' && frame.assetVersionId === latest.id));
await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: side.storageKey })), error => error.$metadata?.httpStatusCode === 404);
await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: alternative.storageKey })), error => error.$metadata?.httpStatusCode === 404);
await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: chatgptFront.storageKey })), error => error.$metadata?.httpStatusCode === 404);
for (const version of [propOld, propLatest, locationOld, locationLatest]) await s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET || 'film-studio', Key: version.storageKey }));
await s3.destroy();
console.log(JSON.stringify({ ok: true, projectId, checks: ['cross-asset shot image replacement', 'prompt image choices', 'owner and active-job guards', 'character-only old version preview', 'prop and location versions preserved', 'link repin', 'MinIO media deletion', 'verified Seedream character retention', 'non-Seedream unlink and media removal'] }));
