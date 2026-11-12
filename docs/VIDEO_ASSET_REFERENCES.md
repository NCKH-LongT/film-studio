# Ảnh tham chiếu và nhịp video theo shot

Trong **Script Studio → Bản đồ ảnh và prompt video**, chọn shot và provider rồi bấm **Tạo gói prompt**. Mục **Ảnh gửi thật tới provider** hiển thị ảnh đã ghim vào shot; chọn ảnh cần tải lên trước khi xác nhận job trả phí. Thứ tự `#1`, `#2`… là thứ tự truyền lên API. Prompt có thể sửa; server sẽ thêm danh sách ảnh và vai trò theo đúng thứ tự vào cuối prompt khi tạo job.

| Provider | Cách gửi ảnh hiện có | Giới hạn trong ứng dụng |
| --- | --- | --- |
| Viggle | Chế độ **Ảnh tham chiếu** gửi từng tệp PNG/JPEG/WebP bằng `reference_image`; chế độ **Ảnh đầu/cuối** gửi `first_frame_image` và `last_frame_image` nếu shot có frame cuối | Tối đa 4 ảnh tham chiếu hoặc 1 ảnh đầu + 1 ảnh cuối; hai chế độ không được trộn |
| Kling 3.0 image-to-video | Ảnh chọn là `first_frame`; `last_frame` chỉ được gửi khi dùng đúng first frame đã gắn với shot | 1 ảnh đầu; ảnh nhân vật/props/bối cảnh khác cần được ghép vào first frame trước, hoặc cần tích hợp thêm Kling Element/Omni riêng |
| BytePlus · Seedance 2.0/2.5 | Các ảnh chọn được gửi với `role: reference_image` theo thứ tự; prompt ghi vai trò từng ảnh | Tối đa 9 / 30 ảnh tùy model cấu hình |

Chọn ít ảnh thật sự liên quan đến shot, ưu tiên một ảnh nhân vật, một đạo cụ và một bối cảnh nếu có. Ảnh thiếu trong bản đồ phải nhập, duyệt và gắn trước khi tạo video.

Với shot **5 giây**, prompt mặc định chỉ lấy một nhịp hành động chính và yêu cầu chuyển động thời gian thực, tốc độ cơ thể tự nhiên, không tua nhanh hoặc dựng montage. Nếu shot cần nhiều hành động, tăng thời lượng hoặc chia thành nhiều shot. Tùy chọn **Tối ưu prompt** của Viggle mặc định tắt vì provider có thể viết lại prompt. Người dùng có thể bật lại khi muốn thử.

Worker lưu nguyên MP4 từ provider, không thêm bộ lọc tăng tốc. `VideoTake.durationSec` là thời lượng MP4 thực tế đo bằng `ffprobe` và được hiển thị bên cạnh take. Nếu take dài gần đúng 5 giây nhưng hành động vẫn nhanh, cần rút số hành động trong prompt hoặc tăng thời lượng; nếu MP4 thực tế ngắn hơn, kiểm tra task provider và media đầu ra.

Đã kiểm tra luồng request bằng test giả lập; chưa gửi job trả phí tới provider thật. Xem tài liệu chính thức: [Viggle reference images](https://docs.viggle.ai/v1/api-reference/videos/create-from-reference-video), [Kling 3.0 image-to-video](https://kling.ai/document-api/apiReference/model/imageToVideo), [BytePlus Seedance](https://docs.byteplus.com/en/docs/ModelArk/create-video-generation-task-api).
