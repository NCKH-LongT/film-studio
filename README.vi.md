# AI Film Studio

**Ngôn ngữ: [Tiếng Việt](README.vi.md) · [English](README.md)**

Bản thử nghiệm cục bộ cho quy trình làm phim có AI hỗ trợ: từ brief, lập kịch bản, chia tập và cảnh, tạo/duyệt asset, quản lý công việc sản xuất đến xuất MP4. Chế độ mock giúp nghiên cứu luồng mà không cần gọi dịch vụ AI trả phí. [Trạng thái triển khai](docs/IMPLEMENTATION_STATUS.md) ghi rõ phần đã hoạt động và phần còn cần phát triển; các đặc tả gốc nằm trong [`docs`](docs).

**Duy trì bởi [NCKH-LongT](https://github.com/NCKH-LongT) · [truonglongkt2021](https://github.com/truonglongkt2021).** Mã nguồn và tài liệu do dự án sở hữu ở bản hiện tại được chia sẻ cho nghiên cứu phi thương mại theo [PolyForm Noncommercial 1.0.0](LICENSE).

## Tổng quan

| Thành phần | Vai trò |
| --- | --- |
| `apps/web` | Giao diện dự án, kịch bản, thư viện asset và AI Studio |
| `apps/api` | API, phân quyền, quy trình duyệt và dữ liệu |
| `apps/ai-worker`, `apps/media-worker`, `apps/render-worker` | Công việc AI, media và kết xuất |
| `apps/mcp-server`, `apps/local-bridge` | Tích hợp MCP và thư mục làm việc cục bộ |
| `packages` | Schema và thư viện dùng chung |
| `docs` | Hướng dẫn, kiến trúc, trạng thái và ảnh chụp giao diện |

**Xem giao diện:** [Dashboard](docs/screenshots/01-dashboard.png) · [Script Studio](docs/screenshots/03-script-studio.png) · [AI Studio](docs/screenshots/04-ai-studio.png).

> Đây là local pilot. OpenAI, Gemini, Google Drive, Firebase, BytePlus và các nhà cung cấp video chỉ hoạt động khi tự cấu hình, có thể phát sinh phí. Không đưa khóa hoặc media riêng tư vào Git.

## Yêu cầu

- Node.js 22, Corepack và pnpm 12.18.0.
- Docker daemon, Docker Compose, `jq`, `sha256sum`.
- Khoảng 5 GB dung lượng trống cho ảnh và media thử nghiệm.

## Chạy trên máy cá nhân

```bash
cp .env.example .env
# Đổi JWT_SECRET thành chuỗi ngẫu nhiên riêng trước khi chạy.
docker compose up -d postgres redis minio
corepack enable
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm dev
```

Mở **http://localhost:43180** và đăng nhập bằng tài khoản do admin tạo. Đăng ký công khai đang đóng; xem [hướng dẫn khởi tạo và quản lý admin](docs/ADMIN_USERS.md). API health ở **http://localhost:43181/v1/health**; giao diện S3 local ở **http://localhost:43191**. Object store local dùng bản phân phối Silo tương thích S3 vì image MinIO Community upstream hiện không có sẵn cho pilot này.

Nếu muốn chạy toàn bộ ứng dụng trong container, cấu hình `.env` trước rồi chạy:

```bash
docker compose build api
docker compose --profile app up -d --no-build
docker compose --profile app ps
```

Web và API dùng các cổng 43180 và 43181. Không chạy đồng thời dev server trên host và container ứng dụng cùng các cổng.

## Luồng sử dụng

Tạo dự án với synopsis, thể loại, thời lượng đích, đối tượng xem, phong cách hình ảnh, ngôn ngữ và tỷ lệ khung hình. Trong **AI Studio**, sao chép prompt kiểu BytePlus sang ChatGPT/Work rồi gửi văn bản trả về thành bản nháp có thể duyệt qua web hoặc MCP. Có thể yêu cầu hệ thống tạo dàn ý hoặc ảnh mẫu ở chế độ mock. Duyệt bản nháp kịch bản để tạo tập/cảnh; chuyển ảnh ứng viên vào Review Inbox rồi duyệt thành asset bất biến.

Chế độ mock không cần API key. Chế độ OpenAI cần `OPENAI_API_KEY` phía máy chủ, `ENABLE_PAID_PROVIDERS=true` và xác nhận rõ cho từng yêu cầu; các bài test không gọi dịch vụ trả phí. Pilot không nhúng ChatGPT/ChatGPT Work bằng iframe. Xem [hướng dẫn sử dụng](docs/USER_GUIDE.md) và [quy trình kịch bản BytePlus](docs/BYTEPLUS_SCRIPT_WORKFLOW.md).

`node scripts/capture-ui.mjs` tạo dữ liệu mẫu, kiểm tra autosave và tham chiếu asset đã ghim, rồi ghi ảnh chụp vào `docs/screenshots`. `node examples/make-sample-import.mjs /tmp/film-sample` tạo gói nhập mẫu không chứa dữ liệu nhạy cảm để nén ZIP và tải lên.

## Kiểm tra

```bash
pnpm check
pnpm test:smoke
pnpm test:zip
pnpm test:drive-group
pnpm test:production
pnpm test:production-source
pnpm test:episode
pnpm test:bridge
pnpm test:generation
pnpm test:ai-studio
pnpm test:frames
pnpm test:video
pnpm test:render
pnpm test:recovery
```

Các bài integration cần API, PostgreSQL, Redis, object store và ba worker. Chúng tạo user/dự án tạm; `test:render` kiểm tra MP4 60 giây bằng `ffprobe`. Test nhà cung cấp dùng mock và không gọi dịch vụ tính phí. GitHub Actions chạy kiểm tra tĩnh; Jenkinsfile chạy unit test, typecheck, build ứng dụng/Docker rồi deploy `main` trên máy chủ dùng `.env` dạng Secret File. Chỉ chạy integration khi cần; xem [hướng dẫn Jenkins](docs/JENKINS_DEPLOY.md).

## Local Bridge và MCP

Local Bridge CLI là client tùy chọn cho thư mục do người dùng chọn:

```bash
pnpm --filter @film/local-bridge dev pair http://localhost:43181 PAIR_CODE /absolute/path/to/export PROJECT_ID
pnpm --filter @film/local-bridge dev scan /absolute/path/to/export
pnpm --filter @film/local-bridge dev watch /absolute/path/to/export
```

Tạo mã ghép nối trong web app. Bridge lưu device token và SQLite outbox trong `.filmstudio/` ngoài Git. Để phát triển MCP local, đặt `MCP_LOCAL_DEV=true`, chạy `pnpm --filter @film/mcp-server dev` và xác thực bằng JWT người dùng trên loopback. MCP từ xa dùng `/mcp` trên origin HTTPS của web và OAuth; xem [hướng dẫn MCP dự án và AI bên ngoài](docs/PROJECT_AND_EXTERNAL_AI_MCP.md).

## Lưu trữ và khôi phục

```bash
scripts/backup-local.sh backups/$(date +%Y%m%d-%H%M%S)
scripts/restore-local.sh backups/BACKUP_DIRECTORY
```

Đây là bản chụp lạnh của các volume PostgreSQL, Redis và object store. Script dừng dịch vụ Compose đang chạy, kiểm tra checksum khi phục hồi rồi khởi động lại dịch vụ trước đó. Phục hồi thay thế volume của cùng Compose project: hãy tạo bản sao mới trước. Giữ backup ngoài Git và bảo vệ như media riêng tư.

## Tài liệu

- [Kiến trúc và hướng dẫn phát triển mã](docs/CODE_GUIDE.md)
- [Tính năng MCP, shot, timeline và quota](docs/UPDATE_FEATURES.md)
- [Hướng dẫn sử dụng](docs/USER_GUIDE.md)
- [Nhập asset từ Google Drive](docs/DRIVE_ASSET_IMPORT.md)
- [Lưu ảnh Firebase và tải lên ChatGPT Work](docs/FIREBASE_IMAGE_WORKFLOW.md)
- [Theo dõi job và log Redis tạm](docs/JOB_MONITOR.md)
- [Bộ prompt ảnh theo mã và cảnh](docs/IMAGE_PROMPT_CATALOG.md)
- [Nhập kịch bản và prompt ảnh vào bản đồ sản xuất](docs/PRODUCTION_TWO_FILE_IMPORT.md)
- [Quy trình kịch bản kiểu BytePlus](docs/BYTEPLUS_SCRIPT_WORKFLOW.md)
- [Lộ trình triển khai](docs/IMPLEMENTATION_ROADMAP.md)
- [Trạng thái và khoảng trống hiện tại](docs/IMPLEMENTATION_STATUS.md)
- [Kế hoạch tổng](docs/AI_FILM_STUDIO_MASTER_PLAN.md)
- [Thiết kế Script Studio](docs/SCRIPT_STUDIO_UX_AND_DOMAIN.md)
- [Tích hợp Work và MCP](docs/WORK_AND_MCP_INTEGRATION.md)
- [MCP hai chiều](docs/CHATGPT_WORK_BIDIRECTIONAL_MCP.md)
- [MCP dự án và AI bên ngoài](docs/PROJECT_AND_EXTERNAL_AI_MCP.md)
- [Quy trình nhà cung cấp video](docs/VIDEO_PROVIDERS_VIGGLE_KLING.md)

Không đưa `.env`, API key, media cá nhân hoặc backup lên Git. Lệnh gọi nhà cung cấp tính phí cần cả `ENABLE_PAID_PROVIDERS=true` và thao tác chủ động từ UI/API.

### Duyệt từ Liêm Studio

OAuth client có quyền `film:review` dùng `film_import_approved_episodes` để nhập và duyệt đúng kịch bản đã được xem xét trong một transaction. Công cụ dùng tài liệu script-transfer và `baseRevision`, yêu cầu quyền REVIEWER trên dự án, từ chối nội dung tập không đầy đủ/đã thay đổi và ánh xạ ảnh tự động, rồi trả về `approvedVersions` bất biến. Gửi lại cùng nội dung sẽ dùng lại phiên bản có sẵn. Nhập thường vẫn là bản nháp. Cần deploy API và MCP cùng nhau; Liêm Studio xếp hàng lệnh duyệt và đợi biên nhận trước khi tạo media phụ thuộc.

Phiên bản catalog asset có thêm `sourceItemId` và `sha256` để đối chiếu ảnh đã duyệt với item thật trong Inbox khi mất phản hồi. Thay đổi này không tự gọi nhà cung cấp hoặc tính phí.

## Giấy phép và đóng góp

Mã nguồn và tài liệu gốc của dự án trong bản hiện tại được chia sẻ theo [PolyForm Noncommercial 1.0.0](LICENSE) cho học tập, nghiên cứu, kiểm thử, sửa đổi và phân phối phi thương mại. Muốn sử dụng thương mại, cần thỏa thuận riêng với chủ sở hữu qua [NCKH-LongT](https://github.com/NCKH-LongT). Đây là giấy phép *source available*, không phải mã nguồn mở theo định nghĩa OSI. Các bản sao từng được cấp Apache 2.0 trước đây vẫn giữ quyền của bản đó; thay giấy phép ở repo không thu hồi quyền đã cấp. Package, API, prompt, tài liệu mẫu và asset của bên thứ ba giữ điều khoản riêng.

Có thể gửi issue/PR về lỗi tái hiện được, tài liệu và cải tiến chế độ mock. Chạy `pnpm check` trước khi đề xuất thay đổi mã. Không gửi credential, media cá nhân hoặc dữ liệu dự án riêng tư; báo vấn đề bảo mật riêng cho người duy trì qua GitHub.
