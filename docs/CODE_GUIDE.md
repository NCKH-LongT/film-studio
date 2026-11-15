# Hướng dẫn source và phát triển — AI Film Studio

Tài liệu này mô tả **pilot chạy local** trong repo. Xem [trạng thái triển khai](IMPLEMENTATION_STATUS.md) trước khi nhận một mốc M0–M8 là hoàn tất. Đặc tả sản phẩm nằm trong [roadmap](IMPLEMENTATION_ROADMAP.md) và các tài liệu thiết kế khác ở thư mục này.

## Bắt đầu phát triển

Yêu cầu: Node.js 22, Corepack/pnpm 12.18.0, Docker Compose, `jq`, `sha256sum` và khoảng 5 GB dung lượng trống. Sao chép cấu hình rồi thay `JWT_SECRET` bằng giá trị bí mật đủ dài. Không commit `.env`.

```bash
cp .env.example .env
docker compose up -d postgres redis minio
corepack enable
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm dev
```

Ứng dụng: <http://localhost:43180>; API: <http://localhost:43181/v1>; health: <http://localhost:43181/v1/health>; Swagger UI: <http://localhost:43181/v1/openapi>. Khi dùng Compose cho cả ứng dụng, chạy `docker compose build api` rồi `docker compose --profile app up -d --no-build`. Không chạy đồng thời host dev server và app containers vì cùng cổng.

## Cấu trúc repo

| Đường dẫn | Vai trò |
| --- | --- |
| [`apps/web`](../apps/web) | Next.js UI, route đăng nhập và proxy API; giữ access/refresh token trong cookie HttpOnly. |
| [`apps/api`](../apps/api) | NestJS `/v1`, xác thực, quyền workspace/project, import và duyệt, kịch bản, generation, video, timeline. Controller nhận request; service thực thi nghiệp vụ. |
| [`apps/ai-worker`](../apps/ai-worker) | Xử lý đề xuất văn bản mock hoặc provider được bật. |
| [`apps/media-worker`](../apps/media-worker) | Tạo video mock và trích actual last frame sau khi duyệt take. |
| [`apps/render-worker`](../apps/render-worker) | FFmpeg render MP4 từ approved takes và tạo SRT. |
| [`apps/local-bridge`](../apps/local-bridge) | CLI pair/scan/watch thư mục export; SQLite outbox cho lần đồng bộ tiếp theo. |
| [`apps/mcp-server`](../apps/mcp-server) | MCP HTTP chỉ cho local development, đọc trạng thái và gửi bản nháp. |
| [`packages/schemas`](../packages/schemas) | Zod schema dùng chung, parser tài liệu, checksum và kiểm tra đường dẫn. |
| [`packages/job-telemetry`](../packages/job-telemetry) | Nhật ký tiến độ job trong Redis, giới hạn số dòng và TTL. |
| [`prisma/schema.prisma`](../prisma/schema.prisma) | Mô hình dữ liệu; [`prisma/migrations`](../prisma/migrations) chứa migration có thứ tự. |
| [`tests`](../tests) | Unit/schema và hành trình tích hợp với dịch vụ thật. |
| [`examples`](../examples) | Gói import mẫu không nhạy cảm. |

Luồng chính: Web/Bridge/MCP → API service → PostgreSQL (trạng thái, revision, liên kết) + kho S3 tương thích (media) + Redis/BullMQ (job) → worker → người dùng duyệt. Web proxy tại `apps/web/src/app/api/studio/[...path]/route.ts` chuyển cookie thành Bearer token; Bridge và MCP gọi `/v1` trực tiếp. Trong Compose, service tên `minio` dùng Silo S3 tương thích.

## Ranh giới nghiệp vụ

Quản trị tài khoản dùng role hệ thống `ADMIN`/`USER` trên `User`; quyền workspace `OWNER`/`EDITOR`/`REVIEWER`/`VIEWER` vẫn riêng. Xem [khởi tạo admin và quản lý user](ADMIN_USERS.md).

