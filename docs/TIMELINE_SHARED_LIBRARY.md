# Timeline, phụ đề và thư viện dùng chung

## Checklist triển khai và ảnh hưởng

| Mục | Trạng thái | Ảnh hưởng cần kiểm tra |
| --- | --- | --- |
| Popup gói prompt/ảnh | Hoàn tất | Không thay đổi job có phí khi chỉ mở popup |
| Track video/âm thanh/phụ đề, playhead và tỷ lệ thời gian | Hoàn tất | Vị trí và điểm cắt phải được lưu cùng timeline |
| Cắt, kéo, nhân bản nhạc; xuất đoạn cắt tạm trên máy | Hoàn tất | File tạm do trình duyệt ghi WebM/OGG, không tải lên server |
| Preview nhiều clip, nhạc và phụ đề | Hoàn tất | Preview trình duyệt đồng bộ gần đúng; MP4 render là kết quả cuối |
| Phụ đề hiển thị trên MP4 và SRT | Hoàn tất | Cần font DejaVu và FFmpeg libass trong image render worker |
| Ảnh đại diện take, popup hai cột và chú thích dấu ba chấm | Hoàn tất | Ảnh thu nhỏ tải theo nhu cầu, không tải cả bộ khi đóng popup |
| Album ảnh và âm thanh dùng chung | Hoàn tất | Chia sẻ là hành động chủ động; nhập tạo bản sao độc lập; dung lượng dự án đích được tính quota |
| Hướng dẫn MCP trong plugin | Hoàn tất | Cần Refresh plugin sau deploy để thấy công cụ `film_get_help` |

## Cách dùng timeline

Mở dự án → **Timeline**. Thêm take đã duyệt, kéo các khối video để đổi thứ tự. Thanh vàng là playhead; bấm trên thước hoặc kéo thanh frame để chọn thời điểm. Dùng thanh **Tỷ lệ thời gian** để thu/phóng track. Bấm clip để chỉnh điểm cắt, zoom và âm lượng; nút **Mở gói prompt và ảnh** mở hộp thoại riêng.

Tải nhạc từ máy hoặc **Thư viện âm thanh dùng chung**. Nhạc hiện theo đúng thời lượng trên hàng AUDIO. Kéo khối để đổi vị trí, kéo mép để rút ngắn, chọn khối để cắt tại playhead, nhân bản hoặc đặt điểm âm lượng. Nút **Lưu đoạn cắt trên máy** tạo tệp tạm bằng MediaRecorder của trình duyệt. Trình duyệt không hỗ trợ MediaRecorder vẫn có thể lưu timeline và render bình thường.

Thêm phụ đề tại playhead, kéo cả khối để dời thời điểm, kéo hai mép để đổi khoảng hiển thị. Nội dung dài được xuống dòng trong preview và bản render. Bản MP4 có phụ đề gắn trực tiếp; tệp SRT vẫn tải riêng được. Lưu timeline trước khi bấm Render.

## Thư viện dùng chung

Trong **Asset Library**, bấm **Chia sẻ bộ ảnh** ở bộ nhân vật, props hoặc bối cảnh đã duyệt. Thao tác này công bố bộ ảnh cho các tài khoản Film Studio. Người dùng khác chọn **Tìm bộ ảnh dùng chung** → tìm tên → **Thêm vào dự án**. Trong Timeline, chọn một đoạn âm thanh đã tải lên rồi bấm **Chia sẻ âm thanh**; người khác tìm và thêm qua **Thư viện âm thanh dùng chung**.

Server sao chép tệp sang vùng thư viện khi chia sẻ và tạo bản sao riêng trong dự án nhận khi nhập. Xóa dự án nguồn hoặc gỡ chia sẻ không xóa bản sao đã nhập. Nhập lại cùng bộ ảnh vào một dự án không tạo thêm asset; nhập lại cùng tệp nhạc trả về bản đã có. Ảnh được ghim theo phiên bản trong dự án nhận như các asset khác.

## Triển khai và kiểm thử

Migration `20261113080000_shared_library` cần chạy trước API mới. Docker image cài `fonts-dejavu-core` để FFmpeg hiển thị ký tự tiếng Việt khi gắn phụ đề.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm test
corepack pnpm typecheck
corepack pnpm build
API_URL=http://127.0.0.1:43181 node tests/shared-library.mjs
RENDER_TEST_CLIPS=1 API_URL=http://127.0.0.1:43181 node tests/render.mjs
```

Hai bài kiểm thử cuối cần PostgreSQL, Redis, MinIO, API, media worker và render worker local đang chạy. Không dùng tài khoản production. Kiểm thử xuất video dùng provider mock, không gọi API có phí.
