import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
const base = process.env.API_URL || 'http://localhost:43181';
async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');
try {
  const auth = await call('auth/register', null, { email: `drive-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Drive Group Test' }, 'POST');
  const token = auth.accessToken;
  const me = await call('auth/me', token);
  const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'Drive Album Test' }, 'POST');
  const groupLogicalId = 'DRV_abcdef0123456789abcdef01';
  async function batch() { return db.importBatch.create({ data: { projectId: project.id, sourceType: 'drive', idempotencyKey: randomUUID(), status: 'READY', sourceUrl: 'https://drive.google.com/drive/folders/abcdefghijk123' } }); }
  async function add(batchId, logicalId, name, episodeHint) {
    const metadata = { groupLogicalId, groupName: 'Minh Anh', imageName: name, fileName: `${name}.png`, driveFileId: logicalId, drivePath: `Nhân vật/Minh Anh/EP0${episodeHint}/${name}.png`, episodeHint };
    const item = await call(`imports/batches/${batchId}/items`, token, { logicalId, type: 'CHARACTER', name, metadata, requiresBinary: true }, 'POST');
    const form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), `${name}.png`);
    await call(`imports/items/${item.id}/upload`, token, form, 'POST');
    await call(`imports/items/${item.id}/review`, token, { action: 'approve' }, 'POST');
    return item;
  }
  const first = await batch();
  await add(first.id, 'DIMG_image_1', 'Minh Anh EP01', 1);
  await add(first.id, 'DIMG_image_2', 'Minh Anh EP02', 2);
  let assets = await call(`projects/${project.id}/assets`, token);
  assert.equal(assets.length, 1);
  assert.equal(assets[0].name, 'Minh Anh');
  assert.equal(assets[0].versions.length, 2);
  assert.deepEqual(new Set(assets[0].versions.map(version => version.metadata.imageName)), new Set(['Minh Anh EP01', 'Minh Anh EP02']));
  const episode = await db.episode.create({ data: { projectId: project.id, number: 1, title: 'Tập mở đầu' } });
  const scene = await db.scene.create({ data: { episodeId: episode.id, stableId: 'SC01', order: 1, title: 'Cảnh 1', content: {} } });
  const usedVersion = assets[0].versions.find(version => version.metadata.episodeHint === 1);
  await db.storyAssetLink.create({ data: { sceneId: scene.id, assetId: assets[0].id, assetVersionId: usedVersion.id, role: 'character' } });
  const episode2 = await db.episode.create({ data: { projectId: project.id, number: 2, title: 'Tập tiếp theo' } });
  const scene2 = await db.scene.create({ data: { episodeId: episode2.id, stableId: 'SC01', order: 1, title: 'Cảnh 1', content: {} } });
  const shot2 = await db.shot.create({ data: { sceneId: scene2.id, stableId: 'SH01', order: 1, content: {} } });
  const otherVersion = assets[0].versions.find(version => version.id !== usedVersion.id);
  await db.shotFrame.create({ data: { shotId: shot2.id, role: 'first', assetVersionId: otherVersion.id } });
  assets = await call(`projects/${project.id}/assets`, token);
  assert.deepEqual(assets[0].versions.find(version => version.id === usedVersion.id).episodes, [{ number: 1, title: 'Tập mở đầu' }]);
  assert.deepEqual(assets[0].versions.find(version => version.id !== usedVersion.id).episodes, [{ number: 2, title: 'Tập tiếp theo' }]);
  const second = await batch();
  await add(second.id, 'DIMG_image_1', 'Minh Anh EP01', 1);
  assets = await call(`projects/${project.id}/assets`, token);
  assert.equal(assets[0].versions.length, 2, 'importing same image twice must not add a version');
  const flat = await batch();
  const flatItem = await call(`imports/batches/${flat.id}/items`, token, { logicalId: 'DIMG_flat_mira', type: 'IMAGE', name: 'Mira Vale', metadata: { groupLogicalId: 'DRV_111111111111111111111111', groupName: 'Mira Vale', imageName: 'Mira Vale', fileName: 'Mira Vale.png', driveFileId: 'flat-mira', drivePath: 'Mira Vale/Mira Vale.png' }, requiresBinary: true }, 'POST');
  const flatForm = new FormData(); flatForm.append('file', new Blob([png], { type: 'image/png' }), 'Mira Vale.png');
  await call(`imports/items/${flatItem.id}/upload`, token, flatForm, 'POST');
  const beforeCatalog = await fetch(`${base}/v1/imports/items/${flatItem.id}/review`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'approve' }) });
  assert.equal(beforeCatalog.status, 400, 'unclassified flat folder must not be approved as an unrelated IMAGE');
  await call(`projects/${project.id}/image-prompts`, token, { text: readFileSync('examples/image-prompt-sample.txt', 'utf8'), expectedRevision: 0 }, 'PUT');
  const flatApproval = await call(`imports/items/${flatItem.id}/review`, token, { action: 'approve' }, 'POST');
  assets = await call(`projects/${project.id}/assets`, token);
  const mapped = assets.find(asset => asset.id === flatApproval.assetId);
  assert.equal(mapped.logicalId, 'C01');
  assert.equal(mapped.type, 'CHARACTER');
  assert.equal(mapped.versions[0].metadata.catalogCode, 'C01');
  console.log(JSON.stringify({ ok: true, checks: ['group images by Drive folder', 'per-image metadata', 'actual episode usage', 'duplicate approval', 'classify downloaded flat folder after catalog save'] }));
} finally { await db.$disconnect(); }