1. **Import:** `ImportBatch` và `ImportItem` nhận bản nháp từ Web Upload, ZIP, Bridge hoặc MCP. API kiểm tra định dạng, đường dẫn, checksum, idempotency và quyền project. Chỉ khi người dùng `approve`, service mới tạo `AssetVersion` bất biến. Nếu manifest cần ảnh mà chưa có bytes, item ở `PENDING_BINARY` và chưa thể duyệt. Xem `studio.service.ts`, `zip.ts`, `packages/schemas`.
   - Drive công khai: `POST /v1/projects/:id/drive-imports` xếp job BullMQ trên API, quét Nhân vật/Props/Bối cảnh, tải ảnh qua Google Drive API với `GOOGLE_DRIVE_API_KEY` và tạo item bằng cùng `StudioService`. Item vẫn cần người dùng duyệt; ID thư mục con gom nhiều ảnh thành một asset. Xem [thiết kế và vận hành Drive](DRIVE_ASSET_IMPORT.md).
   - Bộ prompt ảnh C/P/B/F: `packages/schemas/src/image-prompts.ts` đọc catalog, ghép phong cách chung với mục/cảnh và tính tên `REF`; API lưu catalog có revision trong `Project.bible`, tạo item `PENDING_BINARY` và đối chiếu bản asset đã duyệt theo tên file chính xác. Drive nhận thêm thư mục cấp gốc khớp tên catalog. Xem [quy tắc prompt ảnh](IMAGE_PROMPT_CATALOG.md).
   - Cặp kịch bản và prompt ảnh: `production-import.ts` + `production-map.ts` tạo cấu trúc Episode/Scene/Shot cùng `ReferenceDesign`/`SceneReference`; duyệt ảnh tự ghim `AssetVersion` đúng tên vào cảnh. `production-video.service.ts` tạo gói prompt per-shot Viggle/Kling/Seedance để bàn giao thủ công. Xem [luồng nhập hai tệp](PRODUCTION_TWO_FILE_IMPORT.md).
2. **Tài sản và kịch bản:** `Asset` có stable `logicalId`, nhiều `AssetVersion`; `Scene`/`Shot` tham chiếu version ID qua `StoryAssetLink`/`ShotFrame`. `Scene.revision` được so với `expectedRevision` khi lưu. Duyệt episode tạo `ScriptVersion` snapshot; work session và script proposal đợi người dùng review. Xem `production.service.ts`.
3. **Generation:** `GenerationJob` có `idempotencyKey`, trạng thái và dữ liệu đầu vào/đầu ra. BullMQ dùng Redis, worker xử lý retry. Đề xuất văn bản là bản nháp để review; video pilot chỉ có provider `mock`, cần script đã duyệt và first frame. Xem `generation.service.ts`, `video.service.ts`, `apps/*-worker`.
   - Kịch bản theo mẫu BytePlus từ ChatGPT/Work hoặc văn bản dán thủ công đi qua `parseByteplusScript` trong `packages/schemas`, endpoint `/projects/:id/ai/scripts/byteplus` và cùng luồng review plan. Xem [quy tắc và giới hạn](BYTEPLUS_SCRIPT_WORKFLOW.md).
   - `AiStudioService` nhận plan có cấu trúc từ MCP hoặc prompt Mock để kiểm tra quy trình. `ai-studio-jobs.ts` chỉ tạo dữ liệu mẫu; không gọi OpenAI API. Duyệt plan tạo Episode/Scene và lưu outline vào Film Bible trong transaction; nếu brief project đã đổi thì trả `PROJECT_CHANGED_REGENERATE_PLAN`. Ảnh ứng viên Mock nằm trong S3, có endpoint xem riêng theo quyền project. Metadata ảnh qua MCP thiếu bytes là `PENDING_BINARY`; MCP không có quyền duyệt. Worker AI trong Compose phải dùng `S3_ENDPOINT=http://minio:9000`.
