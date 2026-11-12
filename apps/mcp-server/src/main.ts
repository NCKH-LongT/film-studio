import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { OAuthGateway } from './oauth.js';

const localDev = process.env.MCP_LOCAL_DEV === 'true';
const publicOrigin = process.env.MCP_PUBLIC_ORIGIN;
if (!localDev && !publicOrigin) throw new Error('Set MCP_PUBLIC_ORIGIN to the public HTTPS origin');
const apiUrl = process.env.API_URL || 'http://localhost:43181';
const studioUi = readFileSync(new URL('./studio-ui.html', import.meta.url), 'utf8');
const studioUiUri = 'ui://film-studio/project-board/v1.html';
const promptTemplates = {
  'production-script': 'production-script-sample.txt',
  'byteplus-script': 'byteplus-script-sample.txt',
  'image-prompt-catalog': 'image-prompt-catalog-sample.txt',
  'image-generation-work': 'image-generation-work-sample.md',
  'script-audit-work': 'script-audit-work-sample.md'
} as const;
const app = express(); app.use(express.json({ limit: '1mb' }), express.urlencoded({ extended: false, limit: '16kb' }));
const oauth = publicOrigin ? new OAuthGateway(publicOrigin, apiUrl, process.env.REDIS_URL || 'redis://localhost:43183') : null;
oauth?.install(app);

