# Implementation status — local pilot

Source baseline: `e84cb751b043f3a5ed52b317a817f3d39421be9e` on `main`. This status describes the current working tree. The milestone order follows [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md).

| Milestone | Implemented and locally exercised | Remaining for the roadmap exit criteria |
| --- | --- | --- |
| M0 | pnpm/Turborepo, Next.js, NestJS, Zod, Prisma migrations, Compose PostgreSQL/Redis/S3, JWT refresh, projects/workspace owner, film brief (nội dung, thể loại, độ dài, khán giả, phong cách, ngôn ngữ, khung hình), health, CI | Role invitation/management UI, generated OpenAPI client, lint/format gate |
| M1 | Shared import service for web/Bridge/MCP drafts, Markdown/JSON/YAML descriptors, PNG/JPEG/WebP, ZIP path/size checks, checksum/idempotency, review, immutable S3 versions and `PENDING_BINARY` for missing referenced images; Bridge pairing/watch/SQLite outbox | Virus scanning, full import preview/diff, real ChatGPT Work OAuth gateway |
| M2 | Four asset kinds, immutable versions, gallery and pinned asset links | Dedicated asset detail/diff/continuity UI and provenance search |
| M3 | Episode/scene/shot CRUD, approved script snapshots, revision conflicts, work sessions and reviewable proposals, stale downstream shots, scene autosave and ID-based asset mention picker with pinned version | Film Bible UI, rich text editor, story-first/asset-first workflows, polished impact viewer |
| M4 | Mock text generation and gated Gemini/Claude/Grok text adapters; in-app AI Studio tạo outline/cảnh bằng mock hoặc OpenAI Responses API có structured output, queue/review và revision guard | Provider capability registry, pricing/cost ledger, budget caps, cache; OpenAI paid path chưa chạy do chưa có key |
| M5 | First/last frame links, continuity DAG cycle guard và `STALE`; AI Studio tạo ảnh ứng viên mock hoặc OpenAI Images API, xem trước và chuyển vào Review Inbox trước khi thành asset | Storyboard candidate UI hoàn chỉnh, các image adapter khác; OpenAI paid path chưa chạy do chưa có key |
| M6 | Async mock video jobs, private takes, approval, actual-last-frame extraction | Verified Kling/Viggle live adapters, webhooks/polling and paid-provider cost audit |
| M7 | Editable timeline, approved takes, SRT subtitles, FFmpeg 9:16/16:9 export; 60-second MP4 verified with ffprobe | Audio mixing/SFX, proxy preview, richer timeline editing |
| M8 | Compose app profile, Jenkins local integration pipeline, cold volume backup/restore, worker restart and restore drills | Production secret manager, deployment approval and load/security audit |

## Test evidence

`pnpm check` and the production Compose build passed. Against local PostgreSQL, Redis, object storage and live workers, these integration scripts passed on the Compose stack: `test:smoke` (auth/import/private media/cross-workspace), `test:zip` (Markdown/JSON/YAML, missing binary and unsafe ZIP path), `test:production` (revision conflict and approved script snapshot), `test:episode` (EP01 with 3 scenes, 10 shots and three pinned asset kinds), `test:bridge`, `test:generation`, `test:frames`, `test:video`, `test:render` and `test:recovery`. The render script produced a 60.022-second MP4 and an SRT sidecar. The recovery script queued a job while its worker was stopped and completed it after restart. A cold backup/restore drill reverted the project count from 15 to the snapshot's 14, then the API and web health checks passed. MCP `initialize` returned HTTP 200 in local development mode. Browser capture verified scene autosave and an `@CHAR_LANTERN_001` mention with a pinned asset version. The test scripts create non-sensitive sample records and generated PNG/video fixtures.

The newer `test:ai-studio` exercise passed on the live Compose stack: project brief create/update, paid-provider gate, plan idempotency and review, stale-brief conflict, three saved scenes, private image preview, AI import review and approved image asset. OpenAI paid requests were not run because no `OPENAI_API_KEY` is configured.

Screenshots: [dashboard](screenshots/01-dashboard.png), [asset library](screenshots/02-asset-library.png), [script studio](screenshots/03-script-studio.png), [AI Studio](screenshots/04-ai-studio.png). They can be regenerated with `node scripts/capture-ui.mjs` while the Compose stack is running.

This is a functional local pilot, with the missing roadmap items above still open. No external deployment or paid generation has been attempted.
