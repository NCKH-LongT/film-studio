import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { OAuthGateway } from './oauth.js';
import { seedanceMiniModel, seedanceMiniRequest, type SeedanceMiniPack } from './seedance-mini.js';

const localDev = process.env.MCP_LOCAL_DEV === 'true';
const publicOrigin = process.env.MCP_PUBLIC_ORIGIN;
if (!localDev && !publicOrigin) throw new Error('Set MCP_PUBLIC_ORIGIN to the public HTTPS origin');
const apiUrl = process.env.API_URL || 'http://localhost:43181';
const webOrigin = process.env.FRONTEND_URL || publicOrigin || 'http://localhost:43180';
const projectWebUrl = (projectId: string, tab?: string) => {
  const url = new URL(`/projects/${encodeURIComponent(projectId)}`, webOrigin);
  if (tab) url.searchParams.set('tab', tab);
  return url.toString();
};
const projectWebLinks = (projectId: string) => ({
  overview: projectWebUrl(projectId),
  reviewInbox: projectWebUrl(projectId, 'imports'),
  assets: projectWebUrl(projectId, 'assets'),
  script: projectWebUrl(projectId, 'script'),
  ai: projectWebUrl(projectId, 'ai'),
  jobs: projectWebUrl(projectId, 'jobs'),
  timeline: new URL(`/projects/${encodeURIComponent(projectId)}/timeline`, webOrigin).toString()
});
const withProjectWebUrl = <T extends { id?: string; projectId?: string }>(data: T) => ({ ...data, webUrl: projectWebUrl(data.projectId || data.id || '') });
const studioUi = readFileSync(new URL('./studio-ui.html', import.meta.url), 'utf8');
const studioUiUri = 'ui://film-studio/project-board/v1.html';
const promptTemplates = {
  'production-script': 'production-script-sample.txt',
  'byteplus-script': 'byteplus-script-sample.txt',
  'image-prompt-catalog': 'image-prompt-catalog-sample.txt',
  'image-generation-work': 'image-generation-work-sample.md',
  'script-audit-work': 'script-audit-work-sample.md',
  'zip-import-ai-prompt': 'zip-import-ai-prompt.md'
} as const;
const app = express(); app.use(express.json({ limit: '6mb' }), express.urlencoded({ extended: false, limit: '16kb' }));
const oauth = publicOrigin ? new OAuthGateway(publicOrigin, apiUrl, process.env.REDIS_URL || 'redis://localhost:43183') : null;
oauth?.install(app);
let uploadRedis: Redis | null = null;
const uploads = () => uploadRedis ||= new Redis(process.env.REDIS_URL || 'redis://localhost:43183', { maxRetriesPerRequest: 2 });
const uploadKey = (id: string, kind: 'meta' | 'chunks') => `film:mcp:image-upload:${kind}:${id}`;

function publicAddress(address: string) {
  const ip = address.toLowerCase();
  if (isIP(ip) === 4) {
    const a = Number(ip.split('.')[0]), b = Number(ip.split('.')[1]);
    return !(a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a >= 224);
  }
  if (ip.startsWith('::ffff:')) return publicAddress(ip.slice(7));
  return isIP(ip) === 6 && !/^(::|::1$|f[cd]|fe[89ab])/i.test(ip);
}
async function downloadWorkFile(rawUrl: string) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== 'https:' || url.port && url.port !== '443' || url.username || url.password || isIP(url.hostname)) throw new Error('File URL must use a public HTTPS hostname');
    const addresses = await lookup(url.hostname, { all: true });
    if (!addresses.length || addresses.some(value => !publicAddress(value.address))) throw new Error('File URL resolves to a private address');
    const pinned = addresses[0]!;
    const outcome = await new Promise<{ bytes?: Buffer; redirect?: string }>((resolve, reject) => {
      const request = httpsRequest(url, { signal: AbortSignal.timeout(45_000), lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family) }, response => {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location) reject(new Error('File redirect has no location'));
          else resolve({ redirect: location });
          return;
        }
        if (status !== 200) { response.resume(); reject(new Error(`ChatGPT file download failed (HTTP ${status})`)); return; }
        const limit = 50 * 1048576;
        if (Number(response.headers['content-length'] || 0) > limit) { response.destroy(); reject(new Error('Image exceeds 50 MB')); return; }
        const chunks: Buffer[] = []; let total = 0;
        response.on('data', (chunk: Buffer) => { total += chunk.length; if (total > limit) { response.destroy(); reject(new Error('Image exceeds 50 MB')); } else chunks.push(chunk); });
        response.on('end', () => resolve({ bytes: Buffer.concat(chunks) }));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.end();
    });
    if (outcome.redirect) { url = new URL(outcome.redirect, url); continue; }
    if (outcome.bytes) return outcome.bytes;
  }
  throw new Error('Too many file redirects');
}

