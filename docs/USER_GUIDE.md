# Hướng dẫn sử dụng — AI Film Studio local pilot

Đây là hướng dẫn cho bản chạy trên máy local. Các tính năng còn thiếu và kết quả kiểm thử được ghi trong [Implementation Status](IMPLEMENTATION_STATUS.md). Video có thể chạy bằng **mock** để thử luồng sản xuất; các adapter Viggle, Kling và BytePlus ModelArk có thể gửi job thật khi server có API key và người dùng xác nhận phí. Xem [cấu hình provider video](VIDEO_PROVIDER_GENERATION.md).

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

1. Nhận tài khoản từ admin rồi đăng nhập. Admin tạo tài khoản và chọn role trong **Dashboard → Quản lý tài khoản**; xem [hướng dẫn admin](ADMIN_USERS.md). Tạo phim ở **Dashboard → Tạo phim mới**: nhập tên, nội dung/ý tưởng chính, thể loại, độ dài mục tiêu tính bằng phút, khán giả, phong cách hình ảnh, ngôn ngữ và tỷ lệ khung hình. Mở project → **Overview → Chỉnh cấu hình phim** để sửa brief. Khi mở lại trang, project vẫn nằm trong workspace.
2. Mở project → **Review Inbox → Tải tệp / ZIP**. Nhập stable asset ID, tên, loại (`CHARACTER`, `PROP`, `LOCATION`, `COSTUME`), tài liệu MD/JSON/YAML và tùy chọn ảnh PNG/JPEG/WebP; bấm **Đưa vào Review Inbox**. Chuyển sang **Chờ duyệt** để xem trước, chọn nhiều ảnh và bấm **Duyệt** hoặc **Từ chối đã chọn**. Có thể lọc giữa mục chờ và tất cả. Nếu hiện `PENDING_BINARY`, cần bổ sung ảnh thật trước khi duyệt.
3. Vào **Asset Library** để xem asset đã duyệt, ảnh và số version. Import cùng nội dung qua nguồn có idempotency key không tạo thêm bản trùng; phiên bản đã duyệt là bất biến.
4. Vào **Script Studio** → thêm Episode, Scene, Shot. Chọn các mục con **Kịch bản & asset**, **Shot**, **Prompt video**, **AI & góp ý** để xem từng phần. Viết **Action** và **Dialogue**; editor tự lưu sau khoảng 1,5 giây hoặc bấm **Save scene**. Chờ nhãn `Saved` trước khi duyệt. Tìm asset theo ID/tên rồi chọn `@ID`, hoặc dùng **Attach**; scene lưu liên kết đến version cụ thể. Có thể chọn nhiều tập rồi bấm **Duyệt tập đã chọn**; mỗi tập tạo một snapshot bất biến bao gồm toàn bộ cảnh và shot hiện có. Cảnh/shot nháp chưa có phiên bản tập được duyệt và chưa có job/take liên quan có thể xóa tại đây. Nếu hai lần sửa dựa trên cùng revision, lần cũ nhận lỗi xung đột và cần tải lại.
5. Ở scene, **AI scene suggestions** dùng `Mock (no cost)` để nhận đề xuất. Xem phần current/proposed rồi chọn **Apply and approve** hoặc **Reject**. Provider Gemini/Claude/Grok cần khóa, cờ `ENABLE_PAID_PROVIDERS=true` và xác nhận cuộc gọi tính phí; giá chưa được tính trong pilot.
6. Ở shot, chọn asset ảnh đã duyệt cho **First frame** và tùy chọn **Last frame**. Shot tiếp theo có thể dùng **Use previous shot's last frame as first**. Khi script đã duyệt và first frame sẵn sàng, nhập prompt rồi **Generate mock take**. Chờ take xuất hiện, xem video và bấm **Select take** để duyệt. Worker trích actual last frame từ take được chọn. Các thay đổi đầu vào liên quan có thể đánh dấu shot/frame phụ thuộc là `STALE`.
7. Vào **Timeline** → chọn approved take, chỉnh thứ tự/trim, tỷ lệ `16:9` hoặc `9:16`, FPS 24/30. Tùy chọn thêm subtitle với thời điểm bắt đầu/kết thúc; bấm **Save timeline version** rồi **Render MP4**. Khi trạng thái `READY`, xem và tải MP4; nếu có subtitle, tải SRT. Timeline hiện chưa có UI hòa âm/SFX hay proxy preview.

Trong lúc nhập Drive, tạo ảnh/video hoặc render, mở tab **Tác vụ** trong project để xem job đang chạy. Bấm vào một job để xem bước xử lý, tiến độ, lỗi và log. Log tự xóa sau 24 giờ mặc định; [cấu hình và API](JOB_MONITOR.md).

