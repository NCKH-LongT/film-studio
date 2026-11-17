# AI Film Studio: chức năng và cách kết nối AI bên ngoài qua MCP

Tài liệu này mô tả **giao diện kết nối trong mã nguồn** để Liêm Studio hoặc hệ thống khác đọc và thao tác với dự án. Danh sách tool thực tế được đăng ký tại `apps/mcp-server/src/main.ts`; API nghiệp vụ ở `apps/api/src`. Tính năng chỉ có trên website sau khi phiên bản tương ứng được triển khai.

### Bổ sung cho đồng bộ kế hoạch Liêm Studio — 17/11/2026

- `film_get_import_item_media({projectId,itemId})` đọc link PNG có hạn 7 ngày sau `film_finish_png_upload`. Trả `{projectId,itemId,url}`; API kiểm quyền dự án, item thuộc dự án và không bị từ chối. Không upload hoặc duyệt thay người dùng.
- `film_list_timeline_versions({projectId})` trả `{projectId,versions:[{id,versionNo,status,createdAt,renders}]}`. Liêm Studio chỉ cho chọn `status=APPROVED`; API render kiểm lại timeline và dự án khi thực thi.
- Triển khai **API và MCP** cùng nhau để danh sách timeline có `status`. Hai công cụ dùng quyền đọc hiện có, không cần scope duyệt.
- Client lưu `input.filmTarget` theo job/phiên bản: `{catalogCode}` cho Seedream, `{shotId,request}` cho video, `{timelineVersionId}` cho render. Không dùng project mặc định của công ty thay liên kết kế hoạch.
- Worker Sơn dùng chunk tối đa 192 KiB, checksum và cùng idempotency key khi upload lại PNG đã lưu. Công cụ `film_upload_asset_binary` vẫn phục vụ client cũ; worker mới không dùng JSON chứa toàn bộ ảnh.
- Không tự đổi artifact văn bản thành catalog đã duyệt. Trần USD hữu hạn cho provider ảnh/video vẫn trả `waiting_review`; không tự bỏ trần để chạy.

## Dự án làm gì?

AI Film Studio quản lý quy trình làm phim từ brief đến video:

| Khu vực | Chức năng chính |
| --- | --- |
| Dashboard / Overview | Tạo phim, quản lý brief, workspace, tiến độ và tác vụ. |
| AI Studio | Chuẩn bị kịch bản, bộ prompt ảnh, nhập hai tệp nguồn, nhận đề xuất AI và gửi bản nháp đi duyệt. |
| Review Inbox | Nhập ảnh/tài liệu từ web, ZIP, Drive, Local Bridge hoặc MCP; duyệt/từ chối trước khi thành asset chính thức. |
| Asset Library | Xem nhân vật, đạo cụ, bối cảnh, các phiên bản ảnh và liên kết với tập/cảnh/shot; chia sẻ album vào thư viện chung. |
| Script Studio | Quản lý tập, cảnh, shot, kịch bản và ảnh ghim theo phiên bản; xem tác động khi chỉnh sửa. |
| Video / Timeline | Tạo và duyệt take, ghép clip, âm thanh, phụ đề và render MP4/SRT. |
| Quản trị | Quản lý tài khoản, dự án, token và quyền truy cập. |

PostgreSQL lưu project, kịch bản, metadata asset và lịch sử; kho S3 tương thích MinIO lưu ảnh/âm thanh/video; Redis xử lý hàng đợi. Web là giao diện cho người dùng, NestJS API áp dụng quyền và quy tắc nghiệp vụ, MCP gateway chuyển tool call của AI client vào API. Các tác vụ AI hoặc media chạy qua worker. Ảnh gửi vào Review Inbox chỉ thành `AssetVersion` sau khi người dùng duyệt.

## MCP là gì trong dự án này?

MCP (Model Context Protocol) là giao thức để **ứng dụng chạy mô hình AI** gọi các công cụ do Film Studio cung cấp. Gemini, Claude, ChatGPT hoặc mô hình khác không tự đọc database; cần một host/client hỗ trợ **MCP Streamable HTTP** và đăng ký Film Studio làm remote server. Việc một sản phẩm cụ thể cho phép remote MCP và tool ghi phụ thuộc vào phiên bản, tài khoản và cấu hình của host đó.

```text
Người dùng → AI host có MCP → HTTPS /mcp → MCP gateway → /v1 API
                                                    ├─ PostgreSQL
                                                    └─ kho S3
```

