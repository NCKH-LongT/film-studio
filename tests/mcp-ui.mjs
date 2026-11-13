import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const api = process.env.API_URL || 'http://localhost:43181';
const mcp = `http://127.0.0.1:${process.env.MCP_PORT || 43184}/mcp`;
const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
async function http(path, token, body, method = 'GET') {
  const response = await fetch(`${api}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.json().catch(() => null) };
}
async function rpc(token, method, params = {}) {
  const response = await fetch(mcp, { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Math.floor(Math.random() * 1000000), method, params }) });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const payload = response.headers.get('content-type')?.includes('text/event-stream') ? text.split('\n').filter(line => line.startsWith('data: ')).at(-1)?.slice(6) : text;
  const result = JSON.parse(payload);
  assert.equal(result.error, undefined, JSON.stringify(result.error));
  return result.result;
}

const gateway = spawn('node', ['--env-file=../../.env', '--import', 'tsx', 'src/main.ts'], { cwd: 'apps/mcp-server', env: { ...process.env, MCP_LOCAL_DEV: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
let gatewayOutput = '';
gateway.stderr.on('data', chunk => { gatewayOutput += chunk.toString(); });
try {
  let healthy = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try { healthy = (await fetch(mcp.replace('/mcp', '/health'))).ok; if (healthy) break; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(healthy, `MCP gateway did not start: ${gatewayOutput}`);
  const auth = await http('auth/register', null, { email: `mcp-ui-${nonce}@example.test`, password: 'safe-test-password', workspaceName: 'MCP UI Test' }, 'POST');
  assert.equal(auth.status, 201, JSON.stringify(auth.data));
  const token = auth.data.accessToken;
  const me = await http('auth/me', token);
  const project = await http('projects', token, { workspaceId: me.data.memberships[0].workspaceId, name: 'MCP Film', synopsis: 'Một chuyến đi tìm ký ức.', genre: 'Phiêu lưu', targetDurationMin: 10, language: 'vi', aspectRatio: '9:16' }, 'POST');
  assert.equal(project.status, 201);
  const init = await rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-ui-test', version: '1' } });
  assert.equal(init.serverInfo.name, 'film-studio');
  const tools = (await rpc(token, 'tools/list')).tools;
  assert.ok(tools.some(tool => tool.name === 'film_open_studio' && tool._meta?.ui?.resourceUri));
  assert.ok(tools.some(tool => tool.name === 'film_submit_film_plan'));
  assert.ok(tools.some(tool => tool.name === 'film_submit_byteplus_script'));
  assert.ok(tools.some(tool => tool.name === 'film_queue_drive_import'));
  assert.ok(tools.some(tool => tool.name === 'film_submit_image_prompt_catalog'));
  assert.ok(tools.some(tool => tool.name === 'film_get_prompt_template'));
  assert.ok(tools.some(tool => tool.name === 'film_import_episodes' && tool.inputSchema?.properties?.autoMapAssets));
  assert.ok(tools.some(tool => tool.name === 'film_preview_asset_mapping'));
  assert.ok(tools.some(tool => tool.name === 'film_map_script_assets'));
  const template = await rpc(token, 'tools/call', { name: 'film_get_prompt_template', arguments: { kind: 'script-audit-work' } });
  const templateData = JSON.parse(template.content[0].text);
  assert.equal(templateData.fileName, 'script-audit-work-sample.md');
  assert.match(templateData.text, /Shot n-m-xx/);
  assert.match(templateData.downloadUrl, /\/templates\/script-audit-work-sample\.md$/);
  const blockedDrive = await rpc(token, 'tools/call', { name: 'film_queue_drive_import', arguments: { projectId: project.data.id, folderUrl: 'https://example.com/drive/folders/abcdefghijk123' } });
  assert.equal(blockedDrive.isError, true);
  const uri = tools.find(tool => tool.name === 'film_open_studio')._meta.ui.resourceUri;
  const resource = await rpc(token, 'resources/read', { uri });
  assert.equal(resource.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(resource.contents[0].text, /ui\/message/);
  assert.match(resource.contents[0].text, /film_queue_drive_import/);
  const board = await rpc(token, 'tools/call', { name: 'film_open_studio', arguments: { projectId: project.data.id } });
  assert.equal(board.structuredContent.selected.name, 'MCP Film');
  assert.equal(board.structuredContent.state.projectId, project.data.id);
  const noCatalog = await rpc(token, 'tools/call', { name: 'film_get_image_prompt_catalog', arguments: { projectId: project.data.id } });
  assert.deepEqual(JSON.parse(noCatalog.content[0].text), { configured: false });
  const body = { projectId: project.data.id, idempotencyKey: `plan-${nonce}`, plan: { title: 'MCP Film', logline: 'Một người tìm lại ký ức.', synopsis: 'Cô đi qua thành phố cũ và tìm lại ký ức.', episodes: [{ title: 'Mở đầu', scenes: [{ title: 'Bến xe', action: 'Cô xuống xe trong mưa.', dialogue: '' }] }] } };
  const draft = await rpc(token, 'tools/call', { name: 'film_submit_film_plan', arguments: body });
  assert.equal(draft.isError, undefined, JSON.stringify(draft));
  const job = JSON.parse(draft.content[0].text);
  assert.equal(job.status, 'READY'); assert.equal(job.provider, 'mcp');
  const duplicate = await rpc(token, 'tools/call', { name: 'film_submit_film_plan', arguments: body });
  assert.equal(JSON.parse(duplicate.content[0].text).id, job.id);
  const approved = await http(`ai/jobs/${job.id}/review`, token, { action: 'approve' }, 'POST');
  assert.equal(approved.status, 201, JSON.stringify(approved.data));
  const episodes = await http(`projects/${project.data.id}/episodes`, token);
  assert.equal(episodes.data[0].scenes[0].title, 'Bến xe');
  const byteplus = await rpc(token, 'tools/call', { name: 'film_submit_byteplus_script', arguments: { projectId: project.data.id, idempotencyKey: `byteplus-${nonce}`, text: '《MCP Film》\nOutline: Một người tìm lại ký ức.\nEpisode 1\nScene 1-1 Night EXT. Bus Station\nCharacters: Lan\n△ Lan xuống xe trong mưa.\nLan: Tôi đã trở về.' } });
  const byteplusJob = JSON.parse(byteplus.content[0].text);
  assert.equal(byteplusJob.status, 'READY'); assert.equal(byteplusJob.result.sourceFormat, 'byteplus');
  const catalogDraft = await rpc(token, 'tools/call', { name: 'film_submit_image_prompt_catalog', arguments: { projectId: project.data.id, text: readFileSync('examples/image-prompt-sample.txt', 'utf8'), idempotencyKey: `catalog-${nonce}` } });
  const catalogJob = JSON.parse(catalogDraft.content[0].text);
  assert.equal(catalogJob.status, 'READY'); assert.equal(catalogJob.entries, 4);
  assert.equal((await http(`projects/${project.data.id}/image-prompts`, token)).data, null);
  assert.equal((await http(`ai/jobs/${catalogJob.jobId}/review`, token, { action: 'approve' }, 'POST')).status, 201);
  assert.equal((await http(`projects/${project.data.id}/image-prompts`, token)).data.revision, 1);
  const configuredCatalog = await rpc(token, 'tools/call', { name: 'film_get_image_prompt_catalog', arguments: { projectId: project.data.id } });
  assert.equal(JSON.parse(configuredCatalog.content[0].text).entries.length, 4);
  const asset = await rpc(token, 'tools/call', { name: 'film_push_asset_metadata', arguments: { projectId: project.data.id, logicalId: 'CHAR_MCP_001', type: 'CHARACTER', name: 'Nhân vật', markdown: '# Nhân vật', requiresBinary: true, idempotencyKey: `asset-${nonce}` } });
  const item = JSON.parse(asset.content[0].text);
  assert.equal(item.mediaState, 'PENDING_BINARY');
  const earlyReview = await http(`imports/items/${item.id}/review`, token, { action: 'approve' }, 'POST');
  assert.equal(earlyReview.status, 400);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64');
  const upload = new FormData(); upload.append('file', new Blob([png], { type: 'image/png' }), 'reference.png');
  const uploaded = await fetch(`${api}/v1/imports/items/${item.id}/upload`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: upload });
  assert.equal(uploaded.status, 201, await uploaded.text());
  const assetReview = await http(`imports/items/${item.id}/review`, token, { action: 'approve' }, 'POST');
  assert.equal(assetReview.status, 201, JSON.stringify(assetReview.data));
  const assets = await http(`projects/${project.data.id}/assets`, token);
  assert.ok(assets.data.some(candidate => candidate.logicalId === 'CHAR_MCP_001' && candidate.masterVersionId));
  console.log(JSON.stringify({ ok: true, checks: ['MCP Apps resource', 'project board', 'missing and approved image catalog', 'MCP film plan draft and review', 'BytePlus script draft', 'MCP image catalog draft and approval', 'idempotency', 'PENDING_BINARY and real image upload'] }));
} finally {
  gateway.kill('SIGTERM');
}