Chủ workspace có thể bấm **Xóa dự án** trong trang phim, nhập đúng tên phim và xác nhận. Hệ thống xóa tập, cảnh, shot, asset, ảnh, video, bản dựng và các bản nháp của dự án khỏi database và MinIO; thao tác này không thể hoàn tác. Tệp gốc trên Google Drive vẫn còn. Nếu việc dọn media bị gián đoạn, project hiện **Đang dọn dữ liệu** trên Dashboard; bấm **Hoàn tất xóa** để thử lại. Dự án còn job nhập Drive, sinh nội dung hoặc render đang chạy phải đợi job kết thúc trước khi xóa. Xem [chi tiết quyền và API](PROJECT_LIFECYCLE_AND_BATCH_REVIEW.md).

## Nhập bộ ảnh từ Google Drive

Trong **Review Inbox → Google Drive**, dán link thư mục chia sẻ công khai rồi bấm **Tải bộ ảnh**. Có thể đặt ba thư mục cấp đầu **Nhân vật**, **Props**, **Bối cảnh** hoặc đặt từng bộ ảnh ngay dưới gốc. Với cách thứ hai, chọn thêm tệp prompt C/P/B/F trong cùng form để ảnh được phân loại và map vào cảnh; nếu chưa có prompt, ảnh vẫn tải vào Review Inbox nhưng phải nạp prompt trước khi duyệt. Job tải các ảnh PNG/JPEG/WebP và tạo item chờ duyệt. Nếu batch tải lỗi hoặc mới tải được một phần, bấm **Thử lại batch · chỉ tải ảnh thiếu** ngay trong tab Google Drive. Hệ thống quét lại thư mục nhưng giữ nguyên ảnh đã lưu. Sau khi duyệt, **Asset Library** hiển thị ba nhóm; bấm từng ảnh để phóng to và xem tên, thuộc tính, gợi ý tập/cảnh, tập phim đang dùng thật. Cần `GOOGLE_DRIVE_API_KEY` trên API server; xem [hướng dẫn cấu trúc Drive và cấu hình](DRIVE_ASSET_IMPORT.md).

## Tạo cốt truyện, cảnh và hình qua MCP Apps

Xem [hướng dẫn MCP Apps UI](MCP_APPS_UI.md) để mở Film Studio card trong ChatGPT/Work, gửi dàn ý về web để duyệt và xử lý ảnh `PENDING_BINARY`. AI Studio trong web hiển thị bản nháp từ MCP và có chế độ Mock để kiểm tra quy trình local.

Mở project → **AI Studio**. Ở mục **Kịch bản BytePlus**, chọn số tập, phút mỗi tập và ngôn ngữ thoại, rồi bấm **Sao chép prompt kịch bản**. Dán prompt vào ChatGPT/Work. Bấm **Tải kịch bản BytePlus mẫu** để xem tệp đầu ra có shot và `Refs` đúng chuẩn. Khi đã kết nối MCP, ChatGPT có thể gửi kịch bản bằng `film_submit_byteplus_script`; nếu chưa, dán văn bản trả về vào AI Studio và bấm **Kiểm tra và gửi bản nháp**. Xem [định dạng và ví dụ](BYTEPLUS_SCRIPT_WORKFLOW.md). Bạn vẫn có thể dùng form **Kiểm tra luồng bằng Mock** để tạo mẫu.

Khi job `READY`, xem logline, synopsis và danh sách cảnh. Bấm **Duyệt và tạo cảnh** để thêm Episode/Scene vào Script Studio; hoặc **Từ chối**. Nếu brief đã thay đổi sau khi tạo bản nháp, tạo lại để tránh áp dụng ngữ cảnh cũ. Kịch bản chưa tự được duyệt thành version sản xuất; vào Script Studio để chỉnh và duyệt. Heading, số cảnh nguồn và nhân vật của kịch bản theo mẫu vẫn được giữ trong scene.

Ở mục **Hình làm asset**, form Mock nhận prompt, stable asset ID, tên, loại và tạo ảnh mẫu. Khi `READY`, xem ảnh, bấm **Đưa vào Review Inbox** rồi duyệt item. Với ảnh từ ChatGPT, gửi metadata qua MCP; mở item `PENDING_BINARY` trong Review Inbox, bấm **Tải ảnh còn thiếu** để gắn tệp thật rồi duyệt. Chỉ sau khi duyệt, ảnh mới thành AssetVersion trong Asset Library và có thể ghim vào scene/shot.

Với bộ prompt ảnh theo mã C/P/B/F và cảnh như tài liệu Martin, vào **AI Studio → Prompt ảnh** để nạp tệp `.txt`/`.md`. Bấm **Tải bộ prompt ảnh mẫu** cạnh ô chọn tệp để xem các mục bắt buộc và cách đặt mã; link mẫu cũng có ở **Review Inbox → Google Drive**. Chọn mã ảnh/biến thể hoặc cảnh, bấm **Ghép prompt**, rồi sao chép sang ChatGPT/Work. Giao diện báo ảnh `REF` nào đã có bản duyệt và ảnh nào thiếu. Ảnh thật tải về bằng Drive hoặc **Tạo item chờ ảnh** → Review Inbox; xem [tên file và hướng dẫn đầy đủ](IMAGE_PROMPT_CATALOG.md).

