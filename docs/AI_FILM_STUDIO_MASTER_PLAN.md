# AI FILM STUDIO — MASTER IMPLEMENTATION PLAN
> Repo: https://github.com/NCKH-LongT/film-studio  
> Phiên bản: 1.0 — 2026-11-11  
> Trạng thái: Đặc tả triển khai cho Codex / coding agent. **Đây là blueprint, chưa phải source ứng dụng chạy được.**

## 0. Mục tiêu và nguyên tắc

Xây dựng web app quản lý pipeline sản xuất phim AI: Idea → Series Bible → Characters / Props / Locations / Costumes → Screenplay → Scene/Shot Breakdown → Storyboard → First/Last Frame → Video Takes → Timeline/Post-production → Render/Publish.

**Yêu cầu bắt buộc:**
- Nội dung và hình ảnh có thể sinh từ (A) ChatGPT Desktop / Work / Codex qua thư mục output cục bộ, (B) Gemini API, (C) Claude API, (D) Grok API, (E) provider bổ sung; mọi provider đều thay đổi từ UI.
- Desktop **không phải** endpoint API tự động của ChatGPT cá nhân. Không scrape chat, cookie, database nội bộ, lịch sử trò chuyện, thư mục cache của ChatGPT; không giả định ChatGPT Projects có đường dẫn ổ đĩa.
- Local Bridge chỉ đọc thư mục **người dùng chủ động chọn** chứa các artifact đã xuất/được Work/Codex ghi ra. Nếu môi trường không cho ghi trực tiếp, người dùng tải ảnh/JSON/MD xuống folder hoặc upload thủ công.
- Tất cả tài nguyên tạo/import phải có review, version, provenance, kiểm tra nhất quán, lưu server sau khi được xác nhận.
- Không tự phát tán video/ảnh vào repo Git; chỉ push source, docs và ví dụ giả lập. Secrets trong server secrets, media nằm MinIO/S3.
- Tiết kiệm token: không gửi nguyên lịch sử, sử dụng dữ liệu có cấu trúc, incremental context, hash caching, context theo scene/shot, prompt template versioning, smart routing theo độ phức tạp.
- Một project phim có thể tạo nhiều tập; thay đổi asset không được âm thầm thay đổi shot đã approved.

## 1. Kiến trúc tổng thể

```text
[ChatGPT Desktop (Work/Codex), cho phép truy cập local workspace]
       | xuất screenplay.json + asset manifest + ảnh -> LOCAL OUTPUT ROOT
       v
[Local Bridge: filesystem watcher + validator + checksum + upload]
       | HTTPS / OAuth device pairing / signed requests
       v
[Next.js Web UI] <---- SSE / Websocket ----> [NestJS API]
   | Review Inbox / Assets / Script / Storyboard / Timeline |
   +-----------------------> PostgreSQL (metadata + revisions)
   +-----------------------> MinIO/S3 (images/videos/audio)
   +-----------------------> Redis/BullMQ (queues + retries)
                                              |
                     +------------------------+-----------------------+
                     |                                                |
            [AI Worker / provider adapters]                  [Render Worker]
             Gemini / Claude / xAI / Viggle                 FFmpeg + Remotion
                     |
                Provider capabilities,
                job poller + cost ledger
```

**Phân tách trách nhiệm:**
1. Web browser KHÔNG có quyền tự trỏ đường dẫn máy tính tùy ý để server đọc; Chrome chỉ cho phép người dùng chọn file/folder theo các API được hỗ trợ, có giới hạn quyền. Với bản triển khai thực tế, Bridge là nguồn đọc folder.
2. Local Bridge chạy tại máy chứa folder, có cấu hình path do user chọn và chỉ upload allowlist đã xác nhận. Backend chạy máy khác vẫn nhận được file qua HTTPS.
3. Backend không biết và không lưu absolute path nhạy cảm từ máy người dùng; chỉ lưu local source ID, logical project path và manifest.
4. API providers trả về jobs/assets; backend chịu trách nhiệm download kết quả về storage nhanh nhất phù hợp hạn URL, không dùng URL tạm làm canonical asset.
5. Tạo phim bản cuối render server-side; không bắt browser encode hàng trăm shot.

