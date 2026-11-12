#!/usr/bin/env node
// Upload a downloaded Drive folder through the same Web API as Review Inbox.
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import readline from 'node:readline/promises';

function option(name) { const i = process.argv.indexOf(name); return i < 0 ? '' : process.argv[i + 1] || ''; }
const folder = resolve(option('--folder'));
const projectId = option('--project');
const origin = (option('--origin') || 'https://ai-film.tiemnet.fun').replace(/\/$/, '');
const approve = process.argv.includes('--approve');
const verifyOnly = process.argv.includes('--verify');
let targetOrigin;
try { targetOrigin = new URL(origin); } catch { /* Show usage below. */ }
if (!option('--folder') || !projectId || !targetOrigin || !((targetOrigin.protocol === 'https:') || (targetOrigin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(targetOrigin.hostname))) || targetOrigin.pathname !== '/' || targetOrigin.search || targetOrigin.hash) {
  console.error('Usage: node scripts/import-reference-folder.mjs --folder "/path/to/images" --project PROJECT_ID [--origin https://host] [--verify | --approve]');
  process.exit(2);
}
if (!process.stdin.isTTY) { console.error('Cần terminal tương tác để nhập tài khoản mà không ghi mật khẩu vào lệnh.'); process.exit(2); }

async function filesUnder(root) {
  const found = [];
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name)) found.push(path);
    }
  }
  await visit(root);
  return found.sort((a, b) => a.localeCompare(b));
}

async function passwordPrompt(label) {
  process.stdout.write(label);
  let value = '';
  process.stdin.setRawMode(true);
  process.stdin.resume();
  try {
    for await (const chunk of process.stdin) {
      for (const char of String(chunk)) {
        if (char === '\r' || char === '\n') { process.stdout.write('\n'); return value; }
        if (char === '\u0003') throw new Error('Đã hủy');
        if (char === '\u007f') value = value.slice(0, -1);
        else value += char;
      }
    }
    throw new Error('Không đọc được mật khẩu');
  } finally { process.stdin.setRawMode(false); process.stdin.pause(); }
}