function serverFor(token: string, scope: string) {
  const reviewer = scope.split(' ').includes('film:review');
  const server = new McpServer({ name: 'film-studio', version: '0.2.1' }, { instructions: 'Film Studio guide: call film_get_help when users ask how to use this plugin. Start with film_find_projects and film_get_project_state. Read approved script/assets before editing; submit scripts, image catalogs and images as drafts, then ask the user to approve them in Film Studio Web or an authorized review client. Use film_list_assets to discover approved asset IDs. To reuse an album across dashboards, call film_share_asset only on an explicit request, then film_import_shared_asset for each target project; film_list_shared_assets discovers published albums. Sharing exposes the album to all Film Studio users. For public Drive folders call film_queue_drive_import, then film_get_import_status. Never claim an upload succeeded without a successful tool result. For portrait image prompts use film_compose_seedance_portrait_prompt; ChatGPT uploads do not guarantee provider acceptance. For complete asset albums read film_get_asset_regeneration_plan and use exact replacement IDs. For a full script rebuild read film_get_asset_catalog and film_get_script_transfer; preview episode reset/import with autoMapAssets enabled before applying. Exact approved file names, logical asset IDs and character names can map automatically; report unresolved or ambiguous image names. Delete episodes only when the user explicitly requests it and has reviewed the reset preview.' });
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
  async function callImage(path: string, body: Record<string, string>, bytes: Buffer) {
    const form = new FormData();
    for (const [key, value] of Object.entries(body)) form.set(key, value);
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'generated.png');
    const response = await fetch(`${apiUrl}/v1/${path}`, { method: 'POST', headers: { authorization: token }, body: form, signal: AbortSignal.timeout(90_000) });
    const data = await response.json().catch(() => ({})) as { message?: string };
    if (!response.ok) throw new Error(data.message || `Film Studio API HTTP ${response.status}`);
    return data;
  }
  const result = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
  const reviewMeta = { securitySchemes: [{ type: 'oauth2', scopes: ['film:read', 'film:draft', 'film:review'] }] };
  registerAppResource(server, 'film-studio-board', studioUiUri, {}, async () => ({ contents: [{ uri: studioUiUri, mimeType: RESOURCE_MIME_TYPE, text: studioUi }] }));
  server.registerTool('film_get_help', { description: 'Read a concise Film Studio usage guide, including how to submit scripts, import Drive images, regenerate assets and approve drafts in the web UI. Use when the user asks how to operate the plugin.', inputSchema: {}, annotations: { readOnlyHint: true }, _meta: authMeta }, async () => result({ web: publicOrigin || 'Film Studio Web', steps: [
    'Find the project with film_find_projects, then read film_get_project_state. Use film_get_project_web_links to give the user a browser link for the project or a review tab.',
    'Before asking for paid image or video generation, call film_get_generation_pricing for the current Film Studio token tariff and provider reference examples. Use film_get_generation_cost_stats to review recorded usage.',
    'For Wan video, call film_get_wan_video_settings to see the connected account model, region and key status. Only the account owner can set its own key. Never echo a key in a tool result or project content.',
    'Submit screenplay with film_submit_byteplus_script or image catalog with film_submit_image_prompt_catalog. These are drafts; approve in Web → AI Studio, then Review Inbox.',
    'For public Drive images call film_queue_drive_import, poll film_get_import_status and approve images in Web → Review Inbox.',
    'For generated PNGs call film_upload_generated_image with the actual file; for replacement albums read film_get_asset_regeneration_plan, then call film_upload_asset_replacement for each version ID.',
    'Generated images remain drafts until the authorized reviewer examines them. A film:review connection can call film_review_generated_content for a ready AI candidate, then film_review_import_image for the exact pending Inbox item. Read film_get_asset_catalog to verify the approved version.',
    'For each Seedance 2.0 Mini shot, call film_prepare_shot_seedance_mini to inspect the composed prompt, approved image version IDs and missing prerequisites. After the account owner confirms the paid call, use film_generate_shot_seedance_mini with the same projectId and shotId, selected imageVersionIds and expectedScriptVersionId.',
    'Use film_get_episode_work or film_get_shot_work before film_sync_scene_shots. Revision conflicts require rereading the project.',
    'To share approved character, prop or location albums across dashboards, use film_list_assets for the source asset ID, film_share_asset to publish it to the shared library, film_list_shared_assets to find the shared item ID, then film_import_shared_asset with the target project ID. Sharing is visible to all Film Studio users; ask the user before publishing. A missing stored image causes a clear error and is never reported as shared or imported.',
    'For a full rebuild, read film_get_asset_catalog and film_get_script_transfer, preview deletion with film_preview_episode_reset, then use film_delete_episodes only after the user reviews the effects. Import new episodes/shots with film_preview_episode_import and film_import_episodes. With autoMapAssets enabled, use exact approved referenceFileNames, assetIds or character names in scene/shot content; inspect assetMapping.unresolved before applying. For existing shots without asset links, use film_preview_asset_mapping then film_map_script_assets with the returned currentRevision. Explicit version IDs take priority.',
    'In ChatGPT Work select the Film Studio plugin with @. If new tools do not appear after a deploy, refresh the plugin in its detail settings and start a new conversation.'
  ], approval: reviewer ? 'An authorized review client can approve images, episode scripts and takes after a human examines the preview. API reviewer permissions still apply.' : 'This connection cannot approve assets or takes. Episode deletion requires workspace owner permission and an explicit user request after preview. Review imported scripts in Film Studio Web.' }));
  server.registerTool('film_get_generation_pricing', { description: 'Read Film Studio token charges and BytePlus reference prices for Seedream images and Seedance videos before paid generation. No provider request is made.', inputSchema: { durationSec: z.number().int().min(4).max(30).default(5) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ durationSec }) => {
    const pricing = await call('token-pricing') as { vndPer1000: number; seedreamPerImage: number; seedancePerSecond: number; updatedAt: string | null };
    return result({
      sourceCheckedAt: '2026-11-17',
      sourceUrl: 'https://docs.byteplus.com/en/docs/modelark/model-pricing',
      seedream: { provider: 'BytePlus ModelArk', model: 'dola-seedream-5-0-flash-260915', usdPerSuccessfulOutputImage: 0.018, inputImageUsd: 0, unit: 'USD/image' },
      seedance: {
        provider: 'BytePlus ModelArk',
        pricingBasis: 'Actual provider charge depends on output tokens, model, resolution and request options. The following are published examples for one 5-second 16:9 video without video input, not fixed per-second rates.',
        exampleUsdPerFiveSecondVideo: [
          { model: 'dreamina-seedance-2-5-260628', byResolution: { '480p': 0.514, '720p': 1.156, '1080p': 2.843 } },
          { model: 'dreamina-seedance-2-0-260128', byResolution: { '480p': 0.35, '720p': 0.76, '1080p': 1.87, '4k': 3.89 } },
          { model: 'dreamina-seedance-2-0-fast-260128', byResolution: { '480p': 0.28, '720p': 0.60 } },
          { model: 'dreamina-seedance-2-0-mini-260615', byResolution: { '480p': 0.18, '720p': 0.38 } }
        ],
        otherSupportedModels: ['seedance-1-0-pro-250528', 'seedance-1-0-pro-fast-251015'],
        otherModelsNote: 'See the provider calculator for a model-specific estimate.'
      },
      toolCoverage: [
        { tools: ['film_generate_image', 'film_generate_character_images'], provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', pricing: 'seedream' },
        { tools: ['film_generate_shot_video', 'film_generate_shot_seedance_mini', 'film_create_video'], provider: 'seedance', pricing: 'seedance' },
        { tools: ['film_generate_shot_video', 'film_create_video'], provider: 'viggle', pricing: 'unknown; check the Viggle account quote before submitting' },
        { tools: ['film_generate_shot_video', 'film_create_video'], provider: 'kling', pricing: 'unknown; check the Kling account quote before submitting' },
        { tools: ['film_generate_shot_video', 'film_create_video'], provider: 'wan', pricing: 'unknown; check the Alibaba Model Studio account quote before submitting' },
        { tools: ['film_generate_image', 'film_generate_shot_video'], provider: 'mock', pricing: 'no external model charge' }
      ],
      filmStudioTokens: {
        updatedAt: pricing.updatedAt,
        vndPer1000Tokens: pricing.vndPer1000,
        seedreamPerImage: pricing.seedreamPerImage,
        seedancePerSecond: pricing.seedancePerSecond,
        exampleVideoDurationSec: durationSec,
        exampleVideoTokens: Math.ceil(durationSec * pricing.seedancePerSecond),
        note: 'Film Studio tokens are an administrator-configured charge, separate from the provider USD list price. A zero value may mean pricing has not been configured.'
      }
    });
  });
  server.registerTool('film_get_generation_cost_stats', { description: 'Read recorded image/video generation job counts and Film Studio token charges by provider, model and status. Optionally scope to a project the connected user may view. Missing provider actual USD charges remain null.', inputSchema: { projectId: z.string().min(1).optional() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`generation-costs${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`)));
  server.registerTool('film_get_wan_video_settings', { description: 'Read the connected user’s Wan image-to-video model, region, credential source, key configured status and supported model catalog. Never returns the API key. Film rendering assembles approved takes with FFmpeg; Wan creates shot takes.', inputSchema: {}, annotations: { readOnlyHint: true }, _meta: authMeta }, async () => result(await call('me/wan-video-settings')));
  server.registerTool('film_set_wan_video_settings', { description: 'Select the Wan model and key source for future shot take jobs. Regular users must use a personal key; only admins may select the system key. This does not call Wan or incur charges.', inputSchema: { model: z.string(), region: z.enum(['intl', 'china']), keySource: z.enum(['personal', 'system']) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async body => result(await call('me/wan-video-settings', 'PUT', body)));
  server.registerTool('film_set_wan_api_key', { description: 'Store or replace the connected user’s own Wan API key, encrypted on the Film Studio server. The key is never returned. Use only when the account owner explicitly provides the key to this MCP client; entering it on Film Studio Web avoids sharing it with the AI host.', inputSchema: { apiKey: z.string().min(8).max(12000) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ apiKey }) => result(await call('me/provider-keys/wan', 'PUT', { value: apiKey })));
  server.registerTool('film_delete_wan_api_key', { description: 'Delete the connected user’s personal Wan API key. Existing submitted jobs may fail if they still need the key to poll.', inputSchema: {}, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: authMeta }, async () => result(await call('me/provider-keys/wan', 'DELETE')));
  registerAppTool(server, 'film_open_studio', {
    title: 'Open Film Studio',
    description: 'Show the Film Studio project board inside an MCP Apps capable host. Optionally open one project and its current brief, progress, and review count.',
    inputSchema: { projectId: z.string().optional() },
    annotations: { readOnlyHint: true },
    _meta: { ...authMeta, ui: { resourceUri: studioUiUri } }
  }, async ({ projectId }) => {
    const allProjects = await call('projects') as Array<{ id: string; name: string; synopsis?: string; genre?: string; targetDurationMin?: number; language?: string; aspectRatio?: string }>;
    const projects = allProjects.slice(0, 30)
      .map(({ id, name, synopsis, genre, targetDurationMin, language, aspectRatio }) => ({ id, name, synopsis, genre, targetDurationMin, language, aspectRatio, webUrl: projectWebUrl(id) }));
    const selected = projectId ? allProjects.find(project => project.id === projectId) : undefined;
    if (projectId && !selected) throw new Error('Project not found or access denied');
    const state = selected ? await call(`projects/${encodeURIComponent(selected.id)}/state`) : null;
    const data = { projects, selected: selected ? withProjectWebUrl(selected) : null, state, webLinks: selected ? projectWebLinks(selected.id) : null };
    return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data };
  });
  server.registerTool('film_find_projects', { description: 'Find projects accessible to this user. Each project includes webUrl to open it in a browser.', inputSchema: { query: z.string().default('') }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ query }) => result((await call('projects')).filter((p: {name:string}) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0,20).map((p: {id:string}) => withProjectWebUrl(p))));
  server.registerTool('film_get_project_web_links', { description: 'Get browser URLs for an accessible Film Studio project: overview, Review Inbox, assets, script, AI Studio, jobs and timeline. The browser user must sign in and have project access.', inputSchema: { projectId: z.string().min(1) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => {
    const project = await call(`projects/${encodeURIComponent(projectId)}`) as { id: string; name: string };
    return result({ projectId: project.id, name: project.name, webUrl: projectWebUrl(project.id), links: projectWebLinks(project.id) });
  });
  server.registerTool('film_get_account', { description: 'List the connected Film Studio account and its workspaces. Use a workspace ID when creating a project.', inputSchema: {}, annotations: { readOnlyHint: true }, _meta: authMeta }, async () => result(await call('auth/me')));
  server.registerTool('film_create_project', { description: 'Create a Film Studio project. Plan workers may pass brief/sourcePlanId/idempotencyKey to bind a project durably; interactive callers may pass workspaceId and synopsis.', inputSchema: { workspaceId: z.string().uuid().optional(), name: z.string().min(1).max(180), brief: z.string().max(12000).optional(), sourcePlanId: z.string().min(1).max(160).optional(), idempotencyKey: z.string().min(8).max(160).optional(), synopsis: z.string().max(5000).optional(), genre: z.string().max(120).optional(), targetDurationMin: z.number().int().min(1).max(600).optional(), audience: z.string().max(120).optional(), visualStyle: z.string().max(500).optional(), language: z.string().min(2).max(10).optional(), aspectRatio: z.enum(['16:9', '9:16']).optional() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async body => {
    if (body.sourcePlanId || body.idempotencyKey || body.brief !== undefined) {
      if (!body.sourcePlanId || !body.idempotencyKey || body.brief === undefined) throw new Error('Plan creation requires brief, sourcePlanId and idempotencyKey');
      return result(withProjectWebUrl(await call('external-plans/projects', 'POST', { name: body.name, brief: body.brief, sourcePlanId: body.sourcePlanId, idempotencyKey: body.idempotencyKey })));
    }
    if (!body.workspaceId) throw new Error('workspaceId is required for interactive project creation');
    return result(withProjectWebUrl(await call('projects', 'POST', body)));
  });
  server.registerTool('film_get_project', { description: 'Get the project brief, episode list and browser webUrl.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(withProjectWebUrl(await call(`projects/${encodeURIComponent(projectId)}`))));
  server.registerTool('film_update_project', { description: 'Update project metadata. Plan workers use sourcePlanId/sourceRevision/idempotencyKey and receive a durable receipt.', inputSchema: { projectId: z.string(), name: z.string().min(1).max(180).optional(), brief: z.string().max(12000).optional(), scope: z.object({ episode: z.unknown(), shot_group: z.unknown(), shot: z.unknown() }).optional(), sourcePlanId: z.string().min(1).max(160).optional(), sourceRevision: z.number().int().nonnegative().optional(), idempotencyKey: z.string().min(8).max(160).optional(), changes: z.object({ name: z.string().min(1).max(120).optional(), synopsis: z.string().max(5000).optional(), genre: z.string().max(120).optional(), targetDurationMin: z.number().int().min(1).max(600).optional(), audience: z.string().max(120).optional(), visualStyle: z.string().max(500).optional(), language: z.string().min(2).max(10).optional(), aspectRatio: z.enum(['16:9', '9:16']).optional() }).optional() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, changes, ...body }) => {
    if (body.sourcePlanId || body.idempotencyKey) {
      if (!body.sourcePlanId || !body.idempotencyKey || body.sourceRevision === undefined || !body.scope || !body.name || body.brief === undefined) throw new Error('Plan update requires name, brief, scope, sourcePlanId, sourceRevision and idempotencyKey');
      return result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/update`, 'POST', body));
    }
    if (!changes) throw new Error('changes is required for interactive project update');
    return result(await call(`projects/${encodeURIComponent(projectId)}`, 'PATCH', changes));
  });
  server.registerTool('film_sync_plan_artifact', { description: 'Store an immutable, source-linked plan handoff as a draft for review. Arbitrary content is preserved verbatim and never parsed as screenplay.', inputSchema: { projectId: z.string(), sourcePlanId: z.string().min(1).max(160), sourceJobId: z.string().min(1).max(160), sourceRunId: z.string().min(1).max(160), inputRevision: z.number().int().nonnegative(), kind: z.enum(['brief','story','script','shots','characters','environment','package','takes','edit','music','master']), content: z.string().max(1000000), internalReview: z.enum(['approved','auto_passed']), idempotencyKey: z.string().min(8).max(160) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, ...body }) => result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/artifacts`, 'POST', body)));
  server.registerTool('film_get_project_state', { description: 'Read compact canonical project progress and latest approved script revisions.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/state`)));
  server.registerTool('film_get_prompt_template', { description: 'Download a complete Film Studio sample document or a ChatGPT Work instruction prompt. Returns exact UTF-8 text, filename and web download URL. Use image-generation-work to create and organize Drive images, script-audit-work to inspect the full screenplay, zip-import-ai-prompt to prepare a ZIP package, or a sample data file to match the import parser.', inputSchema: { kind: z.enum(['production-script', 'byteplus-script', 'image-prompt-catalog', 'image-generation-work', 'script-audit-work', 'zip-import-ai-prompt']) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ kind }) => {
    const fileName = promptTemplates[kind];
    const content = readFileSync(new URL(`../../web/public/templates/${fileName}`, import.meta.url), 'utf8');
    const base = publicOrigin || process.env.FRONTEND_URL || 'http://localhost:43180';
    return result({ kind, fileName, mimeType: fileName.endsWith('.md') ? 'text/markdown' : 'text/plain', text: content, downloadUrl: new URL(`/templates/${fileName}`, base).toString() });
  });
  server.registerTool('film_get_work_packet', { description: 'Read one scene with pinned asset cards and revision hash.', inputSchema: { projectId: z.string(), sceneId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, sceneId }) => result(await call(`projects/${encodeURIComponent(projectId)}/work-packet?sceneId=${encodeURIComponent(sceneId)}`)));
  server.registerTool('film_get_episode_work', { description: 'Read one episode, its scenes, scene revisions, all shots and pinned scene/shot asset versions before writing shots.', inputSchema: { projectId: z.string(), episodeId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, episodeId }) => result(await call(`projects/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(episodeId)}/work`)));
  server.registerTool('film_get_shot_work', { description: 'Read one shot, its current content, scene and shot asset versions, and take history.', inputSchema: { shotId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ shotId }) => result(await call(`shots/${encodeURIComponent(shotId)}/work`)));
  server.registerTool('film_sync_scene_shots', { description: 'Create or revise shots in one scene. Read film_get_episode_work first and pass the scene expectedRevision. mode append only adds shots; mode sync updates named shots and removes omitted shots only if they have no video/job. Passing an empty shots list in sync mode removes all eligible shots. Asset version IDs must be approved images in the same project. This changes the working draft; a human must approve a new script version in Film Studio Web.', inputSchema: { sceneId: z.string(), expectedRevision: z.number().int().positive(), mode: z.enum(['append', 'sync']), shots: z.array(z.object({ stableId: z.string(), order: z.number().int().nonnegative(), content: z.record(z.string(), z.unknown()), assets: z.array(z.object({ versionId: z.string(), role: z.string() })).default([]) })).max(100) }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: authMeta }, async ({ sceneId, ...body }) => result(await call(`scenes/${encodeURIComponent(sceneId)}/shots/sync`, 'PUT', body)));
  server.registerTool('film_list_assets', { description: 'List approved assets in one accessible project, with current stored version IDs for sharing or script references. Paginate with offset and limit. A version ID in the database does not guarantee the underlying image still exists; share/import verifies stored files.', inputSchema: { projectId: z.string(), type: z.enum(['CHARACTER', 'PROP', 'LOCATION', 'COSTUME', 'IMAGE', 'AUDIO', 'VIDEO']).optional(), query: z.string().max(80).default(''), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(50) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, type, query, offset, limit }) => {
    const all = await call(`projects/${encodeURIComponent(projectId)}/assets`) as Array<{ id: string; logicalId: string; name: string; type: string; description: string; masterVersionId: string | null; versions: Array<{ id: string; versionNo: number; storageKey: string | null }> }>;
    const matched = all.filter(asset => (!type || asset.type === type) && (!query || `${asset.name} ${asset.logicalId}`.toLowerCase().includes(query.toLowerCase())));
    return result({ projectId, total: matched.length, offset, nextOffset: offset + limit < matched.length ? offset + limit : null, assets: matched.slice(offset, offset + limit).map(asset => ({ id: asset.id, logicalId: asset.logicalId, name: asset.name, type: asset.type, description: asset.description, masterVersionId: asset.masterVersionId, versionIds: asset.versions.filter(version => !!version.storageKey).map(version => version.id) })) });
  });
  server.registerTool('film_list_shared_assets', { description: 'Find albums published to the shared Film Studio library by any user. Returns shared item IDs for film_import_shared_asset. Published items are visible to all Film Studio accounts.', inputSchema: { kind: z.enum(['CHARACTER', 'PROP', 'LOCATION']).optional(), query: z.string().max(80).default('') }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ kind, query }) => result(await call(`shared-library?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(query ? { q: query } : {}) })}`)));
  server.registerTool('film_share_asset', { description: 'Publish one approved character, prop or location album from a project to the shared library visible to ALL Film Studio users. Use only when the user explicitly asks to share it. Copies current image files, checks missing source images, and returns a shared item ID. Repeated calls reuse or repair the published copy.', inputSchema: { projectId: z.string(), assetId: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, assetId }) => result(await call(`projects/${encodeURIComponent(projectId)}/shared-library/assets/${encodeURIComponent(assetId)}`, 'POST')));
  server.registerTool('film_import_shared_asset', { description: 'Copy a published album into an accessible target project/dashboard. Use sharedItemId from film_share_asset or film_list_shared_assets. Checks missing library files, counts project storage quota and restores missing copied image objects on repeat import. Returns target asset ID.', inputSchema: { targetProjectId: z.string(), sharedItemId: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ targetProjectId, sharedItemId }) => result(await call(`projects/${encodeURIComponent(targetProjectId)}/shared-library/import/${encodeURIComponent(sharedItemId)}`, 'POST')));
  server.registerTool('film_get_asset_catalog', { description: 'Read all approved character, prop and location assets in a film, including descriptions, image slots, exact version IDs and episode metadata. Use these IDs in film_import_episodes to reuse existing assets.', inputSchema: { projectId: z.string(), assetId: z.string().optional() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, assetId }) => {
    const catalog = await call(`projects/${encodeURIComponent(projectId)}/asset-catalog`) as { assets: { id: string }[] };
    return result(assetId ? { ...catalog, assets: catalog.assets.filter(asset => asset.id === assetId) } : catalog);
  });
  server.registerTool('film_get_script_transfer', { description: 'Export the current editable script JSON with a baseRevision and pinned asset version IDs. Read this before replacing episodes or importing new scenes and shots.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-transfer`)));
  server.registerTool('film_preview_asset_mapping', { description: 'Preview automatic image mapping for existing scenes and shots in one project. Uses only approved image filenames, logical IDs, exact character and location names, and scene inheritance. Returns currentRevision, counts and unresolved or ambiguous names. Read this before film_map_script_assets.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-assets/preview`)));
  server.registerTool('film_map_script_assets', { description: 'Pin matched approved image versions to existing scenes and shots without resending script JSON. Requires expectedRevision from film_preview_asset_mapping. Does not overwrite existing nonempty links or approve scripts; report the returned unresolved names and ask the user to review Script Studio after mapping.', inputSchema: { projectId: z.string(), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, expectedRevision }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-assets/map`, 'POST', { expectedRevision })));
  server.registerTool('film_preview_episode_reset', { description: 'Preview all episodes, shots, takes, timelines and jobs that would be removed. Requires workspace owner permission. Read this and show the user the result before film_delete_episodes.', inputSchema: { projectId: z.string(), episodeIds: z.array(z.string()).optional() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, episodeIds }) => result(await call(`projects/${encodeURIComponent(projectId)}/episodes/reset-preview`, 'POST', episodeIds ? { episodeIds } : {})));
  server.registerTool('film_delete_episodes', { description: 'Permanently delete selected or all episodes and dependent shots, takes, timelines and job history while preserving the film asset library. Requires workspace owner permission, exact projectName and revision returned by film_preview_episode_reset. Only call after the user explicitly asks to delete episodes and has seen the preview.', inputSchema: { projectId: z.string(), projectName: z.string(), revision: z.string(), episodeIds: z.array(z.string()).optional() }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: authMeta }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/episodes/reset`, 'POST', body)));
  server.registerTool('film_preview_episode_import', { description: 'Validate a script transfer document and preview episode/scene/shot changes plus automatic links to approved image assets. First read film_get_script_transfer for baseRevision and film_get_asset_catalog. Put exact image filenames in content.referenceFileNames, logical IDs in content.assetIds, or character names in content.characters. With autoMapAssets true, scenes match these hints and shots match their own filenames or inherit scene images. Check assetMapping.unresolved; ambiguous or missing images are never guessed.', inputSchema: { projectId: z.string(), document: z.record(z.string(), z.unknown()), mode: z.enum(['merge', 'override']), autoMapAssets: z.boolean().default(true) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, document, mode, autoMapAssets }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-transfer/preview`, 'POST', { document, mode, autoMapAssets })));
  server.registerTool('film_import_episodes', { description: 'Create or update episodes, scenes and shots using script-transfer JSON. By default autoMapAssets resolves exact approved image filenames, logical IDs and character names to pinned version IDs. Explicit assets:[{logicalId,versionId,role}] take priority. Set autoMapAssets false when deliberately clearing assets with []. Existing nonempty links are preserved when assets is omitted. Requires matching baseRevision. Preview first with the same autoMapAssets setting and report unresolved images to the user; a human approves the new script in Film Studio Web.', inputSchema: { projectId: z.string(), document: z.record(z.string(), z.unknown()), mode: z.enum(['merge', 'override']), autoMapAssets: z.boolean().default(true) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, document, mode, autoMapAssets }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-transfer`, 'POST', { document, mode, autoMapAssets })));
  server.registerTool('film_get_asset_regeneration_plan', { description: 'Read the current approved image slots of one character, prop, or location album, with exact replacement version IDs and per-image prompts. Does not generate or save images.', inputSchema: { projectId: z.string(), assetId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, assetId }) => result(await call(`projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/regeneration-plan`)));
  server.registerTool('film_get_import_status', { description: 'Read import batches and review status.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/imports`)));
  server.registerTool('film_generate_image', { description: 'Queue a mock or BytePlus Seedream image generation job. Paid BytePlus calls require confirmPaid=true and configured billing. The image remains a draft after generation.', inputSchema: { projectId: z.string(), provider: z.enum(['mock','byteplus']), model: z.string(), prompt: z.string().min(1).max(2000), logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), name: z.string().min(1).max(120), type: z.enum(['CHARACTER','PROP','LOCATION','COSTUME','IMAGE']), sourceVersionId: z.string().optional(), replaceVersionId: z.string().optional(), confirmPaid: z.boolean().default(false), idempotencyKey: z.string().min(8).max(128) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/ai/images`, 'POST', body)));
  server.registerTool('film_begin_png_upload', { description: 'Begin a private PNG transfer from Liêm Studio. Use append chunks then finish; the image remains in Review Inbox.', inputSchema: { projectId: z.string(), catalogCode: z.string().regex(/^[CPBF]\d{2}$/i), variant: z.string().max(110).default('default'), prompt: z.string().max(10000).default(''), description: z.string().max(5000).default(''), size: z.number().int().min(8).max(50 * 1048576), sha256: z.string().regex(/^[a-f0-9]{64}$/), idempotencyKey: z.string().min(8).max(160) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async body => {
    const me = await call('auth/me') as { id: string };
    await call(`projects/${encodeURIComponent(body.projectId)}`);
    const uploadId = randomBytes(24).toString('base64url');
    await uploads().set(uploadKey(uploadId, 'meta'), JSON.stringify({ ...body, userId: me.id }), 'EX', 1800);
    return result({ uploadId, chunkBytes: 196608, expiresInSeconds: 1800 });
  });
  server.registerTool('film_append_png_chunk', { description: 'Append the next base64 PNG chunk, up to 192 KiB; chunks must be sequential.', inputSchema: { uploadId: z.string().regex(/^[A-Za-z0-9_-]{32}$/), index: z.number().int().min(0).max(267), base64: z.string().min(1).max(262144) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ uploadId, index, base64 }) => {
    const meta = await uploads().get(uploadKey(uploadId, 'meta'));
    if (!meta) throw new Error('Upload expired');
    const me = await call('auth/me') as { id: string };
    if (JSON.parse(meta).userId !== me.id) throw new Error('Upload belongs to another account');
    const bytes = Buffer.from(base64, 'base64');
    if (!bytes.length || bytes.length > 196608 || bytes.toString('base64') !== base64) throw new Error('Invalid PNG chunk');
    const current = await uploads().llen(uploadKey(uploadId, 'chunks'));
    if (index === current - 1) {
      const previous = await uploads().lindexBuffer(uploadKey(uploadId, 'chunks'), index);
      if (previous?.equals(bytes)) return result({ uploadId, nextIndex: current });
    }
    if (index !== current) throw new Error(`Expected chunk index ${current}`);
    await uploads().rpush(uploadKey(uploadId, 'chunks'), bytes);
    await uploads().expire(uploadKey(uploadId, 'chunks'), 1800);
    return result({ uploadId, nextIndex: index + 1 });
  });
  server.registerTool('film_finish_png_upload', { description: 'Validate the complete PNG and send its real bytes to Film Studio Review Inbox.', inputSchema: { uploadId: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ uploadId }) => {
    const metaJson = await uploads().get(uploadKey(uploadId, 'meta'));
    if (!metaJson) throw new Error('Upload expired');
    const meta = JSON.parse(metaJson) as { userId: string; projectId: string; catalogCode: string; variant: string; prompt: string; description: string; size: number; sha256: string; idempotencyKey: string };
    const me = await call('auth/me') as { id: string };
    if (meta.userId !== me.id) throw new Error('Upload belongs to another account');
    const chunks = await uploads().lrangeBuffer(uploadKey(uploadId, 'chunks'), 0, -1);
    const bytes = Buffer.concat(chunks);
    if (bytes.length !== meta.size || createHash('sha256').update(bytes).digest('hex') !== meta.sha256 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('PNG size, digest or signature mismatch');
    const uploaded = await callImage(`projects/${encodeURIComponent(meta.projectId)}/generated-images`, { catalogCode: meta.catalogCode.toUpperCase(), variant: meta.variant, prompt: meta.prompt, description: meta.description, idempotencyKey: meta.idempotencyKey }, bytes);
    await uploads().del(uploadKey(uploadId, 'meta'), uploadKey(uploadId, 'chunks'));
    return result(uploaded);
  });
  server.registerTool('film_get_job', { description: 'Read a Film Studio generation job status and review metadata.', inputSchema: { projectId: z.string(), jobId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, jobId }) => result(await call(`projects/${encodeURIComponent(projectId)}/monitor/jobs/generation/${encodeURIComponent(jobId)}`)));
  server.registerTool('film_get_generation_job', { description: 'Read one plan media or render job with normalized status, verified file links and measured duration when ready.', inputSchema: { projectId: z.string(), jobId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, jobId }) => result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}`)));
  server.registerTool('film_get_import_item_media', { description: 'Get a temporary PNG link for an uploaded Review Inbox item in this project. This neither uploads nor approves the image.', inputSchema: { projectId: z.string(), itemId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, itemId }) => result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/import-items/${encodeURIComponent(itemId)}/media-url`)));
  server.registerTool('film_list_timeline_versions', { description: 'List timeline version IDs and approval status in this project before explicitly selecting a version to render. Does not approve or render.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result({ projectId, versions: await call(`projects/${encodeURIComponent(projectId)}/timeline/versions`) }));
  const planMediaSchema = { projectId: z.string(), sourcePlanId: z.string().min(1).max(160), sourceJobId: z.string().min(1).max(160), inputRevision: z.number().int().nonnegative(), input: z.record(z.string(), z.unknown()), idempotencyKey: z.string().min(8).max(160), budgetUsd: z.number().nonnegative().nullable() };
  const waitingMedia = (projectId: string, error: string) => result({ projectId, status: 'waiting_review', error });
  server.registerTool('film_generate_character_images', { description: 'Queue Seedream character image only for an explicit approved C-code target in input.filmTarget. Finite USD caps currently pause before any paid call.', inputSchema: { ...planMediaSchema, provider: z.literal('seedream') }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, sourcePlanId, input, idempotencyKey, budgetUsd }) => {
    await call(`external-plans/projects/${encodeURIComponent(projectId)}/source/${encodeURIComponent(sourcePlanId)}`);
    if (budgetUsd !== null) return waitingMedia(projectId, 'Cần hạn mức USD được thực thi ở provider trước khi tạo ảnh có phí.');
    const target = input.filmTarget as { catalogCode?: string } | undefined;
    if (!target || typeof target.catalogCode !== 'string' || !/^C\d{2}$/i.test(target.catalogCode)) return waitingMedia(projectId, 'Chọn mã nhân vật Cxx đã duyệt trong input.filmTarget.catalogCode.');
    const catalog = await call(`projects/${encodeURIComponent(projectId)}/image-prompts`) as { entries?: Array<{ code: string; name: string }> } | null;
    const entry = catalog?.entries?.find(value => value.code.toUpperCase() === target.catalogCode!.toUpperCase());
    if (!entry) return waitingMedia(projectId, 'Mã nhân vật chưa có trong catalog đã duyệt.');
    const prompt = await call(`projects/${encodeURIComponent(projectId)}/image-prompts/compose`, 'POST', { code: entry.code }) as { prompt?: string; references?: unknown[]; missingReferences?: unknown[] };
    if (!prompt.prompt || prompt.references?.length || prompt.missingReferences?.length) return waitingMedia(projectId, 'Prompt cần ảnh tham chiếu hoặc chưa có nội dung đã duyệt.');
    const job = await call(`projects/${encodeURIComponent(projectId)}/ai/images`, 'POST', { provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', prompt: prompt.prompt, logicalId: entry.code, name: entry.name, type: 'CHARACTER', confirmPaid: true, idempotencyKey }) as { id: string };
    return result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(job.id)}`));
  });
  server.registerTool('film_create_video', { description: 'Queue a take only when input.filmTarget supplies an approved shotId and a provider request. Finite USD caps pause before paid generation.', inputSchema: planMediaSchema, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, sourcePlanId, input, idempotencyKey, budgetUsd }) => {
    await call(`external-plans/projects/${encodeURIComponent(projectId)}/source/${encodeURIComponent(sourcePlanId)}`);
    if (budgetUsd !== null) return waitingMedia(projectId, 'Cần hạn mức USD được thực thi ở provider trước khi tạo video có phí.');
    const target = input.filmTarget as { shotId?: string; request?: Record<string, unknown> } | undefined;
    if (!target?.shotId || !target.request) return waitingMedia(projectId, 'Chọn shotId và request provider trong input.filmTarget sau khi duyệt kịch bản, ảnh.');
    const work = await call(`shots/${encodeURIComponent(target.shotId)}/work`) as { scene?: { episode?: { projectId?: string } } };
    if (work.scene?.episode?.projectId !== projectId) throw new Error('Shot does not belong to the linked project');
    const job = await call(`shots/${encodeURIComponent(target.shotId)}/video-generations`, 'POST', { ...target.request, confirmPaid: true, idempotencyKey }) as { id: string };
    return result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(job.id)}`));
  });
  server.registerTool('film_render_project', { description: 'Render an approved timeline version explicitly selected in input.filmTarget.timelineVersionId; no model is called.', inputSchema: planMediaSchema, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, sourcePlanId, input, idempotencyKey }) => {
    await call(`external-plans/projects/${encodeURIComponent(projectId)}/source/${encodeURIComponent(sourcePlanId)}`);
    const target = input.filmTarget as { timelineVersionId?: string } | undefined;
    if (!target?.timelineVersionId) return waitingMedia(projectId, 'Chọn timelineVersionId đã duyệt trong input.filmTarget.');
    const job = await call(`projects/${encodeURIComponent(projectId)}/renders`, 'POST', { timelineVersionId: target.timelineVersionId, idempotencyKey }) as { id: string };
    return result(await call(`external-plans/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(job.id)}`));
  });
  server.registerTool('film_get_review_context', { description: 'Read the full reviewable plan or image prompt catalog before a human decides; generated images use film_get_generated_image_preview.', inputSchema: { jobId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ jobId }) => result(await call(`ai/jobs/${encodeURIComponent(jobId)}/review-context`)));
  server.registerTool('film_list_jobs', { description: 'List recent Film Studio jobs for a project, including image and transcription jobs.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/monitor/jobs`)));
  server.registerTool('film_get_project_takes', { description: 'List all take versions in a project, including pending takes for human review.', inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId }) => result(await call(`projects/${encodeURIComponent(projectId)}/take-versions`)));
  server.registerTool('film_get_shot_takes', { description: 'List video takes for one shot, including pending and approved takes.', inputSchema: { shotId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ shotId }) => result(await call(`shots/${encodeURIComponent(shotId)}/takes`)));
  server.registerTool('film_get_take_context', { description: 'Read one take and its shot, provider and generation context before review.', inputSchema: { takeId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ takeId }) => result(await call(`takes/${encodeURIComponent(takeId)}/context`)));
  server.registerTool('film_get_image_preview', { description: 'Get a small image preview from Review Inbox as base64 WebP. The caller must have access to the item.', inputSchema: { itemId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ itemId }) => {
    const response = await fetch(`${apiUrl}/v1/imports/items/${encodeURIComponent(itemId)}/media?size=thumb`, { headers: { authorization: token }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Image preview HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 512000) throw new Error('Image preview too large');
    return result({ mimeType: response.headers.get('content-type') || 'image/webp', base64: bytes.toString('base64') });
  });
  server.registerTool('film_get_generated_image_preview', { description: 'Get a small preview of a generated image job before sending it to Review Inbox.', inputSchema: { jobId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ jobId }) => {
    const response = await fetch(`${apiUrl}/v1/ai/jobs/${encodeURIComponent(jobId)}/image-preview`, { headers: { authorization: token }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Generated image preview HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 768000) throw new Error('Generated image preview too large');
    return result({ mimeType: 'image/webp', base64: bytes.toString('base64') });
  });
  server.registerTool('film_get_take_video_chunk', { description: 'Read at most 256 KiB of a take preview video for a connected client player. Never expose the OAuth token in the browser.', inputSchema: { takeId: z.string(), offset: z.number().int().min(0), length: z.number().int().min(1).max(262144).default(262144) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ takeId, offset, length }) => {
    const response = await fetch(`${apiUrl}/v1/takes/${encodeURIComponent(takeId)}/media`, { headers: { authorization: token, range: `bytes=${offset}-${offset + length - 1}` }, signal: AbortSignal.timeout(30000) });
    if (response.status !== 206) throw new Error(`Take preview range HTTP ${response.status}`);
    const range = response.headers.get('content-range') || '';
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
    if (!match || Number(match[1]) !== offset) throw new Error('Invalid take preview range');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > length) throw new Error('Take preview chunk size is invalid');
    return result({ takeId, offset, total: Number(match[3]), base64: bytes.toString('base64') });
  });
  server.registerTool('film_generate_shot_video', { description: 'Queue a video take for an approved shot. Paid provider requests require explicit confirmPaid and provider-specific options; check the shot work packet first.', inputSchema: { shotId: z.string(), request: z.record(z.string(), z.unknown()) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ shotId, request }) => result(await call(`shots/${encodeURIComponent(shotId)}/video-generations`, 'POST', request)));
  server.registerTool('film_prepare_shot_seedance_mini', { description: 'Compose the approved shot prompt and matching approved image versions for Seedance 2.0 Mini. Returns selected and available image IDs, reference filenames, readiness and provider status. Read-only; no paid video job is sent.', inputSchema: { projectId: z.string().min(1), shotId: z.string().min(1) }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, shotId }) => {
    const pack = await call(`shots/${encodeURIComponent(shotId)}/production-prompt?provider=seedance&model=${encodeURIComponent(seedanceMiniModel)}`) as SeedanceMiniPack;
    if (pack.projectId !== projectId || pack.shotId !== shotId) throw new Error('Shot không thuộc project đã chọn');
    return result(pack);
  });
  server.registerTool('film_generate_shot_seedance_mini', { description: 'Queue one Seedance 2.0 Mini video take from a shot prompt and its approved image versions. Requires explicit paid confirmation and an idempotency key. Poll film_get_job; preview and review the pending take separately.', inputSchema: { projectId: z.string().min(1), shotId: z.string().min(1), idempotencyKey: z.string().min(8).max(128), confirmPaid: z.literal(true), expectedScriptVersionId: z.string().min(1).optional(), prompt: z.string().min(1).max(5000).optional(), imageVersionIds: z.array(z.string().min(1)).min(1).max(9).optional(), durationSec: z.number().int().min(4).max(15).optional(), resolution: z.enum(['480p', '720p']).optional(), generateAudio: z.boolean().optional(), watermark: z.boolean().optional() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async input => {
    const pack = await call(`shots/${encodeURIComponent(input.shotId)}/production-prompt?provider=seedance&model=${encodeURIComponent(seedanceMiniModel)}`) as SeedanceMiniPack;
    const request = seedanceMiniRequest(pack, input);
    const job = await call(`shots/${encodeURIComponent(input.shotId)}/video-generations`, 'POST', request) as { id: string; status: string };
    return result({ projectId: input.projectId, shotId: input.shotId, jobId: job.id, status: job.status, provider: 'seedance', model: seedanceMiniModel, nextStep: 'Poll film_get_job(projectId, jobId), then preview the take and call film_review_take only after human review.' });
  });
  server.registerTool('film_start_shot_transcription', { description: 'Transcribe the audio of one approved take to timed subtitles for its shot. Returns a job ID; poll film_get_shot_srt.', inputSchema: { projectId: z.string(), takeId: z.string(), durationSec: z.number().positive().max(300) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, takeId, durationSec }) => result(await call(`projects/${encodeURIComponent(projectId)}/timeline/audio-subtitles`, 'POST', { clips: [{ takeId, trimStartSec: 0, durationSec }] })));
  server.registerTool('film_get_shot_srt', { description: 'Return SRT text from a completed one-take transcription job. The job must belong to this project and contain exactly one take.', inputSchema: { projectId: z.string(), jobId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, jobId }) => {
    const job = await call(`projects/${encodeURIComponent(projectId)}/timeline/audio-subtitles/${encodeURIComponent(jobId)}`) as { status: string; error?: string; input?: { clips?: Array<{ takeId: string }> }; result?: { subtitles?: Array<{ startSec: number; endSec: number; text: string }> } };
    if (job.input?.clips?.length !== 1) throw new Error('SRT job must contain exactly one shot take');
    const stamp = (seconds: number) => { const ms = Math.round(seconds * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2,'0')}:${String(Math.floor(ms / 60000) % 60).padStart(2,'0')}:${String(Math.floor(ms / 1000) % 60).padStart(2,'0')},${String(ms % 1000).padStart(3,'0')}`; };
    const subtitles = job.status === 'READY' && Array.isArray(job.result?.subtitles) ? job.result.subtitles : [];
    return result({ jobId, takeId: job.input.clips[0]?.takeId, status: job.status, error: job.error || null, srt: subtitles.map((line, index) => `${index+1}\n${stamp(line.startSec)} --> ${stamp(line.endSec)}\n${line.text.trim()}\n`).join('\n') });
  });
  server.registerTool('film_get_render_srt', { description: 'Download the SRT text belonging to a completed render in the selected project.', inputSchema: { projectId: z.string(), renderId: z.string() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, renderId }) => {
    const renders = await call(`projects/${encodeURIComponent(projectId)}/renders`) as Array<{ id: string }>;
    if (!renders.some(render => render.id === renderId)) throw new Error('Render does not belong to this project');
    const response = await fetch(`${apiUrl}/v1/renders/${encodeURIComponent(renderId)}/subtitles`, { headers: { authorization: token }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Film Studio SRT HTTP ${response.status}`);
    return result({ renderId, srt: await response.text() });
  });
  if (reviewer) {
    server.registerTool('film_import_approved_episodes', { description: 'Import and approve the exact script reviewed by the user in Liêm Studio. Atomic baseRevision check; only incoming episode numbers are approved. Returns immutable approvedVersions. No AI generation or paid call.', inputSchema: { projectId: z.string(), document: z.record(z.string(), z.unknown()), mode: z.enum(['merge','override']), autoMapAssets: z.boolean() }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: reviewMeta }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/script-transfer`, 'POST', { ...body, approve: true })));
    server.registerTool('film_review_generated_content', { description: 'Human review of one READY film plan, image prompt catalog or generated image job. Approving an image sends it to Review Inbox; review the import item separately.', inputSchema: { jobId: z.string(), action: z.enum(['approve','reject']) }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: reviewMeta }, async ({ jobId, action }) => result(await call(`ai/jobs/${encodeURIComponent(jobId)}/review`, 'POST', { action })));
    server.registerTool('film_review_import_image', { description: 'Human review of one image item in Review Inbox. Approve creates an immutable asset version; reject discards the candidate.', inputSchema: { itemId: z.string(), action: z.enum(['approve','reject']), supersedeNewer: z.boolean().default(false) }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: reviewMeta }, async ({ itemId, action, supersedeNewer }) => result(await call(`imports/items/${encodeURIComponent(itemId)}/review`, 'POST', { action, supersedeNewer })));
    server.registerTool('film_review_take', { description: 'Human review of a pending video take. Read film_get_take_context and watch the preview before approving or rejecting.', inputSchema: { takeId: z.string(), action: z.enum(['approve','reject']) }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: reviewMeta }, async ({ takeId, action }) => result(await call(`takes/${encodeURIComponent(takeId)}/review`, 'POST', { action })));
    server.registerTool('film_approve_episode_script', { description: 'Human approval of one episode script version after reading its scenes and shots.', inputSchema: { episodeId: z.string() }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: reviewMeta }, async ({ episodeId }) => result(await call(`episodes/${encodeURIComponent(episodeId)}/approve`, 'POST')));
  }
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
  server.registerTool('film_compose_seedance_portrait_prompt', { description: 'Build a catalog-linked prompt and ChatGPT Work upload instructions for a fictional portrait or other C/P/B/F asset, following the documented ModelArk portrait routes. Read-only: it does not generate images, upload files, grant ModelArk trust, or guarantee Seedance acceptance. After actual PNG generation, call film_upload_generated_image with the file; approval remains in Review Inbox.', inputSchema: { projectId: z.string(), code: z.string().regex(/^[CPBF]\d{2}$/i), variant: z.string().max(110).optional() }, annotations: { readOnlyHint: true }, _meta: authMeta }, async ({ projectId, ...body }) => result(await call(`projects/${encodeURIComponent(projectId)}/image-prompts/portrait-workflow`, 'POST', body)));
  server.registerTool('film_push_asset_metadata', { description: 'Submit asset Markdown as a draft review item. Images without file bytes remain PENDING_BINARY.', inputSchema: { projectId: z.string(), logicalId: z.string(), type: z.enum(['CHARACTER','PROP','LOCATION','COSTUME']), name: z.string(), markdown: z.string(), requiresBinary: z.boolean().default(false), idempotencyKey: z.string() }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async x => { const b = await call(`projects/${encodeURIComponent(x.projectId)}/imports`, 'POST', { sourceType: 'mcp', idempotencyKey: x.idempotencyKey }); return result(await call(`imports/batches/${b.id}/items`, 'POST', { logicalId: x.logicalId, type: x.type, name: x.name, markdown: x.markdown, requiresBinary: x.requiresBinary })); });
  server.registerTool('film_upload_generated_image', {
    description: 'Upload one actual PNG file from ChatGPT Work to the Film Studio project. Requires a file attachment and an existing approved C/P/B/F prompt catalog code. The server stores the binary in Firebase Storage when configured, records prompt and asset metadata at the project root, and puts the image in Review Inbox. It is not approved automatically. Use film_get_import_status afterwards.',
    inputSchema: { projectId: z.string(), catalogCode: z.string().regex(/^[CPBF]\d{2}$/i), variant: z.string().max(110).optional(), prompt: z.string().max(10000).optional(), description: z.string().max(5000).optional(), file: z.object({ download_url: z.string().url(), file_id: z.string().min(1), mime_type: z.string().optional(), file_name: z.string().optional() }).strict() },
    annotations: { readOnlyHint: false, destructiveHint: false },
    _meta: { ...authMeta, 'openai/fileParams': ['file'] }
  }, async ({ projectId, catalogCode, variant, prompt, description, file }) => {
    if (file.mime_type && file.mime_type !== 'image/png') throw new Error('Attach a PNG image');
    const bytes = await downloadWorkFile(file.download_url);
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Downloaded file is not a PNG image');
    const idempotencyKey = createHash('sha256').update(`${projectId}:${catalogCode.toUpperCase()}:${variant || 'default'}:${file.file_id}`).digest('hex');
    const uploaded = await callImage(`projects/${encodeURIComponent(projectId)}/generated-images`, { catalogCode: catalogCode.toUpperCase(), variant: variant || 'default', prompt: prompt || '', description: description || '', idempotencyKey }, bytes);
    return result({ ...uploaded, nextStep: 'Review the image in Film Studio Web → Review Inbox; after approval it can map to scene and shot references.' });
  });
  server.registerTool('film_upload_asset_binary', { description: 'Upload one real PNG under an approved catalog code into Review Inbox. The returned asset_id is the draft import item, version is draft; a human must still approve the image.', inputSchema: { projectId: z.string(), catalogCode: z.string().regex(/^[BP]\d{2}$/i), variant: z.literal('default'), mimeType: z.literal('image/png'), dataBase64: z.string().min(1).max(5600000), idempotencyKey: z.string().min(8).max(160) }, annotations: { readOnlyHint: false, destructiveHint: false }, _meta: authMeta }, async ({ projectId, catalogCode, variant, dataBase64, idempotencyKey }) => {
    const bytes = Buffer.from(dataBase64, 'base64');
    if (!bytes.length || bytes.length > 4 * 1048576 || bytes.toString('base64') !== dataBase64 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Expected a valid PNG base64 under 4 MiB');
    const uploaded = await callImage(`projects/${encodeURIComponent(projectId)}/generated-images`, { catalogCode: catalogCode.toUpperCase(), variant, idempotencyKey }, bytes) as { itemId: string; batchId: string; mediaState: string; reviewStatus: string };
    if (!uploaded.itemId || uploaded.mediaState !== 'READY') throw new Error('Film Studio did not confirm a stored image draft');
    const media = await call(`external-plans/projects/${encodeURIComponent(projectId)}/import-items/${encodeURIComponent(uploaded.itemId)}/media-url`) as { url: string };
    return result({ projectId, batchId: uploaded.batchId, itemId: uploaded.itemId, reviewStatus: uploaded.reviewStatus, files: [{ url: media.url, kind: 'png', asset_id: uploaded.itemId, version: 'draft' }] });
  });
  server.registerTool('film_upload_asset_replacement', {
    description: 'Upload one actual ChatGPT-generated PNG to replace exactly one approved image slot in an existing character, prop, or location set after human Review Inbox approval. First call film_get_asset_regeneration_plan, then use its assetId and sourceVersionId as replaceVersionId. Never claim replacement until review is approved.',
    inputSchema: { projectId: z.string(), assetId: z.string(), replaceVersionId: z.string(), prompt: z.string().max(10000).optional(), description: z.string().max(5000).optional(), file: z.object({ download_url: z.string().url(), file_id: z.string().min(1), mime_type: z.string().optional(), file_name: z.string().optional() }).strict() },
    annotations: { readOnlyHint: false, destructiveHint: false }, _meta: { ...authMeta, 'openai/fileParams': ['file'] }
  }, async ({ projectId, assetId, replaceVersionId, prompt, description, file }) => {
    if (file.mime_type && file.mime_type !== 'image/png') throw new Error('Attach a PNG image');
    const bytes = await downloadWorkFile(file.download_url);
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Downloaded file is not a PNG image');
    const idempotencyKey = createHash('sha256').update(`${projectId}:${assetId}:${replaceVersionId}:${file.file_id}`).digest('hex');
    const uploaded = await callImage(`projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/replacements`, { replaceVersionId, prompt: prompt || '', description: description || '', idempotencyKey }, bytes);
    return result({ ...uploaded, nextStep: 'Approve this replacement in Film Studio Web → Review Inbox. Approval creates a new immutable version and updates scene/shot references from the selected old version.' });
  });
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
  const session = localDev ? (header?.startsWith('Bearer ') ? { token: header, scope: 'film:read film:draft film:review' } : null) : await oauth!.bearer(header);
  if (!session?.token.startsWith('Bearer ')) {
    if (oauth) res.set('WWW-Authenticate', `Bearer resource_metadata="${oauth.origin}/.well-known/oauth-protected-resource", scope="film:read film:draft"`);
    res.status(401).json({ error: 'Bearer token required' }); return;
  }
  const server = serverFor(session.token, session.scope); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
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