## 2. Tech stack / mono-repo

- Node.js LTS, pnpm workspace, Turborepo, TypeScript strict.
- Frontend: Next.js App Router, React, Tailwind, shadcn/ui, Zustand, TanStack Query; editor TipTap cho @asset mention; custom timeline UI.
- Backend: NestJS, Prisma, PostgreSQL; auth JWT/refresh + RBAC; OpenAPI.
- Storage: MinIO local, S3-compatible prod; signed upload/download, virus/MIME inspection.
- Queue: Redis + BullMQ với concurrency mỗi provider, exponential backoff, dead-letter.
- Worker: AI worker (API provider), media worker (FFmpeg/ffprobe), render worker (Remotion).
- Bridge: Node.js TypeScript CLI + optional tray UI sau MVP; chokidar, zod, sha256, undici; SQLite local outbox.
- CI/CD: Docker Compose dev/prod, Jenkins pipeline, lint/typecheck/unit/integration/e2e, migrations có kiểm soát.
- Logs/audit: Pino structured logs, request/job IDs; telemetry optional OpenTelemetry.

## 3. Cây thư mục source bắt buộc

```text
film-studio/
├── apps/
│   ├── web/src/
│   │   ├── app/(studio)/projects/[projectId]/
│   │   ├── features/{dashboard,story-editor,asset-library,character-studio,prop-studio,location-studio,costumes,review-inbox,storyboard,frame-manager,video-generator,timeline,settings,render}/
│   │   ├── components/   ├── stores/   └── lib/
│   ├── api/src/
│   │   ├── modules/{auth,workspaces,projects,episodes,scripts,scenes,shots,assets,asset-variants,story-links,story-states,local-imports,providers,generations,prompts,jobs,timelines,renders,costs,settings,audit}/
│   │   ├── common/       └── main.ts
│   ├── ai-worker/src/{processors,adapters,services}/
│   ├── media-worker/src/{extract,transcode,inspect,qc}/
│   ├── render-worker/src/{compositions,processors}/
│   └── local-bridge/src/{cli,config,watcher,validation,manifest,outbox,api-client,security}/
├── packages/
│   ├── schemas/src/        # zod / shared TS types / JSON Schema
│   ├── ai-providers/src/{core,gemini,anthropic,xai,google-video,viggle,registry}/
│   ├── prompt-templates/{concept,screenplay,asset,shot,storyboard,video}/
│   ├── asset-manifest/      ├── timeline-engine/
│   ├── media-utils/         └── config/
├── prisma/{schema.prisma,migrations,seed.ts}
├── infra/{docker,nginx,jenkins,monitoring}/
├── docs/{architecture,contracts,workflows,security,testing}/
├── examples/desktop-project/
├── tests/{unit,integration,e2e,fixtures}/
├── docker-compose.yml       ├── docker-compose.prod.yml
├── Jenkinsfile              ├── .env.example
├── pnpm-workspace.yaml      ├── turbo.json
└── README.md
```

Khởi tạo từng package với package.json, tsconfig, ESLint, Prettier, test skeleton. Dùng cấu hình chung, không copy utility lung tung.

## 4. Local Bridge: kết nối ChatGPT Desktop / Work / Codex

### 4.1 Định nghĩa trải nghiệm người dùng