const cookies = new Map();
function saveCookies(response) {
  for (const raw of response.headers.getSetCookie()) {
    const [pair] = raw.split(';'); const i = pair.indexOf('=');
    if (i > 0) cookies.set(pair.slice(0, i), pair.slice(i + 1));
  }
}
async function request(path, method = 'GET', body) {
  const headers = {};
  if (cookies.size) headers.cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
  if (body && !(body instanceof FormData)) headers['content-type'] = 'application/json';
  const response = await fetch(`${origin}/api/${path}`, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000) });
  saveCookies(response);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${Array.isArray(data.message) ? data.message.join('; ') : data.message || data.error || ''}`);
  return data;
}
function parseName(fileName, groupName) {
  const base = fileName.replace(/\.(png|jpe?g|webp)$/i, '');
  return base === groupName || base.startsWith(`${groupName}__`) && base.slice(groupName.length + 2).split('__').every(part => /^[A-Za-z0-9][A-Za-z0-9-]{0,50}$/.test(part));
}
const imageKey = (code, fileName) => `${code}:${fileName}`;
function approvedKeys(assets) {
  return new Set(assets.flatMap(asset => asset.versions || []).filter(version => version.storageKey).map(version => imageKey(version.metadata?.catalogCode, version.metadata?.fileName)));
}

try {
  const paths = await filesUnder(folder);
  if (!paths.length) throw new Error('Thư mục không có ảnh PNG/JPEG/WebP');
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  const email = await input.question('Email Film Studio: ');
  input.close();
  const password = await passwordPrompt('Mật khẩu Film Studio: ');
  await request('auth/login', 'POST', { email, password });
  const project = await request(`studio/projects/${encodeURIComponent(projectId)}`);
  const catalog = await request(`studio/projects/${encodeURIComponent(projectId)}/image-prompts`);
  if (!catalog?.entries?.length) throw new Error(`Dự án ${project.name} chưa có bộ prompt ảnh C/P/B/F đã lưu`);
  const items = [];
  const unmatched = [];
  for (const path of paths) {
    const relativePath = [basename(folder), relative(folder, path).split(/[/\\]/).join('/')].join('/');
    const group = relativePath.split('/').at(-2);
    const fileName = basename(path);
    const entry = catalog.entries.find(e => e.name === group || e.name.split(',')[0]?.trim() === group) || catalog.entries.find(e => parseName(fileName, e.name));
    const alias = entry?.name.split(',')[0]?.trim();
    if (!entry || !(parseName(fileName, entry.name) || parseName(fileName, alias))) unmatched.push(relativePath);
    else items.push({ path, relativePath, entry });
  }
  if (unmatched.length) throw new Error(`Có ${unmatched.length} ảnh không khớp catalog:\n${unmatched.slice(0, 20).join('\n')}`);
  console.log(`Dự án: ${project.name} (${project.id}); catalog: ${catalog.entries.length} mã; ảnh hợp lệ: ${items.length}; duyệt sau nhập: ${approve ? 'có' : 'không'}`);
  const signature = await Promise.all(items.map(async item => `${item.relativePath}:${(await stat(item.path)).size}`));
  const batchKey = `drive-local-${createHash('sha256').update(signature.join('\n')).digest('hex')}`;
  const [batches, assets] = await Promise.all([
    request(`studio/projects/${encodeURIComponent(projectId)}/imports`),
    request(`studio/projects/${encodeURIComponent(projectId)}/assets`),
  ]);
  const approved = approvedKeys(assets);
  const ready = new Set(batches.flatMap(batch => batch.items).filter(item => item.reviewStatus === 'PENDING' && item.mediaState === 'READY' && item.storageKey).map(item => imageKey(item.normalizedData?.catalogCode, item.normalizedData?.fileName)));
  const missingApproved = items.filter(item => !approved.has(imageKey(item.entry.code, basename(item.path))));
  const needsUpload = missingApproved.filter(item => !ready.has(imageKey(item.entry.code, basename(item.path))));
  console.log(`Trên server: ${assets.length} bộ asset, ${assets.flatMap(asset => asset.versions).filter(version => version.storageKey).length} ảnh đã duyệt; trong ${items.length} ảnh local: ${items.length - missingApproved.length} đã duyệt, ${missingApproved.length - needsUpload.length} chờ duyệt, ${needsUpload.length} cần tải.`);
  if (verifyOnly) {
    for (const item of needsUpload) console.log(`Thiếu: ${item.relativePath}`);
    process.exit(0);
  }
  let done = 0;
  const failures = [];
  for (const item of items) {
    const key = imageKey(item.entry.code, basename(item.path));
    if (approved.has(key) || ready.has(key)) { done++; continue; }
    try {
      const bytes = await readFile(item.path);
      const form = new FormData();
      const mime = /\.png$/i.test(item.path) ? 'image/png' : /\.webp$/i.test(item.path) ? 'image/webp' : 'image/jpeg';
      form.set('file', new Blob([bytes], { type: mime }), basename(item.path));
      form.set('relativePath', item.relativePath);
      form.set('batchKey', batchKey);
      await request(`studio/projects/${encodeURIComponent(projectId)}/local-image-imports`, 'POST', form);
      done++;
    } catch (error) { failures.push(`${item.relativePath}: ${error.message}`); }
    console.log(`${done + failures.length}/${items.length} · ${failures.length} lỗi · ${item.relativePath}`);
  }
  if (failures.length) {
    console.error(`Còn ${failures.length} ảnh lỗi; chạy lại cùng lệnh để chỉ tải ảnh thiếu:\n${failures.join('\n')}`);
    process.exitCode = 1;
  }
  if (approve && !failures.length) {
    const current = await request(`studio/projects/${encodeURIComponent(projectId)}/imports`);
    const expected = new Set(items.map(item => imageKey(item.entry.code, basename(item.path))));
    const pending = current.flatMap(batch => batch.items).filter(value => value.reviewStatus === 'PENDING' && value.mediaState === 'READY' && expected.has(imageKey(value.normalizedData?.catalogCode, value.normalizedData?.fileName))).map(value => value.id);
    for (let i = 0; i < pending.length; i += 100) {
      const result = await request(`studio/projects/${encodeURIComponent(projectId)}/imports/review`, 'POST', { itemIds: pending.slice(i, i + 100), action: 'approve' });
      if (result.failed?.length) throw new Error(`Duyệt thất bại: ${JSON.stringify(result.failed.slice(0, 10))}`);
      console.log(`Đã duyệt ${Math.min(i + 100, pending.length)}/${pending.length} ảnh chờ`);
    }
    const mapping = await request(`studio/projects/${encodeURIComponent(projectId)}/production-map/resolve`, 'POST');
    const finalAssets = await request(`studio/projects/${encodeURIComponent(projectId)}/assets`);
    const finalApproved = approvedKeys(finalAssets);
    const remaining = items.filter(item => !finalApproved.has(imageKey(item.entry.code, basename(item.path))));
    console.log(`Hoàn tất: ${items.length - remaining.length}/${items.length} ảnh local đã duyệt trong ${finalAssets.length} bộ asset; liên kết mới ${mapping.linked}; tham chiếu chưa khớp ${mapping.unresolved}.`);
    if (remaining.length) { console.error(`Còn ${remaining.length} ảnh chưa duyệt:\n${remaining.map(item => item.relativePath).join('\n')}`); process.exitCode = 1; }
  } else console.log(`Đã đưa ${done} ảnh vào Review Inbox; duyệt trên Web để gắn vào cảnh/shot.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
