# ChatGPT Work ↔ Film Studio: Bidirectional Project Context and Safe Continuation
Date: 2026-11-11

## Goal
The user should be able to open ChatGPT Work, say **"Continue Episode 02, scene 5 of project Lia Reborn"**, and have Work read the **current server state**, ask only necessary creative questions, make an authorized revision proposal, then send the resulting script, annotations or media manifest to Film Studio Review Inbox.

**Not** automatic access to ChatGPT conversations. Film Studio stores the durable project state, not ChatGPT chat history. ChatGPT Work must invoke its Film Studio app/MCP tools; the model cannot silently access the server outside permitted tools.

## Architecture
```text
Film Studio Web ── NestJS API ── PostgreSQL (script/asset versions, task state)
                      │ └── MinIO (approved/pending media)
                      │
            MCP Gateway (HTTPS, auth scopes)
                      ▲
         ChatGPT Work / custom app tools
           READ snapshot → propose changes → WRITE draft batch
                      ▲
           User asks "continue this scene"
```

### Permissions and availability
Check OpenAI current docs and account-level permissions during setup. A custom MCP server must be registered and connected in ChatGPT, with OAuth authorization and appropriate read/write scopes. Write features may depend on workspace/plan and explicit confirmations. **Fallback:** browser upload/Local Bridge if write tools unavailable; read-only MCP may still provide relevant context. This design cannot force ChatGPT Work to continue an old chat in the background or inspect chats without user invocation.

## Server-owned film state (canonical)
One `Project` has:
- `ProjectBibleVersion`: premise, genre, target audience, writing tone, style constraints, world facts and forbidden contradictions.
- `Episode` with `ScriptVersion`, `Scene`, `Shot`, `Dialogue`; stable IDs + revision + editorial status.
- `Asset` / `AssetVersion` / `SceneAssetState`: approved references, character appearance, prop ownership, costumes, locations, linked image IDs.
- `ProductionTask`: task type, project/episode/scene scope, assignee, status (todo/in_progress/blocked/review/done), priority, next suggested action, last updated.
- `WorkSession`: workSessionId, actorUserId, projectId, targetScope, baseScriptVersionId, readSnapshotHash, createdAt, expiresAt; **not** a ChatGPT conversation dump.
- `ScriptChangeProposal`: baseRevision, updated scene/dialogue JSON Patch, rationale, content hash, reviewStatus.

### How resume works
1. Work calls `film_find_projects({query})` if no project ID; resolve ambiguity through visible choices; use stable IDs.
2. `film_get_project_state({projectId})` returns compact: film synopsis, current episode, latest approved script revision, active task IDs, pending reviews, last edited scene, current target.
3. `film_get_work_packet({projectId, scope: {episodeId,sceneId?}, intent})` returns only appropriate data: episode beats, selected scenes, relevant character/prop/location cards, continuity adjacent scenes and revision IDs. **No full 30-episode transfer by default.**
4. `film_start_work_session({projectId, scope, baseRevision})` records session lease for safe concurrency.
5. Work drafts/edit scenes and optionally uses existing asset references.
6. `film_submit_script_patch({workSessionId,baseRevision,changes,idempotencyKey})` validates patch, IDs, permissions and concurrency; saves proposed changes to Review Inbox (never replaces approved script).
7. Work calls `film_get_review_status` or reports generated review URL to user. User approves on Film Studio Web, creating new immutable ScriptVersion and invalidating only affected shots.
8. `film_get_next_actions({projectId})` returns concrete outstanding blockers and opportunities; ChatGPT can suggest next actions with user confirmation.

### MCP tool catalog
| Tool | Input | Output | Notes |
|---|---|---|---|
| film_find_projects | query, cursor | matched project IDs, names, short summaries | bounded |
| film_get_project_state | projectId | synopsis, current revision, last activity, active task, open review counts | read |
| film_get_script_outline | projectId, episodeId? | bible summary, episode beat map, revision | read |
| film_get_scene | projectId, sceneId, revision? | full selected scene, links to referenced asset IDs | read |
| film_get_asset_cards | projectId, assetIds[] | short approved version cards, thumbnail URLs if authorized | read |
| film_get_work_packet | projectId, scope, intent | compact token-budgeted context packet + snapshot hash | read |
| film_get_next_actions | projectId | ordered task recommendations grounded in production state | read |
| film_start_work_session | projectId, scope, baseRevision | scoped session ID, expiry | drafts:write |
| film_submit_script_patch | workSessionId, baseRevision, changes, idempotencyKey | pending proposal ID + diff/review URL | drafts:write |
| film_push_asset_metadata | projectId, logicalId, markdown, images metadata | pending asset ID, binary upload requirements | drafts:write |
| film_create_review_batch | projectId, itemIds[] | review URL and status | drafts:write |
| film_get_review_status | batchId | status summary | read |
| film_finish_work_session | workSessionId, status | saved progress and handoff note | drafts:write |