- Film Studio Web > Settings > Desktop Connections > **Pair a Local Bridge**.
- Cài/chạy bridge trên máy, đăng nhập/pair bằng **mã thiết bị ngắn hạn** do backend phát; token giới hạn scope theo workspace và thiết bị, có revoke/rotate.
- Trong Bridge, user chọn thư mục output phim, ví dụ `~/FilmStudioProjects/lia-reborn`. Validate thư mục, cấp quyền rõ ràng.
- Mở ChatGPT Desktop > Work hoặc Codex > chọn **chính folder này** khi tính năng local folder khả dụng. Prompt ChatGPT/Work để tạo JSON và ảnh trong cấu trúc dưới. Nếu không ghi được, download/save file thủ công đúng cấu trúc.
- User nhấn **Scan** hoặc bật **Watch**; bridge quét artifact hoàn tất, gửi manifest + checksum; web hiển thị Review Inbox; user chấp thuận trước khi asset được duyệt/áp dụng.
- Cần hỗ trợ import bằng drag-drop ZIP, ảnh, .md, .json để dùng trên máy không cài Bridge.

### 4.2 Cấu trúc folder output chuẩn

```text
~/FilmStudioProjects/lia-reborn/
├── film-project.json
├── bible/
│   ├── series-bible.md
│   ├── characters.json
│   ├── props.json
│   └── locations.json
├── episodes/
│   └── EP01/
│       ├── episode.json
│       ├── screenplay.md
│       ├── scenes.json
│       └── shots.json
├── assets/
│   ├── characters/CHAR_LIA_001/master.png
│   ├── characters/CHAR_LIA_001/profile.png
│   ├── locations/LOC_OFFICE_001/background.png
│   ├── props/PROP_JADE_001/master.png
│   └── costumes/COSTUME_LIA_001/master.png
├── manifests/
│   └── export-manifest.json
└── .filmstudio/
    └── bridge-state.json   # LOCAL ONLY, ignored
```

**Quan trọng:** Folder trên là *workspace xuất file do người dùng tự chọn*, không phải đường dẫn mặc định nội bộ ChatGPT. Một ChatGPT Project trên cloud không cung cấp tự động nội dung hội thoại cho Bridge.

### 4.3 Export manifest contract mẫu

```json
{
  "schemaVersion": "1.0",
  "projectKey": "lia-reborn",
  "exportId": "export-20261111-001",
  "source": "chatgpt-desktop-manual",
  "createdAt": "2026-11-11T00:00:00Z",
  "items": [
    {
      "logicalId": "CHAR_LIA_001",
      "type": "character_image",
      "path": "assets/characters/CHAR_LIA_001/master.png",
      "mime": "image/png",
      "sha256": "<BRIDGE_COMPUTES_CHECKSUM>",
      "status": "candidate"
    },
    {
      "logicalId": "EP01_SCRIPT",
      "type": "screenplay",
      "path": "episodes/EP01/screenplay.md",
      "mime": "text/markdown",
      "sha256": "<BRIDGE_COMPUTES_CHECKSUM>",
      "status": "candidate"
    }
  ]
}
```

Bridge tính checksum thực tế, không tin checksum user khai; dùng Zod/JSON Schema validate. JSON schemaVersion + backward compatible importer. Khi file chưa ghi xong, dùng atomic rename `*.tmp -> final` hoặc đợi size/mtime ổn định và kiểm tra manifest. Deduplicate theo hash + project + logicalId/version. Cơ chế outbox SQLite để retry khi mất mạng.

### 4.4 Security cho bridge

- Không mở filesystem server theo raw path từ web. Không cho path traversal `../`, absolute path trong manifest, symlinks thoát root, hidden secrets, file thực thi.
- Bridge `realpath` mọi file và bảo đảm nằm trong root đã authorize; MIME sniffing, magic bytes; allowlist png,jpg,webp,md,json,wav,mp3,mp4. File size/total quota cấu hình.
- Không tự đọc `~/.config`, cookies, profile/cache ChatGPT, browser databases, tokens; không có tính năng scrape cuộc hội thoại.
- Upload HTTPS theo chunk/signed URL, checksum verify tại server, rate limit, idempotency; encrypt token cục bộ nếu có keychain, hỗ trợ revoke từ web.
- Preview/approve trước khi publish; chưa duyệt nằm ở `import_candidates`, không ghi đè asset đã khóa.
- Bridge không gửi raw prompt/chat history trừ khi user xuất thành artifact rõ ràng.