function serverFor(token: string) {
  const server = new McpServer({ name: 'film-studio', version: '0.1.0' }, { instructions: 'Read project state first. For flat Google Drive folders named after image prompt entries, check film_get_image_prompt_catalog. If absent, submit the full C/P/B/F prompt text with film_submit_image_prompt_catalog and ask the user to approve it in AI Studio before queuing Drive import. Then call film_queue_drive_import and poll film_get_import_status. Users approve downloaded images in Review Inbox. Submit scripts and metadata only as drafts.' });
  const authMeta = { securitySchemes: [{ type: 'oauth2', scopes: ['film:read', 'film:draft'] }] };
  async function call(path: string, method = 'GET', body?: unknown) {
    const r = await fetch(`${apiUrl}/v1/${path}`, { method, headers: { authorization: token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const raw = await r.text();
    let data: any = null;
    if (raw.trim()) {
      try { data = JSON.parse(raw); }
      catch { throw new Error(`Film Studio API returned invalid JSON (HTTP ${r.status})`); }
    }
    if (!r.ok) throw new Error(typeof data?.message === 'string' ? data.message : `Film Studio API HTTP ${r.status}`);
    return data;
  }
  const result = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
  registerAppResource(server, 'film-studio-board', studioUiUri, {}, async () => ({ contents: [{ uri: studioUiUri, mimeType: RESOURCE_MIME_TYPE, text: studioUi }] }));
  registerAppTool(server, 'film_open_studio', {
    title: 'Open Film Studio',
    description: 'Show the Film Studio project board inside an MCP Apps capable host. Optionally open one project and its current brief, progress, and review count.',
    inputSchema: { projectId: z.string().optional() },
    annotations: { readOnlyHint: true },
    _meta: { ...authMeta, ui: { resourceUri: studioUiUri } }
  }, async ({ projectId }) => {
    const allProjects = await call('projects') as Array<{ id: string; name: string; synopsis?: string; genre?: string; targetDurationMin?: number; language?: string; aspectRatio?: string }>;
    const projects = allProjects.slice(0, 30)
      .map(({ id, name, synopsis, genre, targetDurationMin, language, aspectRatio }) => ({ id, name, synopsis, genre, targetDurationMin, language, aspectRatio }));
    const selected = projectId ? allProjects.find(project => project.id === projectId) : undefined;
    if (projectId && !selected) throw new Error('Project not found or access denied');
    const state = selected ? await call(`projects/${encodeURIComponent(selected.id)}/state`) : null;
    const data = { projects, selected, state };
    return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data };
  });
  server.registerTool('film_find_projects', { description: 'Find projects accessible to this user.', inputSchema: { query: z.string().default('') }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ query }) => result((await call('projects')).filter((p: {name:string}) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0,20)));
  server.registerTool('film_get_project_state', { description: 'Read compact canonical project progress and latest approved script revisions.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/state`)));
  server.registerTool('film_get_prompt_template', { description: 'Download a complete Film Studio sample document or a ChatGPT Work instruction prompt. Returns exact UTF-8 text, filename and web download URL. Use image-generation-work to create and organize Drive images, script-audit-work to inspect the full screenplay, or a sample data file to match the import parser.', inputSchema: { kind: z.enum(['production-script', 'byteplus-script', 'image-prompt-catalog', 'image-generation-work', 'script-audit-work']) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ kind }) => {
    const fileName = promptTemplates[kind];
    const content = readFileSync(new URL(`../../web/public/templates/${fileName}`, import.meta.url), 'utf8');
    const base = publicOrigin || process.env.FRONTEND_URL || 'http://localhost:43180';
    return result({ kind, fileName, mimeType: fileName.endsWith('.md') ? 'text/markdown' : 'text/plain', text: content, downloadUrl: new URL(`/templates/${fileName}`, base).toString() });
  });
  server.registerTool('film_get_work_packet', { description: 'Read one scene with pinned asset cards and revision hash.', inputSchema: { projectId: z.string(), sceneId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, sceneId }) => result(await call(`projects/${encodeURIComponent(projectId)}/work-packet?sceneId=${encodeURIComponent(sceneId)}`)));
  server.registerTool('film_list_assets', { description: 'List approved assets and their version IDs.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result((await call(`projects/${encodeURIComponent(projectId)}/assets`)).map((a: any) => ({ id: a.id, logicalId: a.logicalId, name: a.name, type: a.type, masterVersionId: a.masterVersionId }))));
  server.registerTool('film_get_import_status', { description: 'Read import batches and review status.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/imports`)));
  server.registerTool('film_queue_drive_import', { description: 'Use this when the user gives a public Google Drive folder URL and asks to import its images into a Film Studio project. The server downloads real image files into Review Inbox; call film_get_import_status to check progress. Images become approved assets only after review in Film Studio Web.', inputSchema: { projectId: z.string().describe('Film Studio project ID from film_find_projects or film_get_project_state'), folderUrl: z.string().url().max(2048).describe('Public Google Drive folder URL, such as https://drive.google.com/drive/folders/...') }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, folderUrl }) => {
    const batch = await call(`projects/${encodeURIComponent(projectId)}/drive-imports`, 'POST', { folderUrl }) as { id: string; status: string; items?: unknown[] };
    return result({ batchId: batch.id, status: batch.status, itemCount: batch.items?.length || 0, nextStep: 'Check film_get_import_status, then review the downloaded images in Film Studio Web → Review Inbox.' });
  });
  server.registerTool('film_get_image_prompt_catalog', { description: 'List reference image prompt codes C/P/B/F and scene numbers available in this project.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => {
    const catalog = await call(`projects/${encodeURIComponent(projectId)}/image-prompts`) as { title?: string; revision?: number; entries?: { code: string; name: string; kind: string; scenes: string }[]; scenes?: { scene: string; references: string[] }[] } | null;
    return result(catalog ? { title: catalog.title, revision: catalog.revision, entries: catalog.entries?.map(({ code, name, kind, scenes }) => ({ code, name, kind, scenes })), scenes: catalog.scenes?.map(({ scene, references }) => ({ scene, references })) } : { configured: false });
  });
  server.registerTool('film_submit_image_prompt_catalog', { description: 'Submit the complete C/P/B/F reference image prompt document as a draft for human review in AI Studio. Use this before importing a flat Drive folder whose subfolders are named after prompt entries. This does not approve or import images.', inputSchema: { projectId: z.string(), text: z.string().min(1).max(150000), idempotencyKey: z.string().min(8).max(160) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, ...body }) => {
    const job = await call(`projects/${encodeURIComponent(projectId)}/image-prompts/mcp-drafts`, 'POST', body) as { id: string; status: string; result?: { title?: string; entryCount?: number; sceneCount?: number } };
    return result({ jobId: job.id, status: job.status, title: job.result?.title, entries: job.result?.entryCount, scenes: job.result?.sceneCount, nextStep: 'The user must approve this catalog in Film Studio Web → AI Studio before retrying the flat Google Drive import.' });
  });
  server.registerTool('film_compose_image_prompt', { description: 'Compose one reference or scene image prompt from the project catalog, including exact filenames and missing approved references. This does not generate or save image bytes.', inputSchema: { projectId: z.string(), code: z.string().optional(), scene: z.string().optional(), variant: z.string().optional() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/image-prompts/compose`, 'POST', body)));
  server.registerTool('film_push_asset_metadata', { description: 'Submit asset Markdown as a draft review item. Images without file bytes remain PENDING_BINARY.', inputSchema: { projectId: z.string(), logicalId: z.string(), type: z.enum(['CHARACTER','PROP','LOCATION','COSTUME']), name: z.string(), markdown: z.string(), requiresBinary: z.boolean().default(false), idempotencyKey: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async x => { const b = await call(`projects/${encodeURIComponent(x.projectId)}/imports`, 'POST', { sourceType: 'mcp', idempotencyKey: x.idempotencyKey }); return result(await call(`imports/batches/${b.id}/items`, 'POST', { logicalId: x.logicalId, type: x.type, name: x.name, markdown: x.markdown, requiresBinary: x.requiresBinary })); });
  server.registerTool('film_submit_film_plan', {
    description: 'Send a structured film story and scene outline as a reviewable draft. The user approves it in Film Studio Web; this tool never creates approved scenes.',
    inputSchema: {
      projectId: z.string(), idempotencyKey: z.string().min(8),
      plan: z.object({
        title: z.string().min(1).max(120), logline: z.string().min(1).max(500), synopsis: z.string().min(1).max(5000),
        episodes: z.array(z.object({ title: z.string().min(1).max(120), scenes: z.array(z.object({ title: z.string().min(1).max(120), action: z.string().min(1).max(3000), dialogue: z.string().max(2000) })).min(1).max(12) })).min(1).max(3)
      })
    },
    annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta
  }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/mcp/plans`, 'POST', body)));
  server.registerTool('film_submit_byteplus_script', {
    description: 'Submit BytePlus-style plain-text screenplay as a draft. Optional explicit shot blocks use Shot n-m-xx | mm:ss-mm:ss, Image:, Motion:, Refs: exact.png | other.png; they are preserved for review and per-shot media mapping. A reviewer must approve it in Film Studio Web.',
    inputSchema: { projectId: z.string(), idempotencyKey: z.string().min(8), text: z.string().min(1).max(100000) },
    annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta
  }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/ai/scripts/byteplus`, 'POST', body)));
  server.registerTool('film_start_work_session', { description: 'Start a scoped scene revision session.', inputSchema: { projectId: z.string(), sceneId: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, sceneId }) => result(await call(`projects/${encodeURIComponent(projectId)}/work-sessions`, 'POST', { sceneId })));
  server.registerTool('film_submit_script_patch', { description: 'Submit a scene patch for review. Does not change approved script.', inputSchema: { workSessionId: z.string(), baseRevision: z.string(), summary: z.string(), idempotencyKey: z.string(), patch: z.array(z.object({ op: z.enum(['add','replace','remove']), path: z.string(), value: z.unknown().optional() })) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ workSessionId, ...body }) => result(await call(`work-sessions/${encodeURIComponent(workSessionId)}/patches`, 'POST', body)));
  return server;
}

app.post('/mcp', async (req, res) => {
  const origin = req.header('origin'); if (localDev && origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.status(403).json({ error: 'Origin not allowed' }); return; }
  const header = req.header('authorization');
  const token = localDev ? header : await oauth!.bearer(header);
  if (!token?.startsWith('Bearer ')) {
    if (oauth) res.set('WWW-Authenticate', `Bearer resource_metadata="${oauth.origin}/.well-known/oauth-protected-resource", scope="film:read film:draft"`);
    res.status(401).json({ error: 'Bearer token required' }); return;
  }
  const server = serverFor(token); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.once('close', () => { void server.close(); });
  try { await server.connect(transport); await transport.handleRequest(req, res, req.body); } catch (error) { if (!res.headersSent) res.status(500).json({ error: error instanceof Error ? error.message : 'MCP error' }); }
});
app.get('/mcp', async (req, res) => {
  if ((localDev && req.header('authorization')?.startsWith('Bearer ')) || (oauth && await oauth.bearer(req.header('authorization')))) { res.set('Allow', 'POST'); res.status(405).end(); return; }
  if (oauth) res.set('WWW-Authenticate', `Bearer resource_metadata="${oauth.origin}/.well-known/oauth-protected-resource", scope="film:read film:draft"`);
  res.status(401).json({ error: 'Use OAuth and POST /mcp' });
});
app.get('/health', async (_req,res) => {
  const ok = localDev || await oauth!.healthy();
  res.status(ok ? 200 : 503).json({ ok, mode: localDev ? 'local-dev' : 'oauth' });
});
app.listen(Number(process.env.MCP_PORT || 43184), localDev ? '127.0.0.1' : '0.0.0.0');
