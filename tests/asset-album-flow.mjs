import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const base = process.env.API_URL || 'http://localhost:43181';
async function request(path, token, body, method = 'GET') {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  if (body !== undefined && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}/v1/${path}`, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null) };
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');
const formFor = (fields, fileName) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set('file', new Blob([png], { type: 'image/png' }), fileName);
  return form;
};

const auth = await request('auth/register', null, { email: `album-flow-${Date.now()}@example.test`, password: 'safe-test-password', workspaceName: 'Album Flow' }, 'POST');
assert.equal(auth.status, 201, JSON.stringify(auth.data));
const token = auth.data.accessToken;
const me = await request('auth/me', token);
const project = await request('projects', token, { workspaceId: me.data.memberships[0].workspaceId, name: 'Album Flow' }, 'POST');
assert.equal(project.status, 201);
const projectId = project.data.id;
const batch = await request(`projects/${projectId}/imports`, token, { sourceType: 'web', idempotencyKey: `album-flow-${Date.now()}` }, 'POST');
const item = await request(`imports/batches/${batch.data.id}/items`, token, { logicalId: 'CHAR_FLOW_001', name: 'Flow Hero', type: 'CHARACTER', markdown: 'Original fictional hero', metadata: { fileName: 'Flow Hero.png', imageName: 'Flow Hero', variant: 'default' }, requiresBinary: true }, 'POST');
assert.equal(item.status, 201, JSON.stringify(item.data));
const uploaded = await request(`imports/items/${item.data.id}/upload`, token, formFor({}, 'Flow Hero.png'), 'POST');
assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
const approved = await request(`imports/items/${item.data.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(approved.status, 201, JSON.stringify(approved.data));
const first = await request(`projects/${projectId}/assets`, token);
assert.equal(first.data.length, 1);
const assetId = first.data[0].id;
const sourceVersionId = first.data[0].versions[0].id;
const plan = await request(`projects/${projectId}/assets/${assetId}/regeneration-plan`, token);
assert.equal(plan.status, 200, JSON.stringify(plan.data));
assert.equal(plan.data.images.length, 1);
assert.equal(plan.data.images[0].sourceVersionId, sourceVersionId);
assert.ok(plan.data.workInstruction.includes('film_upload_asset_replacement'));
const replacement = await request(`projects/${projectId}/assets/${assetId}/replacements`, token, formFor({ replaceVersionId: sourceVersionId, prompt: plan.data.images[0].prompt, idempotencyKey: `replacement-${Date.now()}` }, 'generated.png'), 'POST');
assert.equal(replacement.status, 201, JSON.stringify(replacement.data));
assert.equal(replacement.data.mediaState, 'READY');
const reviewed = await request(`imports/items/${replacement.data.itemId}/review`, token, { action: 'approve' }, 'POST');
assert.equal(reviewed.status, 201, JSON.stringify(reviewed.data));
const after = await request(`projects/${projectId}/assets`, token);
assert.equal(after.data.length, 1);
assert.equal(after.data[0].id, assetId);
assert.equal(after.data[0].versions.length, 2);
assert.equal(after.data[0].masterVersionId, after.data[0].versions.find(version => version.id !== sourceVersionId).id);
const nextPlan = await request(`projects/${projectId}/assets/${assetId}/regeneration-plan`, token);
assert.equal(nextPlan.data.images.length, 1);
assert.notEqual(nextPlan.data.images[0].sourceVersionId, sourceVersionId);
const stale = await request(`projects/${projectId}/assets/${assetId}/replacements`, token, formFor({ replaceVersionId: sourceVersionId, prompt: 'Stale replacement', idempotencyKey: `stale-${Date.now()}` }, 'stale.png'), 'POST');
assert.equal(stale.status, 201);
const staleReview = await request(`imports/items/${stale.data.itemId}/review`, token, { action: 'approve' }, 'POST');
assert.equal(staleReview.status, 409);
if (process.env.DATABASE_URL) {
  const variantBatch = await request(`projects/${projectId}/imports`, token, { sourceType: 'web', idempotencyKey: `variant-${randomUUID()}` }, 'POST');
  const variantItem = await request(`imports/batches/${variantBatch.data.id}/items`, token, { logicalId: 'CHAR_FLOW_001', name: 'Flow Hero', type: 'CHARACTER', metadata: { fileName: 'Flow Hero__B.png', imageName: 'Flow Hero B', variant: 'B' }, requiresBinary: true }, 'POST');
  assert.equal(variantItem.status, 201);
  assert.equal((await request(`imports/items/${variantItem.data.id}/upload`, token, formFor({}, 'Flow Hero__B.png'), 'POST')).status, 201);
  assert.equal((await request(`imports/items/${variantItem.data.id}/review`, token, { action: 'approve' }, 'POST')).status, 201);
  const versions = (await request(`projects/${projectId}/assets`, token)).data[0].versions;
  const current = versions.find(version => version.id === nextPlan.data.images[0].sourceVersionId);
  const variant = versions.find(version => version.metadata?.fileName === 'Flow Hero__B.png');
  const db = new PrismaClient();
  try {
    const album = await db.generationJob.create({ data: { projectId, targetType: 'asset', targetId: assetId, provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', workflow: 'asset_album', input: { images: [] }, result: { total: 2, completed: 2 }, status: 'READY', idempotencyKey: `flow-album-${randomUUID()}` } });
    const binarySha = createHash('sha256').update(png).digest('hex');
    for (const version of [current, variant]) await db.generationJob.create({ data: { projectId, targetType: 'image', targetId: version.id, provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', workflow: 'asset_image', input: { albumJobId: album.id, logicalId: 'CHAR_FLOW_001', name: 'Flow Hero', type: 'CHARACTER', prompt: `New ${version.metadata.fileName}`, replaceVersionId: version.id }, result: { storageKey: version.storageKey, sha256: binarySha }, status: 'READY', idempotencyKey: `flow-child-${randomUUID()}` } });
    const moved = await request(`ai/albums/${album.id}/send-to-inbox`, token, undefined, 'POST');
    assert.equal(moved.status, 201, JSON.stringify(moved.data));
    assert.equal(moved.data.moved, 2);
    const batches = await request(`projects/${projectId}/imports`, token);
    const grouped = batches.data.find(batch => batch.items.some(item => moved.data.importItemIds.includes(item.id)));
    assert.equal(grouped.items.length, 2);
    assert.equal(new Set(grouped.items.map(item => item.logicalId)).size, 2);
    const reviewedAlbum = await request(`projects/${projectId}/imports/review`, token, { itemIds: moved.data.importItemIds, action: 'approve' }, 'POST');
    assert.equal(reviewedAlbum.status, 201);
    assert.equal(reviewedAlbum.data.succeeded.length, 2, JSON.stringify(reviewedAlbum.data));
    const finalAssets = await request(`projects/${projectId}/assets`, token);
    assert.equal(finalAssets.data.length, 1);
    const finalPlan = await request(`projects/${projectId}/assets/${assetId}/regeneration-plan`, token);
    assert.equal(finalPlan.data.images.length, 2);
  } finally { await db.$disconnect(); }
}
const other = await request('auth/register', null, { email: `album-other-${Date.now()}@example.test`, password: 'safe-test-password', workspaceName: 'Other' }, 'POST');
const denied = await request(`projects/${projectId}/assets/${assetId}/regeneration-plan`, other.data.accessToken);
assert.equal(denied.status, 403);
console.log(JSON.stringify({ ok: true, projectId, assetId, checks: ['album plan', 'PNG replacement', 'review repins asset', 'history preserved', 'stale replacement rejected', 'album batch grouping', 'cross workspace denied'] }));
