# ChatGPT Work, Desktop, MCP & File Ingestion Architecture
**Status:** implementation contract | **Date:** 2026-11-11

MCP Apps UI prototype, tools and local verification: [MCP_APPS_UI.md](MCP_APPS_UI.md).

## Executive decision
Support **three independent intake paths** with identical review/version workflows:
1. **ChatGPT Work custom MCP connector** (when custom MCP write tools are available to the user's workspace). Work calls authorized Film Studio MCP tools explicitly. No implicit access to full ChatGPT conversation or generated images.
2. **Desktop Local Bridge** scans user-approved folder for Markdown/YAML+images; resilient offline outbox.
3. **Web Upload** ZIP/files/drag-drop fallback. API-based Gemini/Claude/Grok is a fourth **generation** path, not the same as ChatGPT Work transport.

All paths normalize into `ImportBatch -> ImportItem -> Review -> Approved immutable AssetVersion / ScriptVersion`. Pending imports NEVER overwrite approved versions. The Film Studio server does not directly browse the user's machine or cloud ChatGPT chat storage.

## Transport and permission boundaries
- ChatGPT Work is not a free, fully programmable OpenAI API. Custom MCP tool calling and write support depends on workspace/plan/settings and user approval. Confirm current OpenAI connector requirements before enabling.
- A generated image displayed in ChatGPT is **not automatically a file handle available to an MCP tool**. Metadata transfer can succeed while image transfer is blocked. The app must mark `PENDING_BINARY`; offer Work browser file upload, Local Bridge, or manual upload fallback.
- Never scrape ChatGPT app cookies, browser cache, private conversation endpoints, or undocumented APIs. Do not promise background access to Work conversation history.
- Keep a user-visible consent and status per upload. Users control which output to send.

## MCP Gateway layout
```
ChatGPT Work -> HTTPS Streamable HTTP /mcp
  -> OAuth 2.1 authorization + PKCE / resource metadata
  -> Tool gateway with scopes, per-user/workspace ACL
  -> Internal NestJS service (same business rules as web)
  -> PostgreSQL + MinIO + Review Inbox
```
Build a thin `apps/mcp-server` process using a supported MCP SDK; do not duplicate Film Studio business logic. **No direct DB write from tools**. Deployed endpoint must be HTTPS reachable; validate Origin, redirect URIs, audience, session scope, rate limit and audit. Authentication details must be implemented against then-current official MCP/OpenAI docs.

### Minimal tool catalog
| Tool | Input | Result | Scope |
|---|---|---|---|
| `film_list_projects` | workspaceId, filter | list of accessible projects | read |
| `film_get_project_context` | projectId, sections, version | compact approved bible + asset IDs, pagination | read |
| `film_list_assets` | projectId, type, cursor | compact asset summary | read |
| `film_create_project` | name, language, aspectRatio | projectId | drafts:write |
| `film_push_screenplay` | projectId, episodeId, schemaVersion, markdown, structured scenes, idempotencyKey | importItemId | drafts:write |
| `film_push_asset_metadata` | projectId, logicalId, assetType, markdown, frontmatter, images manifest, idempotencyKey | importItemId, missingBinary[] | drafts:write |
| `film_create_review_batch` | projectId, itemIds | reviewBatchId, reviewUrl | drafts:write |
| `film_request_upload` | importItemId, filename, mime, size, sha256 | short-lived upload session | assets:upload |
| `film_complete_upload` | uploadSessionId, checksum | media status | assets:upload |
| `film_get_import_status` | batchId | received, pending, rejected, approved | read |

Do NOT expose approve, delete or publish via MCP at MVP. Approval and final releases require Film Studio Web action. Use strict JSON schemas, bounded payload sizes, structured errors `INVALID_SCHEMA`, `ASSET_MISSING`, `UPLOAD_REQUIRED`, `PERMISSION_DENIED`, `BUDGET_EXCEEDED`. Per-tool response returns URLs or IDs, not all assets/text.

### Image transport strategy
1. Preferred: Work, **only if it has actual file-byte access** and supported upload tooling, uses signed multipart upload over HTTPS (not base64 in MCP JSON), verifies content at server.
2. Work web browser uploads downloaded/available files in Film Studio Review UI with user authorization, where supported.
3. Bridge or manual file upload, automatically matched using `projectId + logicalId + image.role + sha256`.
4. Never accept arbitrary unauthenticated remote URL fetch; prevent SSRF, local/private IP access and redirect abuse. No persistence of ephemeral ChatGPT image URL as canonical asset.

## Markdown asset package
Represent each group as folder with `character.md` / `prop.md` / `location.md`, relative images and YAML frontmatter. Filename structure recommended:
```
film-project/
  project.md
  characters/lia/character.md
  characters/lia/master.png
  characters/lia/side.png
  props/jade/prop.md
  props/jade/master.png
  scenes/palace/location.md
  scenes/palace/day.png
  episodes/EP01/screenplay.md
  manifests/export-manifest.json
```
Example Markdown:
```md
---
schema_version: "1.0"
id: CHAR_LIA_001
type: character
name: Lia
status: draft
images:
  master: master.png
  references: [side.png]
---
# Lia
## Appearance
Long dark hair, distinct facial marks...
## Identity rules
Maintain hairstyle and facial proportions; costumes may vary by scene.
## Story notes
The protagonist...
```
Use `gray-matter` to split frontmatter/body, Zod for validation and Markdown renderer with HTML sanitization. Bridge must reject path traversal, symlink escape, scripts, oversized files and files outside explicitly selected root; sniff MIME, verify SHA-256, defer scanning partly-written files, and queue offline uploads. The web upload importer uses exactly the same normalization logic as bridge/MCP.

## Review Inbox design
Each batch includes source badge `Work MCP`, `Desktop Folder`, `Web Upload` or `API`, source timestamp, item type, structured metadata, rendered Markdown, image thumbnails, schema warnings, missing image statuses and diff vs current approved asset. Actions: **Approve version**, **Request change**, **Reject**, **Match existing ID**, **Upload missing image**, **Bulk approve valid**. No implicit approval. Approve stores asset/version lineage, pins matching story links and emits events; reviewer can inspect any history.

## Incremental synchronization
- `import_batches`: projectId, sourceType, externalSourceId, idempotencyKey, userId, state.
- `import_items`: batchId, logicalId, type, schemaVersion, normalizedData, markdown, contentSha, mediaState, reviewStatus.
- `asset_versions`: versionNo, contentSha, mediaKey, sourceKind, sourceProvider, sourceItemId, approval.
- Unique `(projectId,sourceType,idempotencyKey)`; preserve historical batches.
- Asset IDs stable; a new markdown/PNG hash becomes new candidate version, never destructive update.
- Reimport of exact same content is no-op; imported file missing -> `PENDING_BINARY`; broken schema -> `INVALID` with precise error.
- SSE `imports.batch.updated`, `imports.item.ready`, `imports.item.reviewed`.

## API implementation notes
Internal handlers: `createImportBatch`, `appendImportItem`, `initiateObjectUpload`, `completeObjectUpload`, `finalizeBatch`, `reviewImportItem`. Shared services called by MCP, local bridge, and web UI. Authorization is checked in shared services, not just edge endpoints.

## Acceptance tests
- Work sends screenplay metadata with valid IDs -> review item appears; saved after approval.
- Work sends image manifest but no byte stream -> `PENDING_BINARY`, no fake thumbnail.
- Bridge drops character.md + PNG -> review item appears, duplicate scan no second item.
- Cross-workspace write denied; revoked MCP session denied; upload URL expires.
- Markdown references files outside root -> rejected; HTML script sanitized.
- Version 2 never mutates version 1 used in approved shot.
- Missing provider tool/permissions -> UI offers manual/Bridge fallback with accurate status.

## Work usage instruction template
> Read only the compact Film Studio project context through MCP. Create screenplay or asset Markdown with stable logical IDs. Use `film_push_*` to send the metadata as a **draft import**, not an approved asset. Upload actual images only if they are accessible as files to an authorized upload tool. If not, return the missing-image list and do not claim files were saved. Create a review batch and show its Film Studio review URL.