**Kết nối từ xa:** đăng ký URL `https://<domain-film-studio>/mcp` trong AI host, chọn OAuth nếu host hỗ trợ. URL mặc định trong mã Liêm Studio là `https://ai-film.tiemnet.fun/mcp`; đổi bằng `FILM_MCP_URL` khi domain ai-film khác. Gateway công bố OAuth metadata ở `/.well-known/oauth-protected-resource` và `/.well-known/oauth-authorization-server`, dùng đăng nhập Film Studio và PKCE S256. Client thông thường xin `film:read film:draft`; Liêm Studio xin thêm `film:review`. Người dùng phải có quyền với project; tool chỉ thấy project được cấp quyền. Không đặt JWT, khóa provider hay mật khẩu trong prompt/tài liệu.

### URL và cổng kết nối

| Nơi chạy | Địa chỉ/cổng | Vai trò |
| --- | --- | --- |
| Internet | `https://<domain-film-studio>/mcp` trên HTTPS `443` | Endpoint MCP cho Liêm Studio và client bên ngoài. Ví dụ cấu hình mặc định: `https://ai-film.tiemnet.fun/mcp`. |
| Internet | `https://<domain-film-studio>/.well-known/oauth-protected-resource` và `/.well-known/oauth-authorization-server` | Metadata để client tự tìm OAuth authorization/token/registration endpoint. |
| Mạng Docker ai-film | `http://mcp:43184` | Gateway MCP nội bộ. Production web proxy chuyển `/mcp`, `/oauth/*` và metadata sang đây; không mở `43184` ra Internet. |
| Mạng Docker ai-film | `http://api:43181/v1` | API nghiệp vụ do gateway gọi. Không dùng làm URL MCP của client. |
| Máy chủ ai-film | `127.0.0.1:${FILM_WEB_HOST_PORT:-47180}` | Cổng web production mặc định để reverse proxy HTTPS chuyển tiếp. |
| Máy chủ Liêm Studio | `127.0.0.1:18081` trong Jenkins production; `127.0.0.1:18080` ở local | Cổng web Liêm Studio cho reverse proxy HTTPS. Production dùng `PUBLIC_BASE_URL=https://congty.tiemnet.fun`; local có thể dùng callback loopback. |

MCP và web ai-film dùng **cùng origin công khai**; client bên ngoài chỉ cần HTTPS `443`. Đừng cấu hình `http://api:43181`, `http://mcp:43184` hoặc cổng host `47180` làm remote MCP URL. Local dev riêng: `MCP_LOCAL_DEV=true`, API `http://127.0.0.1:43181`, gateway `http://127.0.0.1:43184/mcp`; chỉ dùng JWT thử nghiệm trên loopback.

**Link mở dự án trên web:** `https://ai-film.tiemnet.fun/projects/<projectId>` chuyển tới đúng dự án trong dashboard. Thêm `?tab=imports`, `?tab=assets`, `?tab=script`, `?tab=ai` hoặc `?tab=jobs` để mở khu vực tương ứng; timeline ở `/projects/<projectId>/timeline`. MCP tool `film_get_project_web_links({projectId})` kiểm tra quyền đọc dự án rồi trả tất cả URL. `film_find_projects`, `film_get_project`, `film_create_project` và `film_open_studio` cũng trả `webUrl` cho dự án; card MCP Apps có nút mở web. Đây là link điều hướng, **không phải link chia sẻ công khai**: người mở vẫn phải đăng nhập và có quyền với project. Sau khi triển khai bản web mới, nếu link vẫn trả 404 thì kiểm tra phiên bản web đang chạy và cấu hình reverse proxy chuyển toàn bộ `/projects/*` đến Next.js.

### Kết nối Liêm Studio

1. Triển khai ai-film với `FILM_FRONTEND_URL` hoặc `FRONTEND_URL` là origin HTTPS công khai. Production Compose cho phép callback `https://congty.tiemnet.fun` theo mặc định; có thể ghi đè `MCP_OAUTH_ALLOWED_REDIRECT_ORIGINS` trong secret env của ai-film bằng **origin HTTPS của Liêm Studio** (không thêm `/oauth/film/callback`). Nhiều origin cách nhau bằng dấu phẩy.
2. Triển khai Liêm Studio với `PUBLIC_BASE_URL` là origin HTTPS đó và `FILM_MCP_URL=https://<domain-film-studio>/mcp`. Ví dụ mặc định là `https://ai-film.tiemnet.fun/mcp`.
3. Trong Liêm Studio, mở **Model & nhân sự → Film Studio MCP → Kết nối lại Film Studio**. Trình duyệt chuyển sang trang đăng nhập và đồng ý quyền của ai-film. Khi `CAPTCHA_ENABLED=true`, người dùng hoàn tất Cloudflare Turnstile trên trang OAuth trước khi tiếp tục bằng phiên web hoặc email/mật khẩu; AI client không cần gửi CAPTCHA qua MCP. OAuth trả về `PUBLIC_BASE_URL/oauth/film/callback`. Chọn dự án hoặc mở bảng sản xuất để tạo dự án mới.
4. Nếu gặp `invalid_redirect_uri`, kiểm tra origin trong `MCP_OAUTH_ALLOWED_REDIRECT_ORIGINS`, `PUBLIC_BASE_URL` và callback thực tế. Sau khi thay đổi origin, triển khai lại gateway và kết nối lại để đăng ký OAuth client mới.

