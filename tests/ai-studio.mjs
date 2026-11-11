import assert from 'node:assert/strict';

const base = process.env.API_URL || 'http://localhost:43181';
const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
async function call(path, token, body, method = 'GET') {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null) };
}
async function ready(projectId, token, id) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const jobs = await call(`projects/${projectId}/jobs`, token);
    const job = jobs.data.find(candidate => candidate.id === id);
    if (job?.status === 'READY') return job;
    if (job?.status === 'FAILED') throw new Error(`Job failed: ${job.error}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Job ${id} did not finish`);
}
const auth = await call('auth/register', null, { email: `ai-studio-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'AI Studio Test' }, 'POST');
assert.equal(auth.status, 201, JSON.stringify(auth.data));
const token = auth.data.accessToken;
const me = await call('auth/me', token);
const project = await call('projects', token, { workspaceId: me.data.memberships[0].workspaceId, name: 'Đèn lồng', synopsis: 'Một cô gái tìm lại chiếc đèn trong làng.', genre: 'Phiêu lưu', targetDurationMin: 12, audience: 'Gia đình', visualStyle: 'Màu nước', language: 'vi', aspectRatio: '9:16' }, 'POST');
assert.equal(project.status, 201, JSON.stringify(project.data));
const projectId = project.data.id;
const saved = await call(`projects/${projectId}`, token);
assert.equal(saved.data.genre, 'Phiêu lưu'); assert.equal(saved.data.targetDurationMin, 12); assert.equal(saved.data.aspectRatio, '9:16');
const updated = await call(`projects/${projectId}`, token, { targetDurationMin: 15 }, 'PATCH');
assert.equal(updated.status, 200); assert.equal(updated.data.targetDurationMin, 15);
const blocked = await call(`projects/${projectId}/ai/plans`, token, { provider: 'openai', model: 'some-model', instruction: 'Viết phim', confirmPaid: true, idempotencyKey: `blocked-${nonce}` }, 'POST');
assert.equal(blocked.status, 400);
const planRequest = { provider: 'mock', model: 'mock-plan', instruction: 'Tạo câu chuyện mở đầu có xung đột', idempotencyKey: `plan-${nonce}` };
const started = await call(`projects/${projectId}/ai/plans`, token, planRequest, 'POST');
assert.equal(started.status, 201, JSON.stringify(started.data));
const duplicate = await call(`projects/${projectId}/ai/plans`, token, planRequest, 'POST');
assert.equal(duplicate.data.id, started.data.id);
const plan = await ready(projectId, token, started.data.id);
assert.equal(plan.result.episodes[0].scenes.length, 3);
const approvedPlan = await call(`ai/jobs/${plan.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(approvedPlan.status, 201, JSON.stringify(approvedPlan.data));
const episodes = await call(`projects/${projectId}/episodes`, token);
assert.equal(episodes.data.length, 1); assert.equal(episodes.data[0].scenes.length, 3);
const repeat = await call(`ai/jobs/${plan.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(repeat.status, 409);
const staleStart = await call(`projects/${projectId}/ai/plans`, token, { provider: 'mock', model: 'mock-plan', instruction: 'Một kết thúc khác', idempotencyKey: `stale-${nonce}` }, 'POST');
assert.equal(staleStart.status, 201);
await ready(projectId, token, staleStart.data.id);
const changedBrief = await call(`projects/${projectId}`, token, { synopsis: 'Ý tưởng đã thay đổi sau khi tạo bản nháp.' }, 'PATCH');
assert.equal(changedBrief.status, 200);
const staleReview = await call(`ai/jobs/${staleStart.data.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(staleReview.status, 409);
assert.equal((await call(`projects/${projectId}/episodes`, token)).data.length, 1);
const imageStart = await call(`projects/${projectId}/ai/images`, token, { provider: 'mock', model: 'mock-image', prompt: 'Chân dung cô gái cầm đèn lồng', logicalId: 'CHAR_LANTERN_001', name: 'Cô gái đèn lồng', type: 'CHARACTER', idempotencyKey: `image-${nonce}` }, 'POST');
assert.equal(imageStart.status, 201, JSON.stringify(imageStart.data));
const imageJob = await ready(projectId, token, imageStart.data.id);
const preview = await fetch(`${base}/v1/ai/jobs/${imageJob.id}/image`, { headers: { authorization: `Bearer ${token}` } });
assert.equal(preview.status, 200);
const png = Buffer.from(await preview.arrayBuffer());
assert.deepEqual(png.subarray(0, 8), Buffer.from('89504e470d0a1a0a', 'hex'));
const other = await call('auth/register', null, { email: `ai-other-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'Other' }, 'POST');
const denied = await fetch(`${base}/v1/ai/jobs/${imageJob.id}/image`, { headers: { authorization: `Bearer ${other.data.accessToken}` } });
assert.equal(denied.status, 403);
const sent = await call(`ai/jobs/${imageJob.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(sent.status, 201, JSON.stringify(sent.data));
const batches = await call(`projects/${projectId}/imports`, token);
const item = batches.data.find(batch => batch.sourceType === 'ai')?.items.find(candidate => candidate.id === sent.data.importItemId);
assert.equal(item?.reviewStatus, 'PENDING'); assert.equal(item?.mediaState, 'READY');
const approvedAsset = await call(`imports/items/${item.id}/review`, token, { action: 'approve' }, 'POST');
assert.equal(approvedAsset.status, 201, JSON.stringify(approvedAsset.data));
const assets = await call(`projects/${projectId}/assets`, token);
assert.equal(assets.data.find(asset => asset.logicalId === 'CHAR_LANTERN_001')?.versions.length, 1);
console.log(JSON.stringify({ ok: true, projectId, checks: ['project brief create/update', 'paid gate', 'plan idempotency and review', 'stale brief conflict', 'three saved scenes', 'image preview authorization', 'AI Review Inbox', 'approved asset'] }));