### 4.5 API đồng bộ

```text
POST   /v1/bridge/pair/start
POST   /v1/bridge/pair/complete
POST   /v1/bridge/devices/:id/revoke
POST   /v1/imports/batches
POST   /v1/imports/batches/:id/items
POST   /v1/imports/batches/:id/uploads/sign
POST   /v1/imports/batches/:id/complete
GET    /v1/projects/:id/imports?status=pending
POST   /v1/imports/items/:id/approve
POST   /v1/imports/items/:id/reject
GET    /v1/projects/:id/assets
```

Test: insert/update, offline retry, duplicate, symlink escape, invalid mime, oversized file, broken JSON, wrong project, auth revoked, interrupted upload, restart bridge.

## 5. Asset Studio — Character / Props / Locations / Costumes

Mỗi asset có: `id,projectId,type,name,description,masterVersionId,approvalStatus,identityFingerprint?,tags,createdAt`. `asset_versions` có `storageKey,sha256,sourceKind,sourceProvider,model,promptTemplateVersion,generationParams,referenceAssetVersionIds`.

Modules:
- Character Creator: master portrait, front/side/3-4 pose, traits, wardrobe, expressions, voice profile, identity lock; trạng thái theo câu chuyện.
- Prop Creator: ảnh chuẩn, chất liệu, kích cỡ, owner, damaged/undamaged variant.
- Location/Background Creator: wide/master shot, góc camera, ngày/đêm, weather, lighting, continuity notes.
- Costume Creator: liên kết character, outfit variants, theo scene/tập.
- Asset Gallery: grid/list, filter, duplicate, versions, approved/rejected, provenance, nơi đang dùng.
- Reference Selector: tối đa N ảnh theo capabilities từng provider, cảnh báo nếu vượt.

Không nhầm **Identity Lock** với bảo đảm AI giống 100%; kiểm tra bằng reference và human review. Asset approved được pin version khi dùng trong cảnh.

## 6. Story Editor + `@asset` liên kết dữ liệu

Use TipTap Mention extension (hoặc editor tương đương) để chèn node có `assetId,assetVersionId,displayName,role` chứ không chỉ string. Story text, Scenes, Shots được version hóa; editor hiển thị side panel ảnh đang liên kết.

Hai flow:
1. `Story -> Assets`: nhập outline; provider trích nhân vật / prop / background; làm diff với Asset Library; đề xuất tạo asset thiếu, không tự tạo trùng.
2. `Assets -> Story`: chọn bộ asset đã approved và constraints; LLM viết outline/kịch bản sử dụng đúng IDs; không bịa asset nếu `strictAssetMode=true`.

`story_asset_links` có `storyNodeId, assetId, pinnedVersionId, role`. `scene_asset_states` có `sceneId, assetId, costumeVariantId, condition, owner, propLocation, notes`. Track continuity từng tập.

### Output script

```json
{
  "episodeId": "EP01",
  "version": 1,
  "scenes": [
    {
      "sceneId": "EP01-S03",
      "locationAssetId": "LOC_OFFICE_001",
      "shotIds": ["EP01-S03-SH01"]
    }
  ],
  "shots": [
    {
      "shotId": "EP01-S03-SH01",
      "durationSeconds": 6,
      "characterAssetIds": ["CHAR_LIA_001"],
      "propAssetIds": ["PROP_JADE_001"],
      "description": "Lia picks up a jade pendant",
      "dialogue": "This time I choose my destiny.",
      "camera": {"type":"medium","movement":"dolly_in"},
      "firstFrameId": null,
      "lastFrameId": null,
      "approvedVideoTakeId": null
    }
  ]
}
```

Validate IDs tồn tại, scene owns shot, duration >0, không trùng ID, camera fields enum, asset availability/approval.