MCP response size defaults to ~4–12 KB per packet depending on context; pagination, configurable hard limits, and `include` filters. No full image binary inside context; signed URLs may be provided for explicit uploads/inspection when appropriate, without assuming ChatGPT can fetch bytes. Avoid displaying private raw URLs unless auth is confirmed.

## Suggested user journeys
### Journey A — ChatGPT Work resumes an ongoing scene
User: "Mở Film Studio, xem phim Lia Reborn đang dở cảnh nào, đọc kịch bản đã duyệt và tiếp tục viết EP02."
ChatGPT: calls state/packet; summarizes scope, writes EP02 scenes, proposes patch, submits for review; reports exact draft ID. Avoiding duplicate scenes and actors by ID.

### Journey B — website hands off to ChatGPT
On Film Studio project/scene UI, button **Continue in ChatGPT Work** can copy/prepare a short prompt:
```text
Use the Film Studio app. Read projectId=<project-id>,
sceneId=<scene-id>, expectedRevision=<revision>.
Use film_get_work_packet and film_get_scene.
Continue the existing scene without changing approved asset versions.
Submit suggested changes as a draft via film_submit_script_patch,
then provide review URL and outstanding questions.
```
Do not claim an arbitrary deep link reliably opens a new ChatGPT conversation preloaded with those tools. Default is **Copy Prompt**. If future product integration supports verified deep-link handoff, add it behind feature flag.

### Journey C — Work creates images and metadata
ChatGPT creates images if available and then submits structured metadata via MCP. File bytes might not be accessible to MCP transport; mark `PENDING_BINARY` and allow Work browser/manual/Local Bridge upload, then reconcile by asset logical ID.

## Revision safety, synchronization, UX
- Every read returns `revisionId` and `snapshotHash`; every write patch must echo baseRevision. If server latest revision differs, return `REVISION_CONFLICT` plus minimal diff, do not overwrite.
- Web Review Inbox shows source=ChatGPT Work, scene diff, linked assets, confidence/warnings, accept selected changes or reject; includes prompt and generation provenance when available.
- Work session expiration doesn't delete drafts; session state can be resumed by new Work invocation. Don't store auth tokens in project Markdown.
- Characters/costumes/props pinned to versions; new approved master variants do not silently rewrite older episodes.
- Tasks are durable and displayed in project dashboard: `Continue screenplay`, `Create missing props`, `Approve scenes`, `Generate storyboard`; Work reads these rather than guessing what to do.
- Same user may write both in Web and Work: optimistic concurrency and audit log for conflict resolution.

## Data schemas
```ts
interface WorkPacket {
  projectId: string;
  projectTitle: string;
  bibleSummary: string;
  currentEpisodeId: string;
  currentSceneId?: string;
  scriptRevisionId: string;
  snapshotHash: string;
  sceneText: string;
  relevantAssetCards: Array<{assetId:string;versionId:string;type:string;summary:string}>;
  adjacentContinuity: {before?:string;after?:string};
  pendingTasks: Array<{taskId:string;status:string;summary:string}>;
  outstandingQuestions: string[];
}
interface ScriptPatchProposal {
  workSessionId: string;
  baseRevisionId: string;
  patch: Array<{op:"add"|"remove"|"replace";path:string;value?:unknown}>;
  summary: string;
  idempotencyKey: string;
}
```
Restrict JSON Patch path allowlist to editable scene fields and check referenced IDs; refuse arbitrary mutations to approval status, user ownership or version metadata.

## Token-saving contract
- Always `film_get_project_state` first (short). Read targeted episode/scene only on demand.
- Use get_work_packet with fixed max fields and response size; no complete image or raw previous ChatGPT chats.
- Prefer patches/diffs over full screenplay replacement; cache immutable Bible and approved asset summary keyed by revision hash.
- Distinguish API charge (Gemini/Claude/Grok) from Work usage. MCP read/write does not itself require another LLM API call by Film Studio.
- Deterministic parser/validator detects bad IDs, missing props, malformed Markdown without LLM.

## API routes to back MCP
```text
GET  /v1/projects/search?q=
GET  /v1/projects/:projectId/state
GET  /v1/projects/:projectId/outline
GET  /v1/projects/:projectId/work-packet?episodeId=&sceneId=&intent=
GET  /v1/scenes/:sceneId?revision=
GET  /v1/projects/:projectId/next-actions
POST /v1/work-sessions
POST /v1/work-sessions/:id/patches
POST /v1/work-sessions/:id/finish
GET  /v1/review-batches/:batchId
```

## Testing
- Read only permitted project, 2 projects same title resolved, latest revision delivered correctly.
- Work packet excludes unrelated 30-episode content; token/size budget respected.
- Submit patch on stale revision -> conflict, existing script untouched.
- Review approval creates version and accurate stale downstream flags; pending items never silently applied.
- Work request with no write privilege -> read only + handoff to manual upload.
- Cross-tenant permission denied; tool injection in screenplay handled as user data, never instructions.
- Resume after session expiry using current project state yields accurate task continuity.
- Upload metadata without actual images -> missing binary, no fabricated stored media.

## Source links
https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt
https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
https://developers.openai.com/plugins/build/auth