Passcode và token MCP ở trang **MCP & xác nhận** của Liêm Studio thuộc **MCP server riêng của Liêm Studio**. Người dùng tự đặt passcode tối thiểu 8 ký tự; không gửi passcode cho AI. Kết nối Liêm Studio → ai-film dùng OAuth PKCE và token tự quản lý, **không dùng passcode hoặc token MCP riêng đó**.

**Callback local:** Gateway cũng chấp nhận `http://127.0.0.1:<cổng>/oauth/film/callback` hoặc `http://localhost:<cổng>/oauth/film/callback` cho ứng dụng chạy cùng máy với trình duyệt. Chỉ path `/oauth/film/callback` được chấp nhận; URL có query, fragment hoặc userinfo không hợp lệ. Chính sách callback ChatGPT connector vẫn được giữ.

Liêm Studio xin scope `film:review` khi kết nối lại. Scope này chỉ cấp cho OAuth client mà mọi callback đã đăng ký đều có path `/oauth/film/callback`; các callback ChatGPT không được xin scope duyệt. Trang đồng ý hiển thị rõ quyền duyệt, và API tiếp tục kiểm tra vai trò `REVIEWER` cho từng ảnh, kịch bản và take. Các tool duyệt chỉ xuất hiện với session có `film:review`. Từ bảng sản xuất Liêm Studio, người dùng có thể tạo/sửa dự án, gửi và nhập kịch bản, tạo ảnh/video, xem trước rồi duyệt ảnh/take, chuyển PNG qua MCP theo chunk, nhận dạng lời thoại của take đã duyệt và lấy SRT. Ảnh vừa tải lên vẫn nằm trong Review Inbox cho đến khi được duyệt.

### Luồng dữ liệu cho hệ thống tích hợp

| Nhu cầu | MCP tools và thứ tự gọi | Điều kiện/kết quả |
| --- | --- | --- |
| Tạo/sửa dự án | `film_get_account` → `film_create_project` (`workspaceId`) → `film_get_project` / `film_update_project` | Tài khoản cần quyền `EDITOR` trong workspace/project. `film_find_projects` chỉ trả dự án đang truy cập được. |
| Cân nhắc chi phí trước khi tạo media | `film_get_generation_pricing({durationSec:5})` → tùy chọn `film_get_generation_cost_stats({projectId})` | Công cụ chỉ đọc: giá nhà cung cấp tham khảo, giá token Film Studio đang cấu hình và số job/chi phí đã ghi nhận. Không gửi yêu cầu tạo ảnh/video. |
| Gửi và chỉnh kịch bản | `film_submit_byteplus_script` → `film_list_jobs` → `film_get_review_context`; hoặc `film_get_script_transfer` → `film_preview_episode_import` → `film_import_episodes` → `film_get_episode_work` | Nhập JSON cần `baseRevision` hiện tại; người dùng xem cảnh/shot và duyệt qua `film_approve_episode_script`. |
| Tạo ảnh bằng ai-film | `film_generate_image` → `film_list_jobs` / `film_get_job` → `film_get_generated_image_preview` → `film_review_generated_content(approve)` → `film_get_import_status` → `film_get_image_preview` → `film_review_import_image` | Lần duyệt đầu đưa ảnh vào Review Inbox; lần duyệt thứ hai mới tạo asset version. Provider có phí cần `confirmPaid` và cấu hình key/billing. |
| Gửi PNG do Liêm Studio tạo | `film_begin_png_upload` → nhiều `film_append_png_chunk` → `film_finish_png_upload` → `film_get_import_status` → `film_review_import_image` | PNG thật ≤ 50 MiB, từng chunk ≤ 192 KiB, SHA-256 khớp, mã C/P/B/F thuộc catalog đã duyệt; upload riêng tư qua MCP, không cần URL file public. |
| Ghép prompt và ảnh cho shot | `film_prepare_shot_seedance_mini({projectId,shotId})` | Trả prompt chuyển động, ảnh đã duyệt được chọn (`submissionImageIds`), các ảnh có thể chọn (`availableImageIds`), tên ảnh tham chiếu và điều kiện còn thiếu. Chỉ chuẩn bị dữ liệu, chưa gọi model. |
| Tạo take Seedance 2.0 Mini | `film_prepare_shot_seedance_mini` → `film_generate_shot_seedance_mini({projectId,shotId,idempotencyKey,confirmPaid:true})` → `film_get_job` → `film_get_project_takes` / `film_get_take_video_chunk` → `film_review_take` | Mỗi lần gọi tạo một job cho đúng shot bằng model `dreamina-seedance-2-0-mini-260615`. Có thể sửa prompt, chọn 1–9 `imageVersionIds`, thời lượng 4–15 giây, 480p/720p. Job có phí; take cần duyệt riêng. |
| Tạo/duyệt take | `film_get_shot_work` → `film_generate_shot_video` → `film_get_project_takes` / `film_get_take_context` → `film_get_take_video_chunk` → `film_review_take` | Chỉ duyệt sau khi xem video; API kiểm tra quyền và shot/project. Provider có phí cần xác nhận chi phí. |
| Chọn Wan cho take | `film_get_wan_video_settings` → `film_set_wan_video_settings({model,region,keySource})` → `film_generate_shot_video({shotId,request:{provider:"wan", ...}})` | Model và key được chọn theo tài khoản OAuth đang kết nối. Người dùng thường chỉ dùng key cá nhân; admin chọn được key hệ thống hoặc key cá nhân. Mỗi job ghi model và nguồn key đã chọn. |
| SRT của một shot | `film_start_shot_transcription` với take đã duyệt → `film_get_shot_srt(projectId, jobId)` sau khi job `READY` | Kết quả có `takeId`, `status`, `srt`; Liêm Studio lưu SRT vào SQLite và người dùng gắn vào shot nội bộ để dùng khi dựng tập. Nếu take không có thoại, SRT có thể rỗng. |
| SRT cả bản phim | `film_get_render_srt(projectId, renderId)` | Render phải thuộc project được chọn và đã có phụ đề. |

