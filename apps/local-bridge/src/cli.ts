import { exportManifest, parseAssetDocument, safeRelativePath, sha256 } from '@film/schemas';
import chokidar from 'chokidar';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { resolve, join, relative, dirname } from 'node:path';

type Config = { apiUrl: string; root: string; projectId: string; token: string; deviceId: string };
const args = process.argv.slice(2);
const configPath = (root: string) => join(root, '.filmstudio', 'bridge.json');
async function config(root: string): Promise<Config> { return JSON.parse(await readFile(configPath(root), 'utf8')); }
async function request(c: Config, path: string, body: unknown, method = 'POST') {
  const response = await fetch(`${c.apiUrl.replace(/\/$/,'')}/v1/${path}`, { method, headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`); return data;
}
async function safeFile(root: string, path: string) {
  safeRelativePath(path);
  const absolute = resolve(root, path), canonicalRoot = await realpath(root), canonical = await realpath(absolute);
  if (relative(canonicalRoot, canonical).startsWith('..') || relative(canonicalRoot, canonical).startsWith('/')) throw new Error(`Path escapes selected root: ${path}`);
  const a = await stat(canonical); if (!a.isFile() || a.size > 50 * 1048576) throw new Error(`Invalid file: ${path}`);
  return canonical;
}
async function pair(apiUrl: string, code: string, folder: string, projectId: string) {
  const root = await realpath(folder);
  const response = await fetch(`${apiUrl.replace(/\/$/,'')}/v1/bridge/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: `Bridge ${process.platform}` }) });
  const result = await response.json(); if (!response.ok) throw new Error(result.message || 'Pairing failed');
  await mkdir(join(root, '.filmstudio'), { recursive: true, mode: 0o700 });
  await writeFile(configPath(root), JSON.stringify({ apiUrl, root, projectId, token: result.token, deviceId: result.deviceId }, null, 2), { mode: 0o600 });
  console.log(`Paired device ${result.deviceId}; configuration saved in selected folder.`);
}
async function scan(folder: string) {
  const c = await config(await realpath(folder));
  const db = new DatabaseSync(join(c.root, '.filmstudio', 'outbox.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS exports (export_id TEXT PRIMARY KEY, checksum TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const manifestFile = await safeFile(c.root, 'manifests/export-manifest.json');
  const raw = await readFile(manifestFile); const manifest = exportManifest.parse(JSON.parse(raw.toString('utf8'))); const checksum = sha256(raw);
  const existing = db.prepare('SELECT checksum,status FROM exports WHERE export_id=?').get(manifest.exportId) as {checksum:string;status:string}|undefined;
  if (existing?.status === 'done' && existing.checksum === checksum) { console.log(`Already synced ${manifest.exportId}`); return; }
  db.prepare("INSERT INTO exports(export_id,checksum,status,updated_at) VALUES(?,?,?,?) ON CONFLICT(export_id) DO UPDATE SET checksum=excluded.checksum,status=excluded.status,updated_at=excluded.updated_at").run(manifest.exportId, checksum, 'pending', new Date().toISOString());
  const groups = new Map<string, typeof manifest.items>();
  for (const item of manifest.items) { await safeFile(c.root, item.path); groups.set(item.logicalId, [...(groups.get(item.logicalId)||[]), item]); }
  const batch = await request(c, `projects/${c.projectId}/imports`, { sourceType: 'bridge', idempotencyKey: manifest.exportId });
  for (const [logicalId, entries] of groups) {
    const md = entries.find(e => /\.(md|json|ya?ml)$/i.test(e.path)); const image = entries.find(e => /\.(png|jpe?g|webp)$/i.test(e.path));
    const parsed = md ? parseAssetDocument(md.path, await readFile(await safeFile(c.root, md.path), 'utf8')) : null;
    if (parsed && parsed.id !== logicalId) throw new Error(`ID mismatch: ${logicalId}`);
    const type = (parsed?.type || entries[0]?.type || 'IMAGE').replace(/_image$/i,'').toUpperCase();
    const imported = await request(c, `imports/batches/${batch.id}/items`, { logicalId, type, name: parsed?.name || logicalId, markdown: parsed?.markdown, metadata: parsed?.data || {}, requiresBinary: !!image || !!parsed?.images && Object.keys(parsed.images).length > 0 });
    if (image) {
      const bytes = await readFile(await safeFile(c.root, image.path));
      const form = new FormData(); form.append('file', new Blob([bytes], { type: image.path.endsWith('.png') ? 'image/png' : image.path.endsWith('.webp') ? 'image/webp' : 'image/jpeg' }), image.path.split('/').pop());
      const res = await fetch(`${c.apiUrl.replace(/\/$/,'')}/v1/imports/items/${imported.id}/upload`, { method: 'POST', headers: { authorization: `Bearer ${c.token}` }, body: form });
      if (!res.ok) throw new Error(`Upload failed for ${image.path}: ${res.status}`);
    }
  }
  db.prepare('UPDATE exports SET status=?,updated_at=? WHERE export_id=?').run('done',new Date().toISOString(),manifest.exportId);
  console.log(`Synced ${manifest.exportId}: ${groups.size} items pending review.`);
}
async function main() {
  if (args[0] === 'pair' && args.length === 5) return pair(args[1]!, args[2]!, args[3]!, args[4]!);
  if (args[0] === 'scan' && args[1]) return scan(args[1]);
  if (args[0] === 'watch' && args[1]) {
    const root = await realpath(args[1]); let timer: NodeJS.Timeout | undefined;
    const trigger = () => { clearTimeout(timer); timer = setTimeout(() => { void scan(root).catch(error => console.error(error.message)); }, 1200); };
    chokidar.watch(join(root,'manifests','export-manifest.json'), { ignoreInitial: false, awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 200 } }).on('add', trigger).on('change', trigger);
    console.log(`Watching ${root}`); return;
  }
  console.error('Usage: pair <apiUrl> <code> <selectedFolder> <projectId> | scan <selectedFolder> | watch <selectedFolder>'); process.exitCode = 2;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
