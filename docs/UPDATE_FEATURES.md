# Các chức năng trong `update.md`

## Cập nhật và chạy local

```bash
corepack pnpm install --frozen-lockfile
docker compose up -d postgres redis minio
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm build
```

Chạy API, Web và các worker theo [CODE_GUIDE.md](CODE_GUIDE.md). Jenkins chạy migration trước khi khởi động ứng dụng. Không đưa `.env`, Firebase service account hoặc khóa provider vào Git. Có thể đặt `USER_PROVIDER_KEY_SECRET` riêng (ít nhất 32 ký tự) trong cùng credential `.env` của API và mọi worker. Giữ bí mật này ổn định: đổi khóa mà không mã hóa lại dữ liệu sẽ khiến các key đã lưu không đọc được. Nếu không đặt, hệ thống dùng `JWT_SECRET` hiện hành.

## MCP và shot

ChatGPT Work gọi `film_get_episode_work` để đọc tập, cảnh, `revision`, shot và phiên bản asset đang ghim. Gọi `film_get_shot_work` để xem một shot cùng asset hiệu lực và lịch sử take. Sau đó gọi `film_sync_scene_shots` với `sceneId`, `expectedRevision`, `mode` và `shots`:

- `append` chỉ thêm shot mới; mã shot đã tồn tại trả 409.
- `sync` cập nhật shot cùng `stableId`, xóa shot vắng mặt. `shots: []` xóa hết shot đủ điều kiện.
- Shot có take hoặc job không thể bị xóa; ảnh ghim phải là phiên bản đã lưu trong cùng dự án.
- Revision cũ trả 409; đọc lại tập trước khi gửi lại. Thao tác này cập nhật bản làm việc; người dùng duyệt lại kịch bản trên Web trước khi tạo video theo phiên bản mới.

Gói prompt video lấy cả asset ghim ở scene và ở shot. Các bản asset/take đã duyệt vẫn là bản riêng, không bị ghi đè.

## Timeline và video

Trong trang timeline, kéo clip để đổi thứ tự, cắt clip tại playhead, kéo phụ đề, thêm nhạc và phụ đề bằng các nút trên track. Chỉnh tiếng gốc, tắt tiếng clip, đặt điểm âm lượng theo thời gian cho clip và nhạc. Track âm thanh hỗ trợ nhiều đoạn, kéo vị trí, cắt, nhân bản và thu phóng thước thời gian. Preview nối các clip và hiển thị phụ đề; worker gắn phụ đề vào MP4 và vẫn xuất SRT riêng. Xem [TIMELINE_SHARED_LIBRARY.md](TIMELINE_SHARED_LIBRARY.md) để dùng thư viện ảnh và âm thanh chung.

Chọn clip để mở prompt và ảnh hiện hành, sửa prompt, chọn lại ảnh, rồi xác nhận job có phí. Take mới phải được duyệt trước khi thay clip; take cũ vẫn tồn tại. Danh sách phiên bản video hiển thị cả take đã duyệt, chờ duyệt và bị từ chối. Có thể chọn nhiều take để xóa. Take đang được phiên bản timeline lưu tham chiếu sẽ bị chặn xóa. Trong mục phiên bản timeline, xóa bản cũ chưa render để gỡ tham chiếu; bản đã render luôn giữ lịch sử đầu vào.

Nút quay lại timeline đưa về dự án đang mở. Xóa dự án vẫn yêu cầu quyền OWNER, nhập đúng tên phim, chờ job đang chạy xong, rồi xóa dữ liệu DB, MinIO, Firebase và log Redis theo phạm vi dự án.

## Quản trị, key cá nhân và thống kê

Menu **Tài nguyên hệ thống** chỉ mở cho ADMIN: xem user, project, số asset/take và dung lượng; đặt giới hạn số dự án, byte mỗi dự án, lượt gọi model và giây video. Giá trị trống nghĩa là không giới hạn. Giới hạn số dự án áp dụng theo người tạo dự án. Giới hạn byte được kiểm tra ở luồng tải ảnh/nhạc và đầu ra image/video/render của worker. Lượt gọi model được tính khi worker chuẩn bị gọi provider; giây video được giữ lúc gửi job và hoàn lại khi job thất bại. Các bộ đếm đã dùng không tự đặt lại khi admin thay giới hạn.

Người dùng lưu key ByteDance, BytePlus, Viggle, Kling hoặc JSON Firebase trong **Khóa provider của tôi**. Server mã hóa bằng AES-GCM; API chỉ trả trạng thái đã cấu hình. Dự án ghim Firebase bucket sau lần ghi đầu tiên; không thể xóa key Firebase khi còn dự án dùng bucket đó. Worker dùng key riêng của người gửi job khi có, nếu không dùng key chung từ `.env`.

Thống kê dự án được lưu ở `ProjectStatsSnapshot`; API đánh dấu hết hạn sau thao tác và làm mới khi đọc hoặc qua lịch nền. Job worker cũng đánh dấu hết hạn khi tạo tệp mới. Nút **Quét và đối soát kho tệp** chủ động quét MinIO và Firebase, báo tệp chưa map và lỗi đọc bucket. Phép quét chỉ báo cáo, không tự xóa. Trên kho lớn, thao tác có thể mất thời gian; xem `scanErrors` nếu credential Firebase hết hiệu lực.

## Giao diện và kiểm thử

Asset Library thu gọn ảnh theo bộ; bấm **Xem toàn bộ** để mở album và thao tác ảnh. Nút tải template dùng icon có nhãn truy cập. Chi tiết job có thể thu gọn và kéo đổi chiều rộng trên desktop; layout thu về một cột trên màn hình nhỏ.

```bash
corepack pnpm test
corepack pnpm build
node tests/update-features.mjs
API_URL=http://127.0.0.1:43181 node tests/update-workflow.mjs
RENDER_TEST_CLIPS=1 API_URL=http://127.0.0.1:43181 node tests/render.mjs
```

Hai bài kiểm thử cuối cần API, PostgreSQL, Redis, MinIO và media/render worker local đang chạy. Kiểm thử provider có phí dùng mock; không cần API key thật.