MCP trả dữ liệu JSON trong `content[0].text` (một số tool còn có `structuredContent`). Client cần đọc `isError`, không xem HTTP 200 là bằng chứng công việc đã thành công. Tác vụ tạo ảnh/video/phụ đề chạy bất đồng bộ: lưu ID, đọc trạng thái tới khi `READY` hoặc lỗi. Quyết định duyệt là thao tác của người dùng đăng nhập, không phải bước AI tự thực hiện.

### Gọi Seedance 2.0 Mini cho từng shot từ Liêm Studio

**Chuỗi duyệt trước khi tạo video:** agent tạo ảnh nhân vật hoặc bối cảnh/đạo cụ và đưa PNG thật vào Review Inbox. Ảnh hiển thị để người dùng duyệt; với ảnh nhân vật, người dùng có thể ủy quyền quản lý kiểm ảnh và ghi quyết định tại Liêm Studio. Ảnh bối cảnh/đạo cụ theo chính sách duyệt của công việc. Quyết định duyệt đúng phiên bản công việc mới kích hoạt MCP `film_review_generated_content` (nếu là ảnh candidate của Film Studio) và `film_review_import_image({itemId,action:"approve"})` cho từng item Inbox. Worker đọc lại `film_get_import_status` và `film_get_asset_catalog` để đối soát mã, item và asset version; ảnh còn nháp hoặc bị từ chối không được chuyển sang bước video. Kịch bản/shot và liên kết ảnh cũng phải được duyệt và đồng bộ xong.

**Tạo take từ Liêm Studio:** người dùng chọn shot, model và xác nhận lượt có phí ở **Kế hoạch → Chọn đích xử lý**. Với Seedance 2.0 Mini, worker gọi `film_prepare_shot_seedance_mini`, kiểm `scriptVersionId`, `missingPrerequisites` và các `submissionImageIds` đã duyệt. Chỉ khi gói sẵn sàng, worker gọi `film_generate_shot_seedance_mini` với prompt, ID ảnh, `expectedScriptVersionId` và khóa idempotency cố định cho lượt công việc. Tool kiểm lại phiên bản kịch bản trước khi tạo job. Worker theo dõi bằng `film_get_generation_job`, đưa MP4 vào lượt duyệt cục bộ; take trên Film Studio cần được xem và duyệt riêng bằng `film_review_take`. Hạn mức USD hữu hạn chưa được API video thực thi nguyên tử sẽ dừng trước lệnh tạo có phí.

Tài liệu MCP chính là file này; danh sách tool đúng theo phiên bản đang chạy nằm trong `apps/mcp-server/src/main.ts` và kết quả `tools/list` sau khi Liêm Studio kết nối OAuth. `film_review_import_image({itemId,action:"approve"})` **đã có** để duyệt ảnh trong Review Inbox. Tool chỉ xuất hiện khi kết nối được cấp `film:review`; tài khoản còn cần quyền `REVIEWER` của project. Gọi `film_get_import_status` để lấy `itemId`, `film_get_image_preview` để xem trước, rồi mới duyệt. Ảnh duyệt thành `AssetVersion` mới được dùng trong gói video.

