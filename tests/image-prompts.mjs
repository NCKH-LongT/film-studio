import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = process.env.API_URL || 'http://localhost:43181';
const fixture = readFileSync('examples/image-prompt-sample.txt', 'utf8');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');

async function call(path, token, body, method = 'GET', expected = 200) {
  const response = await fetch(`${base}/v1/${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  assert.equal(response.status, expected, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const auth = await call('auth/register', null, { email: `image-prompts-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Image Prompt Test' }, 'POST', 201);
const token = auth.accessToken;
const me = await call('auth/me', token);
const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'Image Prompt Test Film' }, 'POST', 201);
const path = `projects/${project.id}/image-prompts`;

assert.equal(await call(path, token), null);
const catalog = await call(path, token, { text: fixture, expectedRevision: 0 }, 'PUT');
assert.equal(catalog.revision, 1);
assert.equal(catalog.entries.length, 4);
await call(path, token, { text: fixture, expectedRevision: 0 }, 'PUT', 409);

const variant = await call(`${path}/compose`, token, { code: 'C01', variant: 'B' }, 'POST', 201);
assert.equal(variant.fileName, 'Mira Vale__B.png');
assert.deepEqual(variant.missingReferences, ['Mira Vale.png']);
const sceneBefore = await call(`${path}/compose`, token, { scene: '1-1' }, 'POST', 201);
assert.deepEqual(sceneBefore.missingReferences, ['Sân ga.png', 'Mira Vale__B.png', 'Đèn lồng đồng.png']);

const draft = await call(`${path}/drafts`, token, { code: 'C01', variant: 'B' }, 'POST', 201);
assert.equal(draft.item.mediaState, 'PENDING_BINARY');
assert.equal(draft.item.normalizedData.fileName, 'Mira Vale__B.png');
await call(`imports/items/${draft.item.id}/review`, token, { action: 'approve' }, 'POST', 400);
const wrongName = new FormData();
wrongName.append('file', new Blob([png], { type: 'image/png' }), 'other.png');
await call(`imports/items/${draft.item.id}/upload`, token, wrongName, 'POST', 400);
const form = new FormData();
form.append('file', new Blob([png], { type: 'image/png' }), 'Mira Vale__B.png');
await call(`imports/items/${draft.item.id}/upload`, token, form, 'POST', 201);
await call(`imports/items/${draft.item.id}/review`, token, { action: 'approve' }, 'POST', 201);
const assets = await call(`projects/${project.id}/assets`, token);
const imageAsset = assets.find(asset => asset.logicalId === 'C01');
assert.equal(imageAsset?.versions.length, 1);
assert.equal(imageAsset.versions[0].metadata.fileName, 'Mira Vale__B.png');
const sceneAfter = await call(`${path}/compose`, token, { scene: '1-1' }, 'POST', 201);
assert.deepEqual(sceneAfter.referenceAssets.map(ref => ref.fileName), ['Mira Vale__B.png']);
assert.deepEqual(sceneAfter.missingReferences, ['Sân ga.png', 'Đèn lồng đồng.png']);
await call(`${path}/drafts`, token, { code: 'C01', variant: 'B' }, 'POST', 409);

console.log(JSON.stringify({ ok: true, checks: ['catalog revision', 'exact reference lookup', 'pending binary review', 'approved asset', 'duplicate draft'] }));
