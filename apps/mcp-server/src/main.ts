import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

if (process.env.MCP_LOCAL_DEV !== 'true') throw new Error('MCP gateway disabled. Set MCP_LOCAL_DEV=true for loopback development only.');
const apiUrl = process.env.API_URL || 'http://localhost:43181';
const app = express(); app.use(express.json({ limit: '1mb' }));

function serverFor(token: string) {
  const server = new McpServer({ name: 'film-studio', version: '0.1.0' }, { instructions: 'Read the current Film Studio project state before proposing changes. Submit only drafts. Users review and approve in Film Studio Web.' });
  async function call(path: string, method = 'GET', body?: unknown) {
    const r = await fetch(`${apiUrl}/v1/${path}`, { method, headers: { authorization: token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json(); if (!r.ok) throw new Error(data.message || `API ${r.status}`); return data;
  }
  const result = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
  server.registerTool('film_find_projects', { description: 'Find projects accessible to this user.', inputSchema: { query: z.string().default('') }, annotations: { readOnlyHint: true } }, async ({ query }) => result((await call('projects')).filter((p: {name:string}) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0,20)));
  server.registerTool('film_get_project_state', { description: 'Read compact canonical project progress and latest approved script revisions.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true } }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/state`)));
  server.registerTool('film_get_work_packet', { description: 'Read one scene with pinned asset cards and revision hash.', inputSchema: { projectId: z.string(), sceneId: z.string() }, annotations: { readOnlyHint: true } }, async ({ projectId, sceneId }) => result(await call(`projects/${encodeURIComponent(projectId)}/work-packet?sceneId=${encodeURIComponent(sceneId)}`)));
  server.registerTool('film_list_assets', { description: 'List approved assets and their version IDs.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true } }, async ({ projectId }) => result((await call(`projects/${encodeURIComponent(projectId)}/assets`)).map((a: any) => ({ id: a.id, logicalId: a.logicalId, name: a.name, type: a.type, masterVersionId: a.masterVersionId }))));
  server.registerTool('film_get_import_status', { description: 'Read import batches and review status.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true } }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/imports`)));
  server.registerTool('film_push_asset_metadata', { description: 'Submit asset Markdown as a draft review item. Images without file bytes remain PENDING_BINARY.', inputSchema: { projectId: z.string(), logicalId: z.string(), type: z.enum(['CHARACTER','PROP','LOCATION','COSTUME']), name: z.string(), markdown: z.string(), requiresBinary: z.boolean().default(false), idempotencyKey: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false } }, async x => { const b = await call(`projects/${encodeURIComponent(x.projectId)}/imports`, 'POST', { sourceType: 'mcp', idempotencyKey: x.idempotencyKey }); return result(await call(`imports/batches/${b.id}/items`, 'POST', { logicalId: x.logicalId, type: x.type, name: x.name, markdown: x.markdown, requiresBinary: x.requiresBinary })); });
  server.registerTool('film_start_work_session', { description: 'Start a scoped scene revision session.', inputSchema: { projectId: z.string(), sceneId: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false } }, async ({ projectId, sceneId }) => result(await call(`projects/${encodeURIComponent(projectId)}/work-sessions`, 'POST', { sceneId })));
  server.registerTool('film_submit_script_patch', { description: 'Submit a scene patch for review. Does not change approved script.', inputSchema: { workSessionId: z.string(), baseRevision: z.string(), summary: z.string(), idempotencyKey: z.string(), patch: z.array(z.object({ op: z.enum(['add','replace','remove']), path: z.string(), value: z.unknown().optional() })) }, annotations: { readOnlyHint: false, destructiveHint: false } }, async ({ workSessionId, ...body }) => result(await call(`work-sessions/${encodeURIComponent(workSessionId)}/patches`, 'POST', body)));
  return server;
}

app.post('/mcp', async (req, res) => {
  const origin = req.header('origin'); if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.status(403).json({ error: 'Origin not allowed' }); return; }
  const token = req.header('authorization'); if (!token?.startsWith('Bearer ')) { res.status(401).json({ error: 'Bearer token required' }); return; }
  const server = serverFor(token); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  try { await server.connect(transport); await transport.handleRequest(req, res, req.body); } catch (error) { if (!res.headersSent) res.status(500).json({ error: error instanceof Error ? error.message : 'MCP error' }); } finally { res.on('close', () => { void server.close(); }); }
});
app.get('/health', (_req,res) => res.json({ ok: true, mode: 'local-dev' }));
app.listen(Number(process.env.MCP_PORT || 43184), '127.0.0.1');
