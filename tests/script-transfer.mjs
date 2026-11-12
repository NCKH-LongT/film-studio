import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.API_URL || 'http://127.0.0.1:43181';
async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
async function ok(path, token, body, method = 'GET') {
  const result = await call(path, token, body, method);
  assert.ok(result.status >= 200 && result.status < 300, `${path}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

const nonce = randomUUID();
const owner = await ok('auth/register', null, { email: `script-transfer-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'Script Transfer' }, 'POST');
const stranger = await ok('auth/register', null, { email: `script-transfer-other-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'Other' }, 'POST');
const me = await ok('auth/me', owner.accessToken);
const project = await ok('projects', owner.accessToken, { workspaceId: me.memberships[0].workspaceId, name: 'Export Import Test' }, 'POST');
const episode = await ok(`projects/${project.id}/episodes`, owner.accessToken, { number: 1, title: 'EP01' }, 'POST');
const scene = await ok(`episodes/${episode.id}/scenes`, owner.accessToken, { stableId: 'EP01-SC01', order: 1, title: 'Phòng khách', content: { action: 'Cảnh gốc', dialogue: 'Martin: Chào.' } }, 'POST');
await ok(`scenes/${scene.id}/shots`, owner.accessToken, { stableId: 'EP01-SC01-SH01', order: 1, content: { description: 'Shot gốc', durationSec: 5 } }, 'POST');
const asset = await ok(`projects/${project.id}/assets`, owner.accessToken, { logicalId: 'CHAR_MARTIN', type: 'CHARACTER', name: 'Martin', metadata: {} }, 'POST');
await ok(`scenes/${scene.id}/assets`, owner.accessToken, { assetVersionId: asset.versions[0].id, role: 'character' }, 'POST');
const approved = await ok(`episodes/${episode.id}/approve`, owner.accessToken, {}, 'POST');
const exported = await ok(`projects/${project.id}/script-transfer`, owner.accessToken);
assert.equal(exported.episodes.length, 1);
assert.equal(exported.episodes[0].scenes[0].shots.length, 1);
assert.equal((await call(`projects/${project.id}/script-transfer`, stranger.accessToken)).status, 403);

const edited = structuredClone(exported);
edited.episodes[0].scenes[0].title = 'Phòng khách mới';
edited.episodes[0].scenes[0].content.action = 'Cảnh đã sửa';
edited.episodes[0].scenes[0].shots[0].content.description = 'Shot đã sửa';
edited.episodes[0].scenes[0].shots.push({ stableId: 'EP01-SC01-SH02', order: 2, content: { description: 'Shot mới', durationSec: 5 } });
const preview = await ok(`projects/${project.id}/script-transfer/preview`, owner.accessToken, { document: edited, mode: 'override' }, 'POST');
assert.equal(preview.revisionMatches, true);
assert.equal(preview.counts.scenesUpdated, 1);
assert.equal(preview.counts.shotsUpdated, 1);
assert.equal(preview.counts.shotsAdded, 1);
assert.equal((await call(`projects/${project.id}/script-transfer`, stranger.accessToken, { document: edited, mode: 'override' }, 'POST')).status, 403);
const imported = await ok(`projects/${project.id}/script-transfer`, owner.accessToken, { document: edited, mode: 'override' }, 'POST');
assert.equal(imported.applied, 3);
assert.ok(imported.staleShots >= 1);
const after = await ok(`projects/${project.id}/episodes`, owner.accessToken);
assert.equal(after[0].scenes[0].id, scene.id);
assert.equal(after[0].scenes[0].title, 'Phòng khách mới');
assert.equal(after[0].scenes[0].content.action, 'Cảnh đã sửa');
assert.equal(after[0].scenes[0].shots.length, 2);
assert.equal(after[0].scenes[0].shots[0].status, 'STALE');
assert.equal(after[0].scenes[0].links[0].assetVersionId, asset.versions[0].id);
assert.equal(after[0].versions[0].id, approved.id);
assert.equal(after[0].versions[0].structuredJson.scenes[0].content.action, 'Cảnh gốc');
assert.equal((await call(`projects/${project.id}/script-transfer`, owner.accessToken, { document: edited, mode: 'override' }, 'POST')).status, 409);

const current = await ok(`projects/${project.id}/script-transfer`, owner.accessToken);
const additive = structuredClone(current);
additive.episodes[0].title = 'Tên không áp dụng khi chỉ bổ sung';
additive.episodes[0].scenes[0].shots.push({ stableId: 'EP01-SC01-SH03', order: 3, content: { description: 'Shot bổ sung' } });
const merged = await ok(`projects/${project.id}/script-transfer`, owner.accessToken, { document: additive, mode: 'merge' }, 'POST');
assert.equal(merged.applied, 1);
const mergedEpisodes = await ok(`projects/${project.id}/episodes`, owner.accessToken);
assert.equal(mergedEpisodes[0].title, 'EP01');
assert.equal(mergedEpisodes[0].scenes[0].shots.length, 3);

const invalid = structuredClone(await ok(`projects/${project.id}/script-transfer`, owner.accessToken));
invalid.episodes[0].scenes[0].shots[1].stableId = invalid.episodes[0].scenes[0].shots[0].stableId;
assert.equal((await call(`projects/${project.id}/script-transfer/preview`, owner.accessToken, { document: invalid, mode: 'override' }, 'POST')).status, 400);
await ok(`episodes/${episode.id}/scenes`, owner.accessToken, { stableId: 'EP01-SC02', order: 2, title: 'Cảnh khác', content: { action: 'Cảnh giữ lại' } }, 'POST');
const collision = structuredClone(await ok(`projects/${project.id}/script-transfer`, owner.accessToken));
collision.episodes[0].scenes = collision.episodes[0].scenes.filter(value => value.stableId !== 'EP01-SC02');
collision.episodes[0].scenes[0].order = 2;
assert.equal((await call(`projects/${project.id}/script-transfer/preview`, owner.accessToken, { document: collision, mode: 'override' }, 'POST')).status, 400);
console.log(JSON.stringify({ ok: true, projectId: project.id, checks: ['export', 'preview diff', 'override scene and shot', 'asset pins preserved', 'approved snapshot preserved', 'stale conflict', 'merge only adds', 'duplicate IDs and retained order collision rejected', 'workspace access'] }));
