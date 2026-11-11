# Film Studio — Source Build Roadmap and Maintainability Rules
**Status**: execution plan for Codex / development team

## Delivery order (strict)
### M0 — Foundation
- Init pnpm/Turborepo monorepo; Next.js web, NestJS API, shared zod/OpenAPI types.
- Compose services: Postgres, Redis, MinIO, API/Web; environment templates and DB migrations.
- Auth/workspaces/projects, RBAC and permissions tests; CI lint, format, typecheck, unit.
- Setup coding standards, base UI theme, navigation shell, health endpoints.
**Exit:** one user can log in, create a project, reload and see persisted project.

### M1 — Unified Ingestion (priority)
- DB ImportBatch/ImportItem, asset entities and immutable revisions.
- Web file/ZIP importer + Markdown/YAML parser + review queue with statuses.
- Secure storage upload, checksums, duplicate handling, file type guard.
- Desktop Bridge folder watcher + outbox as an optional runtime.
- MCP Gateway scaffolding with scoped tools for metadata and import batch; Work integration feature flagged until capabilities verified.
- Add read-only `film_get_project_state` and `film_get_work_packet` prototypes so Work can discover the latest approved script and ongoing production tasks.
**Exit:** Markdown+PNG from web/Bridge -> pending review -> approve -> persistent asset preview. Work metadata accepted and binary missing gracefully handled.

### M2 — Film Asset Studio
- Character/Prop/Location/Costume CRUD, AI/API image optional, master/variant, version diff, usage links, locking.
- Import provenance, ref gallery, scene state/costume continuity.
**Exit:** 3 different asset types are usable and pinned by version in an example scene.

### M3 — Script Studio MVP
- Film Bible, Episode/Scene/Shot structured editor, rich `@asset` mentions, autosave, versions.
- Finish bidirectional Work MCP: durable project state/tasks, WorkSession, optimistic script patch proposals and Review Inbox, following `docs/CHATGPT_WORK_BIDIRECTIONAL_MCP.md`.
- Story-first extraction and asset-first constrained story creation via mock provider.
- Review generation proposals, script diff and impact viewer.
**Exit:** one film EP01 with 3 scenes and 10 shots; all references remain valid after reload.

### M4 — Multi LLM & Prompt Optimizer
- Gemini, Claude, Grok adapter for **text**; dynamically validated capabilities for images/video.
- Prompt templates, relevant-context packet, JSON schema outputs, cache, quotas, token/cost ledger.
- Native provider caching where supported, stale result handling, retries.
**Exit:** user changes provider from UI, generated script suggestion appears as diff, budget caps effective.

### M5 — Storyboard & First/Last Frame
- Image generation adapters via verified supported providers.
- Approve frame candidates; expected vs actual last, DAG dependencies, stale marking.
**Exit:** first/last frames saved and linked for 3-shot sequence, no silent overwrite.

### M6 — Video Jobs
- Implement Kling 3.0 first/last-frame and Viggle H3 Reference-to-Video / Remix adapters per `docs/VIDEO_PROVIDERS_VIGGLE_KLING.md`.
- Verified Veo/Viggle/Kling provider adapters with capability checks; async queue/webhooks/polling, takes, reviews, extract frames.
**Exit:** at least 3 shots produce/receive candidate video and selection is preserved.

### M7 — Post-production
- Editable timeline, audio/SFX/subtitles, Remotion/FFmpeg workers, previews/proxy, export MP4 9:16/16:9.
**Exit:** create a coherent 60-second film from approved clips and export valid MP4.

### M8 — Production Readiness
- Jenkins deploy with approval, secrets, backup and restore, observability, logs, security audit, load tests, migration rollback.
**Exit:** fresh deploy and recovery tested; no data loss on worker restart; admin can audit generation costs.

## Codebase conventions
1. **Domain boundaries**: `assets`, `script`, `production`, `generation`, `review`, `integrations`, `billing`. No direct cross-module table writes except through domain services.
2. **Ports & Adapters**: common provider interface, replaceable provider adapters, business layer unaware of provider-specific JSON.
3. **One source of truth**: shared Zod schemas and API contracts, Prisma migrations; don't duplicate types as unvalidated UI local definitions.
4. **Explicit migrations**: schemaVersion on imported assets, story JSON, generated outputs; migration tests support backward compatibility.
5. **Non-destructive editing**: approved outputs immutable, edit creates version, downstream stale flags, undo/redo.
6. **Testability**: adapter mock/fake provider in CI; no billable calls in tests. End-to-end tests on real local Postgres/MinIO/Redis.
7. **Observability**: job IDs, trace IDs, status, cost, error category; redact API keys and private prompts by default.
8. **Extensibility**: capability registry for models, feature flags, per-workspace settings, validated provider parameters.
9. **Security**: RBAC at API service, content sanitization, file scanning, signed upload URLs, idempotency, SSRF/path protection.
10. **Performance**: scoped LLM context, media proxy thumbnails, lazy loading, virtualized shot lists, background jobs for expensive work.
11. **No overengineering**: monolith API with 3 worker types to start; no Kafka/gRPC unless scale measurements justify.
12. **No secret leakage**: never commit .env, tokens, image generated outputs, media caches, local bridge paired device keys.

## Pull request template
- Goal and domain slice
- Migration/API/schema changes
- UI states and screenshots
- Acceptance demo commands
- Tests run
- Privacy/security considerations
- Estimated provider costs (if affected)
- Rollback/flag behavior

## Handoff instructions for AI coding agent
Start with README and the three docs:
- `docs/AI_FILM_STUDIO_MASTER_PLAN.md`
- `docs/WORK_AND_MCP_INTEGRATION.md`
- `docs/SCRIPT_STUDIO_UX_AND_DOMAIN.md`
Then implement M0 + M1 only, using mocks for any provider not yet authenticated. Do not treat documentation as working source. Don't build full video pipeline before asset intake+script editor can be tested. Commit by milestone and provide running screenshots, test logs and example imported assets.

## UX / development checklist
- [ ] Empty state and create film wizard
- [ ] Project navigation, status and autosave indicator
- [ ] Asset grid, individual master/detail, version history
- [ ] Review Inbox with diff, media state, approve/reject
- [ ] Episode/Scene/Shot tree and script editor
- [ ] `@asset` mentions, search, keyboard, thumbnail preview
- [ ] Side inspector for props, locations, cast and continuity
- [ ] AI provider choice, prompt preview, token/cost estimate
- [ ] Generation diff + apply selected changes
- [ ] Stale dependency visualization
- [ ] Mobile read/review and desktop edit
- [ ] Unit/integration/e2e and backup/restore verification