## 7. Prompt Composer & chiến lược tiết kiệm token

Composer xây context packet riêng **mỗi operation**, không nhồi toàn bộ phim:
- Concept: concept brief + constraints (không kèm ảnh).
- Series outline: bible rút gọn + episode targets.
- Episode script: series facts summary + character cards liên quan + previous episode handoff.
- Scene: scene summary + location card + participating characters + relevant props + continuity states.
- Shot: 1 shot + approved asset/version refs + camera style + video capability; không gửi chi tiết các shot khác ngoại trừ previous/next continuity ngắn.
- Image / video prompt: structured fields, giới hạn length; attach ảnh tham chiếu **chỉ khi model hỗ trợ và cần**.

### Token control policy

1. **Local-first deterministic**: parse metadata/format/conversion/hash/diff via TypeScript, không gọi LLM.
2. **Route by task**: dùng model rẻ cho classification, extraction, simple JSON, revisions nhỏ; model mạnh cho drama rewrite, continuity conflicts.
3. **Context shaping**: mỗi request chỉ lấy approved relevant assets; `SeriesBibleSummary` tối đa giới hạn cấu hình; scene summaries thay full transcript.
4. **Incremental editing**: yêu cầu model trả JSON Patch/scene delta, không regenerate 30 tập.
5. **Caching**: `cacheKey=SHA256(provider+model+templateVersion+schemaVersion+normalizedInputs+assetVersionHashes+generationParams)`; không cache tùy tiện output có randomness hoặc dữ liệu đã thay đổi.
6. **Provider native caching**: tận dụng prompt/context cache của API nếu nhà cung cấp/model hỗ trợ; theo dõi hit/miss, TTL, pricing và tránh giả định tất cả provider có cùng cơ chế.
7. **Output budget**: max output tokens, output JSON schema, không giải thích lan man, retry JSON repair tối đa cấu hình.
8. **Budget gating**: estimate before send, hard limit per project/episode; explicit approval nếu vượt.
9. **Image refs**: không base64 ảnh trong prompt text. Truyền image attachments/URLs theo API contract; upload reference tối thiểu.
10. **Desktop path**: dùng ChatGPT Desktop tương tác để tạo batch text/image và import files; tiết kiệm API direct call, nhưng không có bảo đảm số token miễn phí hay unlimited.

### Request audit

Mỗi AI call lưu `provider,model,inputTokenCount,outputTokenCount,cachedTokenCount,estimatedCost,actualCost,latency,templateVersion,inputHash,jobId,status`; không log secret hay nguyên ảnh. Nếu API không trả số token/chi phí, đánh dấu `estimated`, không ghi thành actual.

## 8. Multi-provider registry

Interfaces:
```ts
export type AiTask =
  | "concept" | "outline" | "screenplay"
  | "extract_assets" | "scene_breakdown"
  | "prompt_composition" | "image" | "video" | "tts";
export interface ProviderCapabilities {
  tasks: AiTask[];
  acceptsImages: boolean;
  supportsStructuredOutput: boolean;
  supportsFirstFrame?: boolean;
  supportsLastFrame?: boolean;
  supportsReferenceVideo?: boolean;
  supportedAspectRatios?: string[];
  durationRangeSeconds?: [number, number];
}
export interface AiProvider {
  id: string;
  capabilities(model: string): Promise<ProviderCapabilities>;
  generateText?(request: TextTaskRequest): Promise<TextTaskResult>;
  generateImage?(request: ImageTaskRequest): Promise<GenerationJob>;
  generateVideo?(request: VideoTaskRequest): Promise<GenerationJob>;
  poll?(providerJobId: string): Promise<GenerationJob>;
  estimateCost(request: unknown): Promise<CostEstimate>;
}
```

