import './test-account-fixture.mjs';
import assert from 'node:assert/strict';

const base = process.env.API_URL || 'http://localhost:43181';
async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const auth = await call('auth/register', null, { email: `episode-${Date.now()}@example.test`, password: 'safe-test-password', workspaceName: 'Episode Test' }, 'POST');
const me = await call('auth/me', auth.accessToken);
const token = auth.accessToken;
const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'EP01 Pilot' }, 'POST');
const versions = [];
for (const [index, type] of ['CHARACTER', 'PROP', 'LOCATION'].entries()) {
  const asset = await call(`projects/${project.id}/assets`, token, { logicalId: `${type}_EP01`, type, name: `${type} sample`, metadata: { sample: true } }, 'POST');
  versions[index] = asset.versions[0].id;
}
const episode = await call(`projects/${project.id}/episodes`, token, { number: 1, title: 'EP01' }, 'POST');
const sceneIds = [];
for (let sceneNumber = 1; sceneNumber <= 3; sceneNumber++) {
  const scene = await call(`episodes/${episode.id}/scenes`, token, { stableId: `EP01-SC${String(sceneNumber).padStart(2, '0')}`, order: sceneNumber, title: `Scene ${sceneNumber}`, content: { action: `Action ${sceneNumber}` } }, 'POST');
  sceneIds.push(scene.id);
  await call(`scenes/${scene.id}/assets`, token, { assetVersionId: versions[sceneNumber - 1], role: 'continuity' }, 'POST');
  for (let shotNumber = 1; shotNumber <= (sceneNumber === 1 ? 4 : 3); shotNumber++) {
    await call(`scenes/${scene.id}/shots`, token, { stableId: `${scene.stableId}-SH${String(shotNumber).padStart(2, '0')}`, order: shotNumber, content: { description: `Shot ${shotNumber}`, durationSec: 6 } }, 'POST');
  }
}
await call(`episodes/${episode.id}/approve`, token, {}, 'POST');
const reloaded = await call(`projects/${project.id}/episodes`, token);
assert.equal(reloaded[0].scenes.length, 3);
assert.equal(reloaded[0].scenes.reduce((sum, scene) => sum + scene.shots.length, 0), 10);
for (let index = 0; index < 3; index++) assert.equal(reloaded[0].scenes[index].links[0].assetVersion.id, versions[index]);
assert.equal(reloaded[0].versions[0].status, 'APPROVED');
console.log(JSON.stringify({ ok: true, checks: ['EP01 3 scenes', '10 shots', 'three pinned asset kinds', 'approved version and reload'] }));
