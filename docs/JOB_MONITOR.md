# Theo dõi tác vụ nền

Trong một dự án, mở tab **Tác vụ**. Bộ lọc **Đang chạy** hiển thị các job chờ hoặc đang xử lý; **Tất cả** hiển thị tối đa 100 job gần nhất. Chọn một job để xem loại công việc, bước hiện tại, tiến độ, kết quả/lỗi và log theo thời gian. Màn hình tự làm mới mỗi 3 giây khi tab trình duyệt đang hiển thị.

Các luồng được theo dõi: nhập ảnh Google Drive, tạo kịch bản/ảnh/gợi ý cảnh, kiểm tra prompt video, tạo video shot, trích frame cuối và render phim. Trạng thái chính của import/generation/render nằm trong PostgreSQL, còn các log tiến độ nằm tạm trong Redis. Thao tác nhập/tạo thủ công đã hoàn tất ngay có thể xuất hiện trong danh sách mà không có log worker.

Khi bấm **Tạo gói prompt** trong Script Studio hoặc mở gói prompt từ Timeline, lỗi kiểm tra như prompt quá dài được ghi thành tác vụ **Kiểm tra prompt video** với trạng thái `FAILED`. Mở bộ lọc **Tất cả**, chọn tác vụ đó để xem shot, provider, giới hạn ký tự và lý do trong nhật ký. Tác vụ kiểm tra này không gọi provider và có chi phí bằng 0. Lỗi từ job tạo video đã gửi cũng hiện lý do ngay tại bước `FAILED` trong nhật ký. Những lỗi xảy ra trước bản cập nhật này không được ghi lại sau đó.

## Lưu giữ và quyền truy cập

- Mỗi job chỉ giữ **200 dòng log cuối** trong Redis. Biến `JOB_LOG_TTL_SECONDS` mặc định là `86400` (24 giờ), cho phép từ 300 giây đến 7 ngày. Mỗi dòng mới gia hạn TTL; sau khi job xong và không có dòng mới, Redis tự xóa log. Trạng thái/kết quả trong PostgreSQL vẫn còn để tra cứu. Xóa project cũng xóa log Redis của project.
- API xác thực project trước khi đọc log. Log không chứa prompt, token, API key, media hay nội dung ảnh/video. Thông báo lỗi hiển thị được rút gọn và che URL/credential thông dụng.
- Redis có thể mất log khi container bị xóa hoặc cấu hình không lưu dữ liệu; job vẫn chạy và trạng thái PostgreSQL vẫn hiển thị. Đây là nhật ký hỗ trợ vận hành, không phải audit log lâu dài.

## API và mã nguồn

- `GET /v1/projects/:id/monitor/jobs`: danh sách job của project đã đăng nhập.
- `GET /v1/projects/:id/monitor/jobs/:kind/:jobId`: chi tiết và các sự kiện Redis. `kind` là `drive`, `generation`, `render` hoặc `extract`.
- `GET /v1/shots/:id/production-prompt`: xem gói prompt, không tạo tác vụ. `POST` cùng đường dẫn được dùng khi người dùng chủ động tạo gói; nếu kiểm tra thất bại, phản hồi chứa `jobId` để tìm tác vụ lỗi.
- Ghi log bằng `jobTelemetry.append(projectId, kind, jobId, stage, message, progress)` từ `packages/job-telemetry/src/index.ts`. Chỉ dùng thông báo ngắn, tránh dữ liệu nhạy cảm. Worker ghi các mốc xử lý; API có thể ghi mốc `QUEUED` khi xếp hàng.

Kiểm tra sau deploy: mở tab **Tác vụ**, bắt đầu một lượt nhập Drive hoặc job mock; chọn job và xác nhận các mốc tiến độ xuất hiện. Kiểm tra TTL bằng `redis-cli TTL film:job-events:v1:<projectId>:<kind>:<jobId>` trong container Redis. Sau TTL, log biến mất nhưng trạng thái job vẫn xem được.
