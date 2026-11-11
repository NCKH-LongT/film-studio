# Hướng dẫn sử dụng — AI Film Studio local pilot

Đây là hướng dẫn cho bản chạy trên máy local. Các tính năng còn thiếu và kết quả kiểm thử được ghi trong [Implementation Status](IMPLEMENTATION_STATUS.md). Video tạo trong giao diện là **mock** để thử luồng sản xuất; chưa kết nối Kling/Viggle thật.

## Khởi động

Cần Node.js 22, Corepack/pnpm 12.18.0, Docker Compose, `jq`, `sha256sum` và khoảng 5 GB dung lượng trống. Ví dụ ZIP bên dưới cần thêm lệnh `zip`. Trong thư mục gốc repo:

```bash
cp .env.example .env
# Đặt JWT_SECRET trong .env thành một chuỗi bí mật riêng, tối thiểu 32 ký tự.
docker compose up -d postgres redis minio
corepack enable
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm dev
```

Mở <http://localhost:43180>. Kiểm tra API ở <http://localhost:43181/v1/health>. Lệnh `pnpm dev` chạy Web, API và ba worker. Có thể chạy toàn bộ bằng Compose sau khi cấu hình `.env`:

```bash
docker compose build api
docker compose --profile app up -d --no-build
docker compose --profile app ps
```

Không chạy đồng thời `pnpm dev` và app containers vì cùng cổng. Dừng stack Compose bằng `docker compose --profile app down`; volumes vẫn được giữ nếu không dùng `-v`.

## Từ tài khoản đến phim xuất

1. Chọn **Create studio**, nhập email, mật khẩu ít nhất 10 ký tự và tên studio. Đăng nhập rồi tạo phim ở **Dashboard → Tạo phim mới**: nhập tên, nội dung/ý tưởng chính, thể loại, độ dài mục tiêu tính bằng phút, khán giả, phong cách hình ảnh, ngôn ngữ và tỷ lệ khung hình. Mở project → **Overview → Chỉnh cấu hình phim** để sửa brief. Khi mở lại trang, project vẫn nằm trong workspace.
2. Mở project → **Review Inbox**. Nhập stable asset ID, tên, loại (`CHARACTER`, `PROP`, `LOCATION`, `COSTUME`), tài liệu MD/JSON/YAML và tùy chọn ảnh PNG/JPEG/WebP; bấm **Add to review**. Mở item mới, xem mô tả/metadata/ảnh rồi **Approve** hoặc **Reject**. Nếu hiện `PENDING_BINARY`, cần bổ sung ảnh qua đường nhập phù hợp trước khi duyệt.
3. Vào **Asset Library** để xem asset đã duyệt, ảnh và số version. Import cùng nội dung qua nguồn có idempotency key không tạo thêm bản trùng; phiên bản đã duyệt là bất biến.
4. Vào **Script Studio** → thêm Episode, Scene, Shot. Viết **Action** và **Dialogue**; editor tự lưu sau khoảng 1,5 giây hoặc bấm **Save scene**. Chờ nhãn `Saved` trước khi **Approve script version**. Tìm asset theo ID/tên rồi chọn `@ID`, hoặc dùng **Attach**; scene lưu liên kết đến version cụ thể. Nếu hai lần sửa dựa trên cùng revision, lần cũ nhận lỗi xung đột và cần tải lại.
5. Ở scene, **AI scene suggestions** dùng `Mock (no cost)` để nhận đề xuất. Xem phần current/proposed rồi chọn **Apply and approve** hoặc **Reject**. Provider Gemini/Claude/Grok cần khóa, cờ `ENABLE_PAID_PROVIDERS=true` và xác nhận cuộc gọi tính phí; giá chưa được tính trong pilot.
6. Ở shot, chọn asset ảnh đã duyệt cho **First frame** và tùy chọn **Last frame**. Shot tiếp theo có thể dùng **Use previous shot's last frame as first**. Khi script đã duyệt và first frame sẵn sàng, nhập prompt rồi **Generate mock take**. Chờ take xuất hiện, xem video và bấm **Select take** để duyệt. Worker trích actual last frame từ take được chọn. Các thay đổi đầu vào liên quan có thể đánh dấu shot/frame phụ thuộc là `STALE`.
7. Vào **Timeline** → chọn approved take, chỉnh thứ tự/trim, tỷ lệ `16:9` hoặc `9:16`, FPS 24/30. Tùy chọn thêm subtitle với thời điểm bắt đầu/kết thúc; bấm **Save timeline version** rồi **Render MP4**. Khi trạng thái `READY`, xem và tải MP4; nếu có subtitle, tải SRT. Timeline hiện chưa có UI hòa âm/SFX hay proxy preview.

## Tạo cốt truyện, cảnh và hình bằng AI Studio

Mở project → **AI Studio**. Ở mục **Cốt truyện và cảnh**, nhập yêu cầu sáng tác dựa trên brief đã lưu và bấm **Tạo bản nháp cốt truyện**. Khi job `READY`, xem logline, synopsis và danh sách cảnh. Bấm **Duyệt và tạo cảnh** để thêm Episode/Scene vào Script Studio; hoặc **Từ chối**. Nếu brief đã thay đổi trong lúc job chạy, tạo lại bản nháp để tránh áp dụng ngữ cảnh cũ. Script chưa tự được duyệt thành version sản xuất; vào Script Studio để chỉnh và duyệt.