4. **Timeline:** chỉ lấy take đã duyệt. Lưu timeline tạo `TimelineVersion`, render là `RenderJob`, kết quả MP4/SRT được phục vụ qua API có kiểm tra quyền. Phụ đề được nhận dạng từ âm thanh take bằng Whisper chạy nội bộ, sau đó có thể chỉnh trước khi render; xem [hướng dẫn phụ đề Timeline](TIMELINE_SUBTITLES.md), `timeline.service.ts`, `media-worker`, `render-worker`.
   - Tab **Tác vụ** dùng `JobMonitorService` đọc trạng thái từ PostgreSQL và log tạm từ Redis. Worker gọi `jobTelemetry.append` theo các mốc xử lý. Log có TTL; xóa project gọi `purgeProject`. Xem [hướng dẫn theo dõi job](JOB_MONITOR.md).
5. **Quyền và media:** mỗi đường Web/Bridge/MCP phải đi qua cùng service kiểm tra workspace/project. Media lấy qua endpoint có Bearer token hoặc proxy cookie; không đưa S3 key hoặc secret vào URL công khai. MCP không có tool duyệt nội dung; tool chia sẻ album đã duyệt chỉ dùng khi người dùng yêu cầu và công bố album cho mọi tài khoản Film Studio. Xem [hướng dẫn MCP và AI bên ngoài](PROJECT_AND_EXTERNAL_AI_MCP.md).

Xóa project và duyệt hàng loạt dùng `ProjectDeletionService`, `StudioService.reviewItems`, `ProductionService.approveEpisodes`; giao diện tại `ProjectDeleteDialog`, `ReviewInboxPanel`, `ScriptStudio`. Duyệt script tạo snapshot theo tập bao gồm cảnh và shot. Xem [vòng đời project và API](PROJECT_LIFECYCLE_AND_BATCH_REVIEW.md). MCP `film_get_prompt_template` chỉ đọc các mẫu trong `apps/web/public/templates` để Work có thể dùng đúng định dạng nguồn.

Xuất/nhập lại kịch bản của project hiện tại dùng `ScriptTransferService`, schema chung trong `packages/schemas/src/script-transfer.ts` và giao diện `ScriptTransferPanel`. Xem [định dạng JSON và quy trình ghi đè](SCRIPT_TRANSFER.md).

Các model quan trọng: `User`, `Workspace`, `WorkspaceMember`, `Project`, `ImportBatch`, `ImportItem`, `Asset`, `AssetVersion`, `Episode`, `Scene`, `Shot`, `ScriptVersion`, `StoryAssetLink`, `WorkSession`, `ScriptChangeProposal`, `ShotFrame`, `FrameDependency`, `GenerationJob`, `VideoTake`, `TimelineVersion`, `RenderJob` và `AuditLog`.

## API và schema

Tất cả endpoint API có tiền tố `/v1`. Các nhóm hiện có: `/auth`, `/projects`, `/imports`, `/assets`, `/episodes`, `/scenes`, `/shots`, `/jobs`, `/takes`, `/renders`, `/work-sessions`, `/proposals` và `/bridge`. Controller là nguồn xác định route cụ thể; mở Swagger UI để xem danh sách đang chạy. `packages/schemas` sở hữu schema Zod dùng chung, nhưng OpenAPI/client frontend sinh tự động **chưa hoàn thiện**. Khi sửa API, cập nhật schema, controller/service, migration nếu đổi dữ liệu, UI và kiểm thử của luồng tương ứng trong cùng thay đổi.

Quy trình sửa dữ liệu:

```bash
# Sau khi sửa prisma/schema.prisma, tạo migration có tên rõ nghĩa.
pnpm db:dev --name ten_thay_doi
pnpm db:generate
pnpm check
```

