import '../tests/test-account-fixture.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { samplePng } from '../examples/sample-art.mjs';

const apiBase = process.env.API_URL || 'http://localhost:43181';
const webBase = process.env.WEB_URL || 'http://localhost:43180';
const outputDir = resolve(process.argv[2] || 'docs/screenshots');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(path, token, method = 'GET', body) {
  const response = await fetch(`${apiBase}/v1/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const profile = mkdtempSync(join(tmpdir(), 'film-screenshot-'));
let chrome;
try {
  const email = `screenshot-${Date.now()}@example.test`;
  const tokens = await api('auth/register', null, 'POST', { email, password: 'safe-test-password', workspaceName: 'Lantern Studio' });
  const me = await api('auth/me', tokens.accessToken);
  const project = await api('projects', tokens.accessToken, 'POST', { workspaceId: me.memberships[0].workspaceId, name: 'Lantern Film' });
  await api(`projects/${project.id}/image-prompts`, tokens.accessToken, 'PUT', { text: readFileSync('examples/image-prompt-sample.txt', 'utf8'), expectedRevision: 0 });
  const episode = await api(`projects/${project.id}/episodes`, tokens.accessToken, 'POST', { number: 1, title: 'The First Light' });
  const scene = await api(`episodes/${episode.id}/scenes`, tokens.accessToken, 'POST', { stableId: 'EP01-SC01', order: 1, title: 'At the Station', content: { action: 'The lantern keeper waits for the last train.' } });
  await api(`scenes/${scene.id}/shots`, tokens.accessToken, 'POST', { stableId: 'EP01-SC01-SH01', order: 1, content: { description: 'Wide shot of the platform', durationSec: 5 } });
  const batch = await api(`projects/${project.id}/imports`, tokens.accessToken, 'POST', { sourceType: 'web', idempotencyKey: `screenshot-${Date.now()}` });
  const item = await api(`imports/batches/${batch.id}/items`, tokens.accessToken, 'POST', { logicalId: 'CHAR_LANTERN_001', type: 'CHARACTER', name: 'Lantern Keeper', markdown: 'A fictional character.', requiresBinary: true });
  const form = new FormData();
  form.append('file', new Blob([samplePng()], { type: 'image/png' }), 'master.png');
  const uploaded = await fetch(`${apiBase}/v1/imports/items/${item.id}/upload`, { method: 'POST', headers: { authorization: `Bearer ${tokens.accessToken}` }, body: form });
  if (!uploaded.ok) throw new Error(`Upload failed: ${uploaded.status}`);
  await api(`imports/items/${item.id}/review`, tokens.accessToken, 'POST', { action: 'approve' });

  chrome = spawn(process.env.CHROME_BIN || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 80; i++) {
    try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); break; } catch { await sleep(250); }
  }
  if (!port) throw new Error('Chrome DevTools did not start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const task = pending.get(message.id); if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(new Error(message.error.message)); else task.resolve(message.result);
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  await command('Page.enable'); await command('Network.enable');
  for (const [name, value] of [['film_access', tokens.accessToken], ['film_refresh', tokens.refreshToken]]) {
    await command('Network.setCookie', { name, value, url: webBase, httpOnly: true, sameSite: 'Lax' });
  }
  await command('Page.navigate', { url: webBase });
  async function waitFor(text) {
    for (let i = 0; i < 80; i++) {
      const result = await command('Runtime.evaluate', { expression: `document.body?.innerText.includes(${JSON.stringify(text)})` });
      if (result.result.value) return;
      await sleep(250);
    }
    throw new Error(`UI did not show: ${text}`);
  }
  mkdirSync(outputDir, { recursive: true });
  async function screenshot(name) {
    await sleep(500);
    const result = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(join(outputDir, name), Buffer.from(result.data, 'base64'));
  }
  await waitFor('Bring your story to life.');
  await screenshot('01-dashboard.png');
  await command('Runtime.evaluate', { expression: "document.querySelector('.project-card')?.click()" });
  await waitFor('Review Inbox');
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.tabs button')).find(b => b.textContent.includes('Asset Library'))?.click()" });
  await waitFor('Lantern Keeper');
  await screenshot('02-asset-library.png');
  await command('Runtime.evaluate', { expression: "document.querySelector('.asset-thumbnail')?.click()" });
  await waitFor('Tập phim đang dùng:');
  await screenshot('05-asset-zoom.png');
  await command('Runtime.evaluate', { expression: "document.querySelector('.asset-modal-close')?.click()" });
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.tabs button')).find(b => b.textContent.includes('Script Studio'))?.click()" });
  await waitFor('The First Light');
  await command('Runtime.evaluate', { expression: "(() => { const field = document.querySelector('textarea'); field.focus(); field.setSelectionRange(field.value.length, field.value.length); })()" });
  await command('Input.insertText', { text: ' A distant whistle answers.' });
  let autosaved = false;
  for (let i = 0; i < 40; i++) {
    const episodes = await api(`projects/${project.id}/episodes`, tokens.accessToken);
    if (episodes[0]?.scenes[0]?.content?.action?.includes('A distant whistle answers.')) { autosaved = true; break; }
    await sleep(250);
  }
  if (!autosaved) throw new Error('Script autosave did not persist the edit');
  await command('Runtime.evaluate', { expression: "document.querySelector('[aria-label=\"Find asset to mention\"]').focus()" });
  await command('Input.insertText', { text: 'CHAR_LANTERN' });
  await waitFor('@CHAR_LANTERN_001');
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.script-subsection button')).find(button => button.textContent.trim() === '@CHAR_LANTERN_001')?.click()" });
  let pinned = false;
  for (let i = 0; i < 40; i++) {
    const episodes = await api(`projects/${project.id}/episodes`, tokens.accessToken);
    const updated = episodes[0]?.scenes[0];
    if (updated?.content?.action?.includes('@CHAR_LANTERN_001') && updated.links?.some(link => link.asset.logicalId === 'CHAR_LANTERN_001')) { pinned = true; break; }
    await sleep(250);
  }
  if (!pinned) throw new Error('Asset mention was not saved with a pinned version');
  await screenshot('03-script-studio.png');
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.tabs button')).find(b => b.textContent.includes('AI Studio'))?.click()" });
  await waitFor('Kiểm tra luồng bằng Mock');
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.ai-form button')).find(b => b.textContent.includes('Tạo bản nháp mẫu'))?.click()" });
  await waitFor('Mở đầu');
  await screenshot('04-ai-studio.png');
  await command('Runtime.evaluate', { expression: "document.querySelector('.image-prompt-catalog')?.scrollIntoView()" });
  await command('Runtime.evaluate', { expression: "Array.from(document.querySelectorAll('.image-prompt-catalog button')).find(b => b.textContent.trim() === 'Ghép prompt')?.click()" });
  await waitFor('Mira Vale.png');
  await screenshot('06-image-prompt-catalog.png');
  socket.close();
  console.log(`Screenshots saved to ${outputDir}`);
} finally {
  chrome?.kill('SIGTERM');
  await sleep(500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