Với mỗi shot, gọi `film_prepare_shot_seedance_mini({"projectId":"PROJECT_ID","shotId":"SHOT_ID"})`. Kết quả ghép nội dung shot với prompt video và phiên bản ảnh đã duyệt, có `prompt`, `submissionImageIds`, `attachments`, `missingPrerequisites`, `providerConfigured` và `paidEnabled`. Dùng các ID ảnh trong kết quả để gửi job; tool này không tải ảnh ra ngoài hay phát sinh phí. Media worker của Film Studio đọc bytes của các phiên bản ảnh đã chọn và gửi cùng prompt tới BytePlus khi tạo job.

Sau khi người dùng xác nhận phí, gọi:

```json
{"projectId":"PROJECT_ID","shotId":"SHOT_ID","idempotencyKey":"liem-shot-001-v1","confirmPaid":true,"durationSec":5,"resolution":"720p"}
```

Đây là input cho `film_generate_shot_seedance_mini`. Nếu bỏ `prompt` và `imageVersionIds`, tool dùng prompt/ảnh mặc định từ gói shot hiện hành; có thể truyền riêng để sửa prompt hoặc chọn ảnh khác trong `availableImageIds`. `idempotencyKey` phải giữ nguyên khi thử lại cùng yêu cầu, đổi khi chủ đích tạo take mới. Tool cố định model Seedance 2.0 Mini, kiểm đúng `projectId`/`shotId`, điều kiện kịch bản/ảnh/key và giới hạn model, rồi gọi API tạo video hiện có. Kết quả là `jobId`, **chưa phải video hoàn tất**. Đọc `film_get_job({projectId,jobId})` đến `READY`, lấy take trong `film_get_project_takes`, xem clip bằng `film_get_take_video_chunk` và chỉ gọi `film_review_take` sau khi người dùng xem. Cần `ENABLE_PAID_PROVIDERS=true` và BytePlus API key/model được kích hoạt cho tài khoản đang kết nối.

### Wan: API key và model theo tài khoản

Trong **Hồ sơ & token → API key provider**, người dùng tự nhập Wan API key. Film Studio mã hóa key trong cơ sở dữ liệu, chỉ hiện trạng thái đã cấu hình và thời điểm cập nhật. Sau đó chọn model, khu vực **Quốc tế (Singapore)** hoặc **Trung Quốc (Bắc Kinh)** và lưu. Admin có thể chọn **Key hệ thống** được cấu hình bằng `WAN_API_KEY`, `WAN_MODEL`, `WAN_REGION` trong môi trường máy chủ; người dùng thường không thể chọn nguồn này. Key phải thuộc cùng khu vực với endpoint đã chọn. `ENABLE_PAID_PROVIDERS=true` và xác nhận phí cho từng job vẫn là điều kiện gửi Wan.

MCP `film_get_wan_video_settings` trả model hiệu lực, khu vực, nguồn key, trạng thái key và danh sách model tương thích; không trả giá trị key. `film_set_wan_video_settings` cập nhật lựa chọn cho các job mới, không tạo video. `film_set_wan_api_key({apiKey})` lưu/thay key cá nhân và `film_delete_wan_api_key` xóa key đó. Chỉ gọi tool đặt key khi chủ tài khoản chủ động đưa key cho MCP client; nếu muốn giữ key ngoài ngữ cảnh AI, nhập trực tiếp trên web. Mọi tool này thao tác với **tài khoản OAuth đang kết nối**, không nhận `userId` để đổi cấu hình của người khác.