Adapters:
- `gemini`: text/image nếu model và account support.
- `anthropic`: text/script/analysis; **không giả định Claude API tự sinh ảnh**.
- `xai`: text/script; image/video chỉ bật khi endpoint và account cụ thể được xác minh hỗ trợ.
- `google-video`: image-to-video / first-last / video riêng, capability dynamic.
- `viggle`: image/video/motion transfer theo API contract đang áp dụng.
- `desktop-import`: KHÔNG là generative API adapter; là **source connector** trong Import pipeline.

Config resolution: `ShotOverride > ProjectProfile > WorkspaceDefault > SystemDefault`. UI hiển thị model catalogue cập nhật có `isEnabled,task,supportedParams,pricingVersion`; unsupported param phải báo lỗi rõ, không silently drop.

```yaml
ai:
  text:
    primary: gemini
    fallback: claude
    complexityRouting:
      extract_assets: economical
      screenplay: quality
  image:
    primary: gemini
  video:
    primary: google-video
    fallback: viggle
  desktopImport:
    enabled: true
    requireApproval: true
  budget:
    maxUsdPerEpisode: 20
    hardStop: true
  generation:
    maxConcurrencyPerProvider: 2
    retryMax: 2
    humanApprovalGates: [script, master_assets, storyboard, final_video]
```

Secrets qua environment hoặc secret store, encrypted at rest; UI hiển thị trạng thái kết nối/test, không lộ API key.

## 9. First / Last Frame Manager

- `shot_frames`: shotId, frameRole(first/last/actual_last), assetVersionId, sourceTakeId, timestampMs, status.
- Modes: independent, continue_previous, interpolate_between_frames, motion_reference.
- Sau khi video ready, FFmpeg trích actual last frame; liên kết shot kế tiếp **chỉ khi user chọn**.
- DAG `frame_dependencies` phát hiện cycle. A bị đổi → B đánh dấu `STALE`, không delete take B.
- Compare expected last vs actual last; đánh dấu continuity issues (face, outfit, prop, lighting, camera). QC tự động chỉ hỗ trợ, user quyết định.

## 10. Timeline / Render / Publishing

- Timeline tracks V1/V2, A1 dialogue, A2 BGM, A3 SFX, S1 subtitle; save/load version; timebase frame-accurate, fps/config, undo/redo.
- Operations: trim, split, reorder, transitions, gain/fades, subtitle positioning, replace approved take, preview proxy.
- Media Worker normalize resolution/fps/audio, extract metadata/waveform/thumbnail; ffprobe validate.
- Remotion composition manifest render, FFmpeg mux/audio normalize; export MP4 H264 AAC (MVP), 9:16 + 16:9.
- Render jobs retry-safe; output metadata hash/manifest, captions SRT/VTT; publish metadata/title/description/tags. Platform API publishing sau MVP tùy quyền OAuth và chính sách.

## 11. Database model (Prisma)

Create:
`User, Workspace, WorkspaceMember, Project, Season, Episode, ScriptVersion, Scene, Shot, Character, Asset, AssetVersion, AssetVariant, StoryAssetLink, SceneAssetState, ShotFrame, FrameDependency, VideoTake, GenerationJob, TimelineVersion, TimelineTrack, TimelineClip, RenderJob, Export, ProviderConnection, ModelProfile, PromptTemplateVersion, ImportDevice, ImportBatch, ImportItem, CostLedgerEntry, AuditLog.`

Indexes:
- unique `(projectId,logicalAssetId)`;
- unique `(projectId,exportId)`;
- `(projectId,sha256)` for dedupe;
- `(shotId,status)`, `(jobId,provider)`, `(workspaceId,createdAt)`.
- Cascade delete **không xóa asset media đã được approved/used** nếu chưa impact-check; soft-delete or retention jobs.
- UUID/cuid2 IDs; optimistic locking `revision`; every asset relation records pinned version.

## 12. REST APIs (MVP)