`db:dev` dùng khi phát triển; `pnpm db:migrate` áp dụng migration đã commit trên môi trường chạy. Không sửa migration đã được áp dụng; tạo migration mới. Mẫu request đang dùng có `idempotencyKey` với import/generation/render và `expectedRevision` hoặc `baseRevision` cho sửa kịch bản. Giữ các cơ chế này khi thêm đường nhập hay worker mới.

Brief phim nằm trực tiếp trên `Project`: tên, synopsis, genre, targetDurationMin, audience, visualStyle, language, aspectRatio. Tạo bằng `POST /v1/projects`; chỉnh bằng `PATCH /v1/projects/:id` với quyền EDITOR. MCP gửi dàn ý qua `POST /v1/projects/:id/mcp/plans`; form Mock dùng `POST /v1/projects/:id/ai/plans` và `/ai/images`. Duyệt qua `POST /v1/ai/jobs/:id/review`; danh sách dùng `GET /v1/projects/:id/jobs`. Kết quả luôn cần người dùng review. Ảnh sau khi gửi sang Review Inbox vẫn chưa là asset cho đến khi duyệt item.

## Kiểm thử và dữ liệu mẫu

`pnpm check` chạy typecheck, unit tests và build. Khi API, PostgreSQL, Redis, object store và ba worker đang chạy, chạy các bài tích hợp liên quan:

```bash
pnpm test:smoke
pnpm test:ai-studio
pnpm test:image-prompts
pnpm test:production-source
pnpm test:mcp-ui
pnpm test:zip
pnpm test:production
pnpm test:episode
pnpm test:bridge
pnpm test:generation
pnpm test:frames
pnpm test:video
pnpm test:render
pnpm test:recovery
API_URL=http://127.0.0.1:43181 node --env-file=.env tests/project-lifecycle.mjs
```

`test:render` kiểm tra MP4 khoảng 60 giây bằng `ffprobe`; các bài tích hợp tạo user/project dùng thử trong DB local. `node scripts/capture-ui.mjs` kiểm tra autosave và asset mention trên browser rồi ghi ảnh vào [`docs/screenshots`](screenshots). `node examples/make-sample-import.mjs /tmp/film-sample` tạo gói nhập mẫu.

`node scripts/import-reference-folder.mjs --folder PATH --project PROJECT_ID --origin HTTPS_URL --approve` nhập bộ ảnh local vào đúng dự án qua Web API. Script kiểm tra tên ảnh với catalog, dùng batch key ổn định, bỏ qua ảnh đã tải khi chạy lại, duyệt từng lô tối đa 100 item và gọi `production-map/resolve`. Hướng dẫn cho người dùng nằm trong [DRIVE_ASSET_IMPORT.md](DRIVE_ASSET_IMPORT.md).

## Cấu hình và giới hạn hiện tại

`.env.example` liệt kê cổng, `DATABASE_URL`, `REDIS_URL`, `S3_*`, `JWT_SECRET`, kích thước upload, concurrency và cờ provider. Mặc định `ENABLE_PAID_PROVIDERS=false`; adapter Gemini/Claude/Grok có cổng riêng theo roadmap. Luồng ChatGPT/Work dùng MCP Apps UI và MCP tools, không dùng OpenAI API key. `MCP_LOCAL_DEV=true` chỉ cho gateway trên loopback; kết nối Work từ xa còn cần HTTPS/OAuth và kiểm tra quyền tài khoản. Xem [kiến trúc và cách thử MCP Apps UI](MCP_APPS_UI.md). Kling/Viggle live adapter, sổ chi phí và budget chưa có.

Jenkinsfile chạy unit test, typecheck và build Docker rồi deploy nhánh `main` trên cùng server; xem [cấu hình Jenkins và server](JENKINS_DEPLOY.md). Các bài kiểm thử tích hợp chạy riêng bằng `pnpm test:*`. GitHub Actions chạy static checks. Backup/restore là snapshot lạnh của Compose volumes; xem [hướng dẫn sử dụng](USER_GUIDE.md#sao-lưu-và-phục-hồi) trước khi thử phục hồi.