Ở mục **Hình làm asset**, nhập prompt, stable asset ID, tên, loại và bấm **Tạo ảnh ứng viên**. Khi `READY`, xem ảnh. Bấm **Đưa vào Review Inbox** rồi duyệt item tại đó. Chỉ lúc này ảnh mới thành AssetVersion trong Asset Library và có thể ghim vào scene/shot. Ảnh mock là mẫu tạo bằng thuật toán để thử quy trình, không phải tranh AI.

Mặc định cả hai mục ở **Mock, miễn phí**. Để gọi OpenAI thật, cấu hình `OPENAI_API_KEY` và `ENABLE_PAID_PROVIDERS=true` trong `.env`, rồi chạy `docker compose --profile app up -d --force-recreate api ai-worker` nếu đang dùng Compose. Chọn OpenAI trong form, nhập model text được tài khoản hỗ trợ hoặc dùng image model hợp lệ, rồi đánh dấu xác nhận riêng cho từng request. Brief/prompt sẽ được gửi tới OpenAI; pilot chưa ước tính giá hay giới hạn ngân sách. Không thêm API key vào frontend hoặc Git. Không có khóa API thì tiếp tục dùng mock hoặc nhập ảnh qua Web Upload/Bridge.

**ChatGPT/ChatGPT Work:** nút **Mở ChatGPT** mở trang riêng, và **Sao chép brief** giúp chuyển ngữ cảnh thủ công. Web hiện không nhúng nguyên giao diện ChatGPT/Work bằng iframe và không tự lấy nội dung từ hội thoại đó. Tích hợp hai chiều cần MCP qua HTTPS và OAuth/kiểm tra quyền tài khoản; MCP hiện chỉ chạy local development.

## Nhập một gói ZIP mẫu

Tạo dữ liệu mẫu an toàn rồi nén đúng hai thư mục `manifests` và `assets`:

```bash
node examples/make-sample-import.mjs /tmp/film-sample
(cd /tmp/film-sample && zip -r /tmp/film-sample.zip manifests assets)
```

Trong **Review Inbox → Import export package**, chọn `/tmp/film-sample.zip`, bấm **Import ZIP**, sau đó duyệt từng item. Manifest phải nằm tại `manifests/export-manifest.json`. ZIP có đường dẫn vượt thư mục, định dạng không hợp lệ hoặc kích thước vượt giới hạn bị từ chối. Mặc định giới hạn upload là 50 MB.

## Local Bridge cho thư mục export

Trong project → **Overview**, tạo mã ở Bridge panel. Dùng `PROJECT_ID` của project và một thư mục export có `manifests/export-manifest.json`:

```bash
pnpm --filter @film/local-bridge dev pair http://localhost:43181 PAIR_CODE /absolute/path/to/export PROJECT_ID
pnpm --filter @film/local-bridge dev scan /absolute/path/to/export
pnpm --filter @film/local-bridge dev watch /absolute/path/to/export
```

Bridge chỉ quét thư mục đã chọn, lưu token thiết bị và SQLite outbox trong `.filmstudio/` của thư mục đó. Khi offline, chạy lại `scan` hoặc để `watch` tiếp tục sau khi mạng hoạt động; item đồng bộ vẫn chờ duyệt trong Web. Bảo vệ thư mục `.filmstudio/` vì chứa token thiết bị.

## MCP local dành cho lập trình viên

Đặt `MCP_LOCAL_DEV=true` trong `.env`, rồi chạy `pnpm --filter @film/mcp-server dev`. Gateway nghe trên loopback cổng 43184, endpoint `/mcp`, yêu cầu Bearer JWT của người dùng. Công cụ hiện có: tìm project, đọc project state/work packet/assets/import status, gửi metadata asset dưới dạng draft, mở work session và gửi script patch để người dùng review. MCP không duyệt, xóa hoặc xuất bản. Tích hợp ChatGPT Work từ xa cần HTTPS, OAuth 2.1 và kiểm tra quyền tài khoản, hiện chưa triển khai.

## Sao lưu và phục hồi

Các script này tạo snapshot lạnh cho PostgreSQL, Redis và kho media của **Compose project hiện tại**. Backup cần thư mục đích chưa tồn tại. Restore **thay thế dữ liệu local hiện có**; nên tạo backup mới trước khi phục hồi.

```bash
scripts/backup-local.sh backups/$(date +%Y%m%d-%H%M%S)
scripts/restore-local.sh backups/TEN_THU_MUC_BACKUP
```

Script dừng các service, kiểm tra SHA256 khi restore và khởi động lại những service trước đó đang chạy. Giữ backup ngoài Git và hạn chế người truy cập vì có thể chứa tài khoản và media riêng.

## Kiểm tra và xử lý lỗi thường gặp

- Nếu Web không tải, chạy `docker compose --profile app ps` hoặc kiểm tra terminal `pnpm dev`; API health phải trả `ok: true`.
- Nếu import không duyệt được, xem `mediaState`; `PENDING_BINARY` nghĩa là metadata có tham chiếu ảnh nhưng chưa có bytes.
- Nếu job đứng ở trạng thái chờ, kiểm tra Redis và worker tương ứng trong `docker compose --profile app ps` hoặc terminal dev.
- Nếu render thất bại, chỉ dùng approved takes, trim/duration hợp lệ và xem lỗi hiện trong thẻ Render; worker dùng FFmpeg.
- Nếu Bridge báo đã đồng bộ, xem Review Inbox; cùng `exportId` và checksum được xử lý idempotent.
- Kiểm tra source bằng `pnpm check`; chạy tích hợp với stack đang hoạt động theo các lệnh trong [Code Guide](CODE_GUIDE.md#kiểm-thử-và-dữ-liệu-mẫu).

Không đưa `.env`, API keys, media riêng hoặc thư mục backup lên Git.
