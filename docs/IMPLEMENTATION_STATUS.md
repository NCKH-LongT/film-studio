# Implementation status — local pilot

Source baseline: `e84cb751b043f3a5ed52b317a817f3d39421be9e` on `main`. This status describes the current working tree. The milestone order follows [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md).

| Milestone | Implemented and locally exercised | Remaining for the roadmap exit criteria |
| --- | --- | --- |
| M0 | pnpm/Turborepo, Next.js, NestJS, Zod, Prisma migrations, Compose PostgreSQL/Redis/S3, JWT refresh, projects/workspace owner, film brief (nội dung, thể loại, độ dài, khán giả, phong cách, ngôn ngữ, khung hình), health, CI | Role invitation/management UI, generated OpenAPI client, lint/format gate |
| M1 | Shared import service for web/Bridge/MCP/Drive drafts, Markdown/JSON/YAML descriptors, PNG/JPEG/WebP, ZIP path/size checks, checksum/idempotency, review, immutable S3 versions and `PENDING_BINARY` for missing referenced images; Bridge pairing/watch/SQLite outbox | Virus scanning, full import preview/diff, real ChatGPT Work OAuth gateway |
| M2 | Four asset kinds, immutable versions, grouped Drive albums, image zoom/metadata/episode usage and pinned asset links | Dedicated asset detail/diff/continuity UI and provenance search |
| M3 | Episode/scene/shot CRUD, approved script snapshots, revision conflicts, work sessions and reviewable proposals, stale downstream shots, scene autosave and ID-based asset mention picker with pinned version | Film Bible UI, rich text editor, story-first/asset-first workflows, polished impact viewer |
| M4 | Mock text generation and gated Gemini/Claude/Grok text adapters; MCP nhận dàn ý phim có cấu trúc từ ChatGPT/Work làm bản nháp, review và revision guard | Provider capability registry, pricing/cost ledger, budget caps, cache; ChatGPT Work remote OAuth/HTTPS chưa có |
| M5 | First/last frame links, continuity DAG cycle guard và `STALE`; Mock tạo ảnh mẫu, MCP nhận metadata ảnh `PENDING_BINARY`, Web Upload/Bridge nạp tệp thật rồi review; catalog prompt ảnh C/P/B/F theo cảnh, ghép `REF` chính xác và nạp thư mục Drive theo tên catalog | Storyboard candidate UI hoàn chỉnh, truyền bytes ảnh từ ChatGPT nếu host hỗ trợ |
| M6 | Async mock video jobs, private takes, approval, actual-last-frame extraction | Verified Kling/Viggle live adapters, webhooks/polling and paid-provider cost audit |
| M7 | Editable timeline, approved takes, SRT subtitles, FFmpeg 9:16/16:9 export; 60-second MP4 verified with ffprobe | Audio mixing/SFX, proxy preview, richer timeline editing |
| M8 | Compose app profile, Jenkins build and same-server deployment using one Jenkins Secret File, cold volume backup/restore, worker restart and restore drills | Verify deployment on the target server; deployment approval and load/security audit |

## Test evidence

`pnpm check` and the production Compose build passed. Against local PostgreSQL, Redis, object storage and live workers, these integration scripts passed on the Compose stack: `test:smoke` (auth/import/private media/cross-workspace), `test:zip` (Markdown/JSON/YAML, missing binary and unsafe ZIP path), `test:production` (revision conflict and approved script snapshot), `test:episode` (EP01 with 3 scenes, 10 shots and three pinned asset kinds), `test:bridge`, `test:generation`, `test:frames`, `test:video`, `test:render` and `test:recovery`. The render script produced a 60.022-second MP4 and an SRT sidecar. The recovery script queued a job while its worker was stopped and completed it after restart. A cold backup/restore drill reverted the project count from 15 to the snapshot's 14, then the API and web health checks passed. MCP `initialize` returned HTTP 200 in local development mode. Browser capture verified scene autosave and an `@CHAR_LANTERN_001` mention with a pinned asset version. The test scripts create non-sensitive sample records and generated PNG/video fixtures.

`test:ai-studio` kiểm tra project brief, Mock plan idempotency/review, stale-brief conflict, ảnh mẫu private và Review Inbox. `test:mcp-ui` kiểm tra MCP Apps resource, project card, dàn ý từ MCP được duyệt, idempotency và `PENDING_BINARY`. Luồng ChatGPT/Work thực tế chưa được thử vì gateway local chưa có HTTPS/OAuth.

Screenshots: [dashboard](screenshots/01-dashboard.png), [asset library](screenshots/02-asset-library.png), [asset zoom](screenshots/05-asset-zoom.png), [script studio](screenshots/03-script-studio.png), [AI Studio](screenshots/04-ai-studio.png), [image prompt catalog](screenshots/06-image-prompt-catalog.png). They can be regenerated with `node scripts/capture-ui.mjs` while the Compose stack is running.

This is a functional local pilot, with the missing roadmap items above still open. Jenkins same-server deployment is configured in source but requires the production `.env` credential and an actual Jenkins run for verification. No paid generation has been attempted.

Drive import bổ sung API key server-side, quét public folder qua Redis job, nhóm ảnh theo folder và review trước khi thành AssetVersion. Unit test HTTP Google mock và `test:drive-group` với PostgreSQL/MinIO local đã qua; chưa thử tải từ một folder Google Drive thật vì chưa có URL/key công khai cho test.

Catalog prompt ảnh đọc bộ văn bản 59 mục, 23 cảnh do người dùng cung cấp; lưu theo revision trong Film Bible, ghép prompt asset/cảnh và kiểm tra đúng file `REF` từ AssetVersion đã duyệt. `pnpm check`, `test:image-prompts` với PostgreSQL/MinIO thật và ảnh chụp giao diện local đã qua. File mẫu ngắn nằm trong `examples/`; tệp người dùng không được commit. Xem [hướng dẫn prompt ảnh](IMAGE_PROMPT_CATALOG.md). Chưa kiểm thử tạo ảnh thật trong ChatGPT/Work hoặc tải từ một folder Drive thực tế.

Luồng [nhập hai tệp kịch bản và prompt ảnh](PRODUCTION_TWO_FILE_IMPORT.md) đã chạy với cặp tệp Martin do người dùng cung cấp: 20 tập, 23 cảnh, 1.200 giây, 59 thiết kế, 195 tham chiếu và 123 shot nháp lưu trong PostgreSQL. Unit test và `test:production-source` với PostgreSQL/MinIO thật kiểm tra map, idempotency, ảnh duyệt tự ghim, gói Viggle/Kling/Seedance và phân quyền workspace. Provider video vẫn chỉ xuất gói prompt/ảnh để thao tác thủ công; chưa có live adapter hay cuộc gọi trả phí.
