import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const base = process.env.API_URL || 'http://localhost:43181';
const imagePromptText = readFileSync('examples/image-prompt-sample.txt', 'utf8');
const scriptText = `《mẫu》
Phần 1 — Mở đầu
Outline: Mira tìm đèn lồng ở sân ga.
Định dạng: 1 tập · 9:16
Character Bios:
Mira Vale — người giữ đèn lồng.
Bối cảnh và quy luật
Không đổi màu đèn lồng.
Episode 1
Tên tập — Sân ga
Số cảnh — 1 | Tổng — 60 giây
1-1 Day EXT. Sân ga
Timecode — 00:00–01:00 | 60 giây
Characters: Mira Vale
△ Mira tiến đến đèn lồng.
Mira Vale: Đèn ở đây.
`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=', 'base64');
async function call(path, token, body, method = 'GET', expected = 200) {
  const response = await fetch(`${base}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  assert.equal(response.status, expected, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const auth = await call('auth/register', null, { email: `production-source-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Production Source Test' }, 'POST', 201);
const token = auth.accessToken;
const me = await call('auth/me', token);
const project = await call('projects', token, { workspaceId: me.memberships[0].workspaceId, name: 'Production Source Test' }, 'POST', 201);
const path = `projects/${project.id}`;
const pair = { scriptText, imagePromptText };
assert.equal((await call(`${path}/production-import/preview`, token, pair, 'POST', 201)).plannedReferences, 3);
await call(`${path}/production-import/preview`, token, { ...pair, scriptText: scriptText.replace('1-1 Day', '1-2 Day') }, 'POST', 400);
const imported = await call(`${path}/production-import`, token, pair, 'POST', 201);
assert.equal(imported.alreadyImported, false);
assert.equal((await call(`${path}/production-import`, token, pair, 'POST', 201)).alreadyImported, true);
await call(`${path}/production-import`, token, { ...pair, scriptText: scriptText.replace('tìm đèn lồng', 'nhặt đèn lồng') }, 'POST', 409);
let map = await call(`${path}/production-map`, token);
assert.equal(map.episodes.length, 1);
assert.equal(map.episodes[0].scenes.length, 1);
assert.equal(map.episodes[0].scenes[0].shots.length, 6);
assert.deepEqual(map.episodes[0].scenes[0].references.map(ref => ref.fileName), ['Sân ga.png','Mira Vale__B.png','Đèn lồng đồng.png']);
const shotId = map.episodes[0].scenes[0].shots[0].id;
const before = await call(`shots/${shotId}/production-prompt?provider=seedance`, token);
assert.equal(before.readyForManualHandoff, false);
assert.ok(before.missingPrerequisites.includes('phiên bản kịch bản tập đã duyệt'));
assert.equal(before.attachments.length, 3);
assert.equal(before.automaticSubmissionAvailable, false);
const seedance25 = await call(`shots/${shotId}/production-prompt?provider=seedance&model=dreamina-seedance-2-5-260628`, token);
assert.equal(seedance25.providerModel, 'dreamina-seedance-2-5-260628');
assert.equal(seedance25.maxReferenceImages, 30);
const seedanceMini = await call(`shots/${shotId}/production-prompt?provider=seedance&model=dreamina-seedance-2-0-mini-260615`, token);
assert.equal(seedanceMini.providerModel, 'dreamina-seedance-2-0-mini-260615');
assert.equal(seedanceMini.maxReferenceImages, 9);
await call(`shots/${shotId}/production-prompt?provider=seedance&model=unknown-model`, token, undefined, 'GET', 400);
const preflight = await call(`shots/${shotId}/production-prompt?provider=seedance&model=unknown-model`, token, undefined, 'POST', 400);
assert.match(preflight.message, /Đã ghi lỗi vào tab Tác vụ/);
assert.ok(preflight.jobId);
const failedPromptJob = await call(`${path}/monitor/jobs/generation/${preflight.jobId}`, token);
assert.equal(failedPromptJob.status, 'FAILED');
assert.equal(failedPromptJob.title, 'Kiểm tra prompt video');
assert.equal(failedPromptJob.work.shotId, shotId);
assert.match(failedPromptJob.events.at(-1).message, /Model BytePlus không được hỗ trợ/);
assert.equal(Number(failedPromptJob.work.estimatedCost), 0);
const draft = await call(`${path}/image-prompts/drafts`, token, { code: 'C01', variant: 'B' }, 'POST', 201);
const upload = new FormData();
upload.append('file', new Blob([png], { type: 'image/png' }), 'Mira Vale__B.png');
await call(`imports/items/${draft.item.id}/upload`, token, upload, 'POST', 201);
await call(`imports/items/${draft.item.id}/review`, token, { action: 'approve' }, 'POST', 201);
map = await call(`${path}/production-map`, token);
assert.ok(map.episodes[0].scenes[0].references.find(ref => ref.code === 'C01').assetVersionId);
const viggle = await call(`shots/${shotId}/production-prompt?provider=viggle`, token);
assert.ok(viggle.prompt.includes('natural speed'));
assert.ok(viggle.prompt.includes('Mira tiến đến đèn lồng'));
assert.ok(viggle.attachments.find(ref => ref.code === 'C01').assetVersionId);
const kling = await call(`shots/${shotId}/production-prompt?provider=kling`, token);
assert.equal(kling.submissionImageIds.length, 1);
await call(`shots/${shotId}/production-prompt?provider=other`, token, undefined, 'GET', 400);
const db = new PrismaClient();
const originalShot = await db.shot.findUniqueOrThrow({ where: { id: shotId }, select: { content: true } });
try {
  await db.shot.update({ where: { id: shotId }, data: { content: { ...originalShot.content, motionPrompt: 'Martin moves at a natural pace. '.repeat(180) } } });
  const longPrompt = await call(`shots/${shotId}/production-prompt?provider=seedance`, token, undefined, 'POST', 400);
  assert.match(longPrompt.message, /vượt giới hạn 4000 của Film Studio/);
  const detail = await call(`${path}/monitor/jobs/generation/${longPrompt.jobId}`, token);
  assert.equal(detail.work.shot, map.episodes[0].scenes[0].shots[0].stableId);
  assert.match(detail.events.at(-1).message, /vượt giới hạn 4000/);
} finally {
  await db.shot.update({ where: { id: shotId }, data: { content: originalShot.content } });
  await db.$disconnect();
}
const other = await call('auth/register', null, { email: `production-other-${randomUUID()}@example.test`, password: 'safe-test-password', workspaceName: 'Other Workspace' }, 'POST', 201);
await call(`${path}/production-map`, other.accessToken, undefined, 'GET', 403);
const jobsBeforeDeniedRequest = await call(`${path}/monitor/jobs`, token);
await call(`shots/${shotId}/production-prompt?provider=seedance`, other.accessToken, undefined, 'POST', 403);
assert.equal((await call(`${path}/monitor/jobs`, token)).length, jobsBeforeDeniedRequest.length);
console.log(JSON.stringify({ ok: true, projectId: project.id, checks: ['preview', 'validation', 'idempotency', 'scene and shot map', 'approved image pinning', 'provider packages', 'preflight job log', 'workspace isolation'] }));