```text
POST /v1/projects                          GET /v1/projects/:id
POST /v1/projects/:id/episodes             GET /v1/projects/:id/assets
POST /v1/projects/:id/assets               POST /v1/assets/:id/versions
POST /v1/assets/:id/approve                GET /v1/assets/:id/usages
POST /v1/projects/:id/scripts/generate     PUT /v1/scripts/:id
POST /v1/scripts/:id/extract-assets        POST /v1/scripts/:id/approve
POST /v1/scenes/:id/shots                   POST /v1/shots/:id/compose-prompt
POST /v1/shots/:id/images/generate         POST /v1/shots/:id/video/generate
POST /v1/shots/:id/frames/link             POST /v1/shots/:id/takes/:takeId/approve
GET  /v1/jobs/:id                          GET /v1/projects/:id/costs
GET  /v1/projects/:id/timeline             PUT /v1/projects/:id/timeline
POST /v1/projects/:id/renders              GET /v1/renders/:id
GET  /v1/settings/providers                PUT /v1/settings/providers/:id
```

Use OpenAPI typed client and schemas. RBAC owner/editor/reviewer/viewer. All project queries scope by workspace membership. Use pagination, ETags and idempotency keys on generation/import.

## 13. Development workflow và milestones

**M0 (foundation)**: monorepo, auth, DB, storage, queue, Docker, smoke tests.

**M1 (local bridge)**: pair device, folder select, watch/scan, manifests, import gallery, approve/reject, dedupe, offline outbox. **Acceptance demo**: Create local JSON + PNG → Bridge detects → preview web → approve → server storage contains immutable copy. No model API required.

**M2 (Asset Studio)**: character, prop, background, costume; version/identity, reference images; regenerate via selected API. Acceptance: one master asset + variants, pinned in two scenes.

**M3 (Script Studio)**: @mention, story->assets, assets->story, Gemini + Claude + Grok text adapters, prompt templates, structured output, cache and cost. Acceptance: 1 outline → 1 episode/3 scenes/10 shots with valid asset links.

**M4 (Storyboard/Frames)**: prompt composer, still images, approve first/last, dependency DAG, stale detection.

**M5 (Video)**: provider jobs, polling, take review, extract last frame, retry/budget gate. Acceptance: >=3 linked shots with video and first/last lineage.

**M6 (Post)**: timeline preview, audio/subtitle, MP4 render, versioned export.

**M7 (Production)**: Jenkins, container health/backup/restore, secret management, auth security, load test, observability, permissions.

Each milestone must include migrations, OpenAPI updates, unit/integration/E2E, docs, example fixtures, and screenshots. Do not mark complete if UI is mock-only.

## 14. Docker / Jenkins design

Services: `web`, `api`, `ai-worker`, `media-worker`, `render-worker`, `postgres`, `redis`, `minio`, optional `nginx`. Bridge **runs separately on user workstation**, not inside production Docker.

Default ports from env and choose uncommon host ports for dev (example web 43180, API 43181, MinIO 43190), avoid collisions; only expose necessary ports. DB/Redis internal Docker network, don't publish publicly.

Jenkins stages: checkout → pnpm install frozen lock → lint/typecheck → tests → build → docker compose config validate → build tagged images → deploy healthcheck → prune **only safe dangling/old unreferenced images**. Never `docker volume prune`, never remove DB volumes/cache wholesale in production. Keep current and previous release images; rollback plan. Production deploy with approval gate, image digest pin and secret-file credentials.

Provide `.env.example`: DATABASE_URL, REDIS_URL, S3_ENDPOINT, S3_BUCKET, JWT_SECRET, ENCRYPTION_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY, XAI_API_KEY, VIGGLE_API_KEY, FRONTEND_URL, API_URL, BRIDGE_PAIR_TTL, MAX_UPLOAD_MB, WORKER_CONCURRENCY. Example values must never be live credentials.

## 15. Kế hoạch testing bắt buộc

Unit: schemas, cache key, ID resolution, script decomposition, asset link, history states, pricing formulas, path sandbox.