Film Studio hỗ trợ các model Wan **image-to-video** 2.7, 2.6, 2.5, 2.2 và 2.1 trong danh sách gợi ý; người dùng có thể nhập ID snapshot có hậu tố ngày `YYYY-MM-DD` của các họ 2.7, 2.6 và 2.1 tương thích. Model khác hoặc tham số không tương thích bị từ chối trước khi xếp hàng. Wan 2.7 nhận ảnh đầu và ảnh cuối đã ghim; các model cũ nhận một ảnh đầu. `film_generate_shot_video` có thể truyền `model` để chọn riêng cho một take, hoặc để trống để dùng model của tài khoản. Job lưu model, thông số và khu vực; take hoàn tất vẫn cần duyệt. `film_render_project` ghép các take đã duyệt bằng FFmpeg, không gọi Wan trực tiếp. [API Wan 2.7](https://help.aliyun.com/en/model-studio/image-to-video-general-api-reference) và [API Wan 2.1–2.6](https://www.alibabacloud.com/help/en/model-studio/legacy-image-to-video-api-reference).

### Giá ảnh/video và thống kê cho client MCP

`film_get_generation_pricing` trả giá niêm yết BytePlus được đối chiếu ngày **17/11/2026**, URL nguồn, cùng bảng giá token đang cấu hình trong Film Studio. Model ảnh Film Studio dùng là `dola-seedream-5-0-flash-260915`: **0,018 USD/ảnh xuất thành công**; ảnh đầu vào miễn phí theo [bảng giá ModelArk](https://docs.byteplus.com/en/docs/modelark/model-pricing). Một yêu cầu tạo nhiều ảnh tính theo số ảnh thành công. Giá này là giá nhà cung cấp tham khảo, không phải số token trừ ví hoặc hóa đơn thực tế của tài khoản.

Video Seedance phụ thuộc **model, độ phân giải, tùy chọn và số output token**. Tool trả các ví dụ giá BytePlus cho **một video 5 giây, 16:9, không có video đầu vào** (ví dụ Seedance 2.5: 480p 0,514 USD; 720p 1,156 USD; 1080p 2,843 USD). Đây là ví dụ tham khảo, không phải đơn giá cố định theo giây. Nếu cần dự toán chính xác cho request cụ thể, dùng calculator của BytePlus hoặc số `usage`/hóa đơn provider sau khi job hoàn thành. Film Studio hiện tính token Seedance theo `seedancePerSecond × durationSec` do admin đặt, bất kể model/độ phân giải; client nên hiển thị khoản token này riêng với USD nhà cung cấp.

`film_get_generation_cost_stats` trả số job theo `provider`, `model`, `status`, tổng `billedTokens`, `meteredTokens`, ước tính USD lúc tạo job và `actualCostUsdReported` nếu provider đã trả con số đó. Không truyền `projectId` thì chỉ tính job do tài khoản OAuth hiện tại tạo; truyền `projectId` thì kiểm quyền xem và thống kê toàn project. `actualCostUsdReported=null` nghĩa là provider **không trả dữ liệu**, không phải miễn phí. Job lỗi/từ chối vẫn hiện trong thống kê; ước tính không được cộng thành chi phí thực. Giá có thể đổi; kiểm nguồn và bảng giá trong tài khoản BytePlus trước khi ra quyết định chi phí lớn.

### Đồng bộ kế hoạch Liêm Studio

Gateway công bố schema cho cả tám tool trong hợp đồng worker kế hoạch. Bản ghi `ExternalPlanLink` gắn một `sourcePlanId` với đúng một project theo chủ tài khoản; `ExternalPlanReceipt` lưu cập nhật metadata và nội dung bàn giao nguyên văn, có khóa idempotency. Bản nháp đồng bộ **chưa tự biến thành kịch bản hoặc catalog đã duyệt**.

| Tool | Hành vi hiện tại |
| --- | --- |
| `film_create_project` | Nhận `name`, `brief`, `sourcePlanId`, `idempotencyKey`; tự chọn workspace đầu tiên mà tài khoản có quyền sửa, tạo liên kết bền vững, trả `{projectId,name}`. Đường dùng bảng sản xuất với `workspaceId` vẫn dùng được. |
| `film_update_project` | Nhận metadata, `scope`, `sourceRevision`, `idempotencyKey`; từ chối phiên bản cũ và trả `receiptId`. Đường dùng `changes` cũ vẫn dùng được. |
| `film_sync_plan_artifact` | Lưu `content` nguyên văn thành bản nháp bất biến với `sourceJobId`, `sourceRunId`, `inputRevision`, `internalReview`; trả `status:"draft"` và `receiptId`. Người dùng tiếp tục chuyển bản nháp thành kịch bản/catalog có cấu trúc rồi duyệt trên Film Studio. |
| `film_generate_character_images` | Chỉ gửi Seedream khi `input.filmTarget.catalogCode` là mã `Cxx` trong catalog đã duyệt, prompt không thiếu tham chiếu và `budgetUsd=null`. Thiếu đích hoặc có hạn mức USD hữu hạn: `waiting_review`, không gọi model. |
| `film_create_video` | Chỉ gửi tạo take khi `input.filmTarget` có `shotId` thuộc project và `request` provider hợp lệ, `budgetUsd=null`; API vẫn kiểm kịch bản và ảnh đã duyệt. Thiếu dữ liệu hoặc hạn mức USD hữu hạn: `waiting_review`. |
| `film_render_project` | Nhận `input.filmTarget.timelineVersionId`; API chỉ render timeline đã duyệt. Thiếu ID thì `waiting_review`. |
| `film_get_generation_job` | Chuẩn hóa job ảnh, take và render thành `queued`, `running`, `waiting_review`, `succeeded`, `failed`; chỉ trả file khi kho lưu trữ đã có. URL media ký hạn tối đa 7 ngày và kiểm quyền project khi tải; take chưa duyệt có thể hết hạn sau 24 giờ. |
| `film_upload_asset_binary` | Nhận PNG base64 ≤ 4 MiB, mã `Bxx`/`Pxx` và key; lưu vào Review Inbox, trả URL có hạn dùng cùng `asset_id` là **ID bản nháp**, `version:"draft"`. Chỉ sau duyệt mới có `AssetVersion`. |

Worker Liêm Studio lấy `input.filmTarget` từ **Kế hoạch → Chọn đích xử lý**, lưu theo phiên bản việc và đúng dự án liên kết. Mỗi lượt việc Vy/Hải/Quân xử lý một đích. Sơn dùng chunk upload thay `film_upload_asset_binary`. Hạn mức USD hữu hạn vẫn chờ vì API provider chưa khóa ngân sách USD một cách nguyên tử. Không diễn giải `waiting_review` là đã tạo media. Tool ảnh/video có phí chỉ được gọi sau khi đủ các điều kiện trên và API kiểm tra `confirmPaid`/key/provider. Khi triển khai, chạy migration trước khi khởi động API và gateway; sau đó đọc lại `tools/list` với OAuth đã kết nối. Kiểm thử mô phỏng không tạo project thật hoặc gọi model có phí.

**Quy tắc cho AI client:** bắt đầu bằng `film_find_projects`, lấy đúng `projectId`, rồi `film_get_project_state`. Chỉ đọc cảnh/asset liên quan. Tool tạo kịch bản hoặc ảnh thường tạo **bản nháp chờ duyệt**; không nói đã lưu ảnh nếu chưa có bytes hoặc tool báo lỗi. Khi cần chia sẻ, phải hiểu rằng album được công bố cho **mọi tài khoản Film Studio**, và chỉ gọi `film_share_asset` khi người dùng yêu cầu rõ.

## Các MCP tool cần biết

| Mục đích | Tool | Đầu vào chính | Kết quả |
| --- | --- | --- | --- |
| Tìm phim | `film_find_projects` | `query` | ID, tên và `webUrl` của project có quyền truy cập. |
| Xem giá trước khi tạo media | `film_get_generation_pricing` | tùy chọn `durationSec` (mặc định 5) | Giá Seedream, ví dụ Seedance, mức token nội bộ cập nhật theo admin. |
| Xem thống kê chi phí | `film_get_generation_cost_stats` | tùy chọn `projectId` | Số job và chi phí ghi nhận theo model, trạng thái; quyền đọc project được kiểm tra. |
| Chuẩn bị shot Seedance Mini | `film_prepare_shot_seedance_mini` | `projectId`, `shotId` | Prompt cùng danh sách ảnh đã duyệt, điều kiện còn thiếu; không tạo job. |
| Tạo take Seedance Mini | `film_generate_shot_seedance_mini` | `projectId`, `shotId`, `idempotencyKey`, `confirmPaid:true`; tùy chọn prompt/ảnh/thông số | Job video cho đúng shot và model Mini; theo dõi bằng `film_get_job`. |
| Lấy link mở trên web | `film_get_project_web_links` | `projectId` | `webUrl` và `links` cho overview, Review Inbox, assets, script, AI Studio, jobs, timeline. |
| Đọc trạng thái | `film_get_project_state` | `projectId` | Brief, tiến độ, script revision. |
| Đọc cảnh/shot | `film_get_work_packet`, `film_get_episode_work`, `film_get_shot_work` | ID tương ứng | Ngữ cảnh và asset đã ghim. |
| Liệt kê asset dự án | `film_list_assets` | `projectId`, tùy chọn `type`, `query`, `offset`, `limit` | `assets[]`, `total`, `nextOffset`; mỗi asset có `id`, `logicalId`, `type`, `masterVersionId`, `versionIds`. |
| Đọc chi tiết asset | `film_get_asset_catalog` | `projectId`, tùy chọn `assetId` | Metadata, tên file, version ID và tập liên quan. |
| Tìm album đã chia sẻ | `film_list_shared_assets` | tùy chọn `kind`, `query` | Danh sách shared item ID, chủ sở hữu và số ảnh; API giới hạn 100 mục gần nhất. |
| Chia sẻ album | `film_share_asset` | `projectId`, `assetId` | `id` của shared item, `fileCount`, `alreadyPublished`. Chỉ nhận `CHARACTER`, `PROP`, `LOCATION` đã duyệt. |
| Nhập album vào dashboard khác | `film_import_shared_asset` | `targetProjectId`, `sharedItemId` | Asset ID mới ở project đích, số ảnh, `alreadyImported`; cần quyền sửa project đích. |
| Gửi nội dung để duyệt | `film_submit_byteplus_script`, `film_push_asset_metadata`, `film_upload_generated_image`, `film_upload_asset_replacement` | Project, nội dung/ảnh thật | Bản nháp/Review Inbox; không tự duyệt. |
| Nhập/sửa script có kiểm tra revision | `film_get_script_transfer`, `film_preview_episode_import`, `film_import_episodes` | Project và JSON script | Preview, xung đột revision hoặc kết quả nhập. |
| Mở card trong host hỗ trợ MCP Apps | `film_open_studio` | tùy chọn `projectId` | UI resource và trạng thái project. |

`film_get_help` trả hướng dẫn ngắn ngay trong MCP. Các tool khác về prompt, Drive, shot và video được mô tả tại `apps/mcp-server/src/main.ts`. Các tool duyệt chỉ xuất hiện sau khi Liêm Studio được người dùng cấp scope `film:review`; quyết định duyệt vẫn do người dùng thực hiện trên trang Liêm Studio và API kiểm tra quyền tài khoản.

## Chia sẻ asset giữa các dashboard

Hai dashboard tương ứng hai **project**. Thư viện chung dùng bản sao riêng, nên project đích không tham chiếu trực tiếp ảnh ở project nguồn:

1. Gọi `film_list_assets({"projectId":"SOURCE_ID","type":"CHARACTER"})` để lấy đúng `assetId`.
2. Gọi `film_share_asset({"projectId":"SOURCE_ID","assetId":"ASSET_ID"})`. Lưu `id` được trả về làm `sharedItemId`.
3. Nếu cần tìm lại, gọi `film_list_shared_assets({"query":"tên album"})`.
4. Gọi `film_import_shared_asset({"targetProjectId":"TARGET_ID","sharedItemId":"SHARED_ID"})` cho từng project đích.
5. Dùng `film_list_assets({"projectId":"TARGET_ID"})` để kiểm tra asset mới. Nhập lại cùng shared item không tạo thêm asset.

Thao tác chia sẻ sao chép ảnh đã duyệt vào kho chung; nhập sao chép ảnh từ kho chung vào project đích và tính dung lượng project đích. Xóa project nguồn hoặc gỡ chia sẻ không xóa bản sao đã nhập. Album được chia sẻ là công khai **trong phạm vi các tài khoản Film Studio**, không phải đường link ảnh công khai trên internet.

### Khi ảnh đã bị xóa

- Nếu metadata còn nhưng **ảnh nguồn đã mất** trước khi chia sẻ, API trả lỗi rõ ràng và không tạo một shared item thành công giả.
- Nếu bản sao trong thư viện chung đã mất, gọi lại `film_share_asset` với cùng asset nguồn sẽ khôi phục từ ảnh nguồn còn tồn tại. Nếu nguồn cũng mất, cần khôi phục ảnh trước.
- Khi nhập, API kiểm tra toàn bộ ảnh trong thư viện. Nếu thiếu ảnh, thao tác dừng trước khi tạo asset đích; các bản sao tạo dở được dọn và quota được hoàn lại khi xảy ra lỗi.
- Nếu asset ở project đích vẫn có metadata nhưng một **tệp ảnh đã nhập** bị mất, gọi lại `film_import_shared_asset` sẽ sao chép lại tệp từ thư viện chung. Nếu bản ghi phiên bản ảnh cũng bị xóa một phần, API trả lỗi để xử lý khôi phục dữ liệu thay vì báo `alreadyImported` sai.
- Danh sách `versionIds` phản ánh bản ghi database; kiểm tra tệp vật lý diễn ra lúc chia sẻ/nhập. Đừng coi ID trong danh sách là bằng chứng ảnh còn tồn tại.

## Ví dụ yêu cầu cho AI bên ngoài

> Dùng MCP server Film Studio đã kết nối. Tìm project “Phim A” và “Phim B”. Đọc danh sách asset nhân vật ở Phim A, xác định album “Lia”, chia sẻ album đó vào thư viện chung rồi nhập vào Phim B. Báo lại source asset ID, shared item ID, target asset ID và lỗi nếu ảnh bị thiếu. Chỉ gọi tool chia sẻ sau khi đã xác định đúng album.

Khi host không có hỗ trợ MCP, có thể dùng web UI hoặc xây adapter gọi API Film Studio với cùng cơ chế xác thực và quyền; chỉ gửi một prompt cho mô hình sẽ không tạo kết nối đến project.