Nếu có **cả kịch bản và bộ prompt ảnh**, tạo project mới rồi vào **AI Studio → Nhập 2 tệp**. Tải cặp tệp mẫu ngay cạnh hai ô chọn tệp, thay tên phim, tập, cảnh, nhân vật và mã ảnh đồng bộ trong cả hai tệp. Chọn hai tệp `.txt`/`.md`, kiểm tra thống kê, sau đó tạo bản đồ sản xuất. Script Studio hiện tập/cảnh/shot nháp và các mã ảnh cần cho từng cảnh. Khi ảnh thật đã được duyệt trong Review Inbox, hệ thống ghim đúng phiên bản; tại cảnh, bấm **Gắn lại ảnh đã duyệt** nếu cần. Chọn shot và **BytePlus · Seedance**, Kling hoặc Viggle để xem ảnh tham chiếu, sửa prompt, chọn thông số và gửi job khi provider đã được cấu hình. Video hoàn tất xuất hiện để preview và duyệt take. Xem [hướng dẫn chi tiết](PRODUCTION_TWO_FILE_IMPORT.md).

Hai form tạo mẫu dùng Mock để thử quy trình trên máy local; chúng không gọi OpenAI API. Để ChatGPT/Work tạo nội dung, kết nối MCP theo hướng dẫn trên và gửi bản nháp về dự án.

**ChatGPT/ChatGPT Work:** nút **Mở ChatGPT** mở trang riêng, và **Sao chép prompt kịch bản** tạo yêu cầu có brief cùng project ID. Sau khi cài plugin, gọi `film_open_studio` để card Film Studio hiện ngay trong ChatGPT/Work. Kết nối từ xa cần HTTPS, OAuth và quyền tài khoản; gateway từ xa dùng HTTPS và OAuth; xem hướng dẫn MCP Apps.

## Nhập một gói ZIP mẫu

Tạo dữ liệu mẫu an toàn rồi nén đúng hai thư mục `manifests` và `assets`:

```bash
node examples/make-sample-import.mjs /tmp/film-sample
(cd /tmp/film-sample && zip -r /tmp/film-sample.zip manifests assets)
```

Trong **Review Inbox → Tải tệp / ZIP**, bấm biểu tượng tải xuống cạnh ô ZIP để lấy gói mẫu hoặc prompt hướng dẫn AI tạo gói, chọn ZIP rồi bấm **Import ZIP**. Sau đó duyệt từng item. Manifest phải nằm tại `manifests/export-manifest.json`. ZIP có đường dẫn vượt thư mục, định dạng không hợp lệ hoặc kích thước vượt giới hạn bị từ chối. Mặc định giới hạn upload là 50 MB. Bộ ảnh lớn đã có mã C/P/B/F nên giải nén rồi dùng **Nhập thư mục ảnh đã giải nén** để giữ mapping với cảnh/shot; không đưa vào một ZIP vượt 50 MB.

## Local Bridge cho thư mục export

Trong project → **Overview**, tạo mã ở Bridge panel. Dùng `PROJECT_ID` của project và một thư mục export có `manifests/export-manifest.json`:

```bash
pnpm --filter @film/local-bridge dev pair http://localhost:43181 PAIR_CODE /absolute/path/to/export PROJECT_ID
pnpm --filter @film/local-bridge dev scan /absolute/path/to/export
pnpm --filter @film/local-bridge dev watch /absolute/path/to/export
```

Bridge chỉ quét thư mục đã chọn, lưu token thiết bị và SQLite outbox trong `.filmstudio/` của thư mục đó. Khi offline, chạy lại `scan` hoặc để `watch` tiếp tục sau khi mạng hoạt động; item đồng bộ vẫn chờ duyệt trong Web. Bảo vệ thư mục `.filmstudio/` vì chứa token thiết bị.

## MCP local dành cho lập trình viên

Đặt `MCP_LOCAL_DEV=true` trong `.env`, rồi chạy `pnpm --filter @film/mcp-server dev`. Gateway nghe trên loopback cổng 43184, endpoint `/mcp`, yêu cầu Bearer JWT của người dùng. Công cụ hiện có: tìm project, đọc project state/work packet/assets/import status, gửi metadata asset dưới dạng draft, mở work session và gửi script patch để người dùng review. MCP không duyệt, xóa hoặc xuất bản. Tích hợp ChatGPT Work từ xa dùng HTTPS và OAuth; xem [MCP Apps UI](MCP_APPS_UI.md) để kết nối.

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
