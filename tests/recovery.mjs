import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const base = process.env.API_URL || 'http://localhost:43181';
const run = promisify(execFile);
const compose = (...args) => run('docker', ['compose', '--profile', 'app', ...args]);
async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { connection: 'close', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const auth = await call('auth/register', null, { email: `recovery-${Date.now()}@example.test`, password: 'safe-test-password', workspaceName: 'Recovery Test' }, 'POST');
const me = await call('auth/me', auth.accessToken);
const token = auth.accessToken;
const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'Recovery Film' }, 'POST');
const episode = await call(`projects/${project.id}/episodes`, token, { number: 1, title: 'Episode' }, 'POST');
const scene = await call(`episodes/${episode.id}/scenes`, token, { stableId: 'EP01-SC01', order: 1, title: 'Scene', content: { action: 'A quiet opening.' } }, 'POST');

await compose('stop', 'ai-worker');
try {
  const queued = await call(`projects/${project.id}/scenes/${scene.id}/suggestions`, token, { provider: 'mock', model: 'mock-text', instruction: 'Continue after restart', idempotencyKey: `recovery-${Date.now()}` }, 'POST');
  assert.equal(queued.status, 'QUEUED');
  await compose('start', 'ai-worker');
  let result;
  for (let i = 0; i < 80; i++) {
    const jobs = await call(`projects/${project.id}/jobs`, token);
    result = jobs.find(job => job.id === queued.id);
    if (result?.status === 'READY') break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(result?.status, 'READY', JSON.stringify(result));
  assert.match(result.result.text, /Continue after restart/);
  console.log(JSON.stringify({ ok: true, checks: ['job queued while worker stopped', 'worker restart', 'job completed'] }));
} finally {
  await compose('start', 'ai-worker');
}