Integration: Prisma+test Postgres, MinIO uploads, queue retry, simulated provider API timeout/rate-limit, bridge token revoked, idempotent imports.

E2E: create film; select directory; import JSON+PNG; review assets; compose story with @asset; switch Gemini/Claude/Grok via mock; generate storyboard; first-last dependency; simulated video takes; timeline export using fixture clips; check MP4 via ffprobe.

Security: cross-tenant access blocked, no arbitrary absolute paths, symlink traversal blocked, secret redaction, zip bomb/executable upload blocked, CORS/CSRF appropriate, file MIME validation, temporary signed URLs expiry.

Performance: import 300 small images with bounded concurrency, no duplicate upload, timeline 100 shots responsive via virtualization/proxies; render and generation jobs run outside HTTP request lifecycle.

## 16. Prompt hướng dẫn dùng trong ChatGPT Desktop

Dán vào ChatGPT Work hoặc Codex **sau khi đã chọn và cấp quyền truy cập output folder**:

```text
Bạn đang hỗ trợ sản xuất phim cho AI Film Studio.
Hãy đọc film-project.json và các bible/assets có sẵn trong thư mục hiện tại.
Tạo/sửa kịch bản chỉ trong episodes/<EP>/ dưới dạng screenplay.md,
episode.json, scenes.json, shots.json theo JSON contract trong docs.
Nếu đề xuất tài nguyên mới, ghi vào bible/characters.json, props.json,
locations.json và tạo ảnh ở assets/<type>/<logicalId>/ (khi công cụ
và quyền cho phép), hoặc để trạng thái missing_image rõ ràng.
Không thay đổi identity của approved characters hay asset ID cũ.
Trả assetId ở tất cả mentions/scene/shot, không chỉ chèn tên bằng chữ.
Kiểm tra JSON hợp lệ, không bịa file ảnh đã được tạo.
Ghi export-manifest.json với danh sách path tương đối.
Không tự tải lên server, không đọc file ngoài workspace, không xóa version cũ.
Sau cùng báo danh sách file đã thực sự tạo ra và file còn thiếu.
```

Không thể cưỡng chế ChatGPT thường tự ghi vào folder nếu chế độ đang dùng không hỗ trợ thao tác file; khi đó dùng Save/Download và Bridge import.

## 17. AI Coding Agent execution order

1. Read this file and repository LICENSE.
2. Create tracking checklist in `docs/IMPLEMENTATION_STATUS.md` with [ ] boxes for all milestones.
3. Initialize workspace and CI with **real runnable hello-world**.
4. Deliver M0 and M1 end-to-end before adding provider integrations.
5. Implement schemas first, backend routes second, frontend UI third, tests fourth per vertical slice.
6. Use mock providers for CI; keep production API integration behind feature flags.
7. Never invent endpoints/capabilities/pricing; verify official SDK docs at implementation time.
8. On every PR: include what changed, tests run, manual demo steps, config additions, migrations and screenshots.
9. Commit small atomic changes. Never push secrets, generated videos, proprietary assets or local bridge credentials.
10. Gate release on running locally with `docker compose up -d`, DB migration, asset import, script review and first MP4 fixture export.

## 18. Definition of Done — Pilot

A user can:
- Create film project, choose local folder and pair bridge;
- Generate screenplay + image in ChatGPT Desktop and save/export to selected folder;
- See import batch on the web, review, approve and persist media onto server;
- Create/edit Character, Prop, Location, Costume with versions;
- Insert @asset references into story, derive scenes and shots;
- Choose Gemini / Claude / Grok for text tasks and Gemini/Viggle/other available image-video APIs based on capabilities;
- Track estimated/actual API costs and avoid redundant prompt calls;
- Approve first/last frames and selected video takes;
- Build basic timeline and render a playable MP4;
- Recover failed jobs safely, keep historical assets, and deploy via CI/CD.

**Important:** This specification is architecture and implementation guidance; a single doc commit does not mean the app has been built.
