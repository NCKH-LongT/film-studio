# Tạo video từ Script Studio

Trong **Script Studio → chọn cảnh → Prompt video**, chọn shot và Viggle, Kling hoặc Seedance, rồi bấm **Tạo gói prompt**. Film Studio lấy kịch bản đã duyệt, prompt của shot và các phiên bản ảnh đã ghim vào cảnh. Bảng hiển thị ảnh được dùng, ảnh còn thiếu và trạng thái kết nối provider. Khi đủ điều kiện, xác nhận chi phí rồi bấm **Tạo video từ ảnh và prompt**. Job xuất hiện trong tab Jobs; video hoàn tất xuất hiện ngay bên dưới để preview và duyệt take.

## Cấu hình

Giữ API key trong Jenkins Secret File `.env` trên server, tuyệt đối không đặt trong frontend hoặc Git:

```dotenv
ENABLE_PAID_PROVIDERS=true
VIGGLE_API_KEY=
KLING_API_KEY=
SEEDANCE_API_KEY=
SEEDANCE_MODEL=dreamina-seedance-2-5-260628
```

Chỉ cần điền key của provider muốn dùng. `SEEDANCE_MODEL` phải là model Dreamina Seedance 2.0 hoặc 2.5 đã bật trong tài khoản BytePlus và hỗ trợ `reference_image`; ID có thể thay đổi theo tài khoản. Deploy lại API và `media-worker` để nhận cấu hình mới. Mặc định `ENABLE_PAID_PROVIDERS=false`, nên gói prompt vẫn xem và sao chép được nhưng không có nút gửi job tính phí.

Các key hiện là **cấu hình chung của server**, không phải key riêng do từng người dùng nhập trên web. Chỉ thành viên có quyền Editor trong project mới gửi hoặc tiếp tục job. Mỗi lần gửi mới cần xác nhận phí ở giao diện. Để cấp quyền theo từng người dùng cần thêm kho credential mã hóa và hạn mức riêng.

## Cách gửi ảnh

- **Viggle H3:** gửi ảnh đã duyệt đầu tiên làm first frame bằng multipart; nếu shot có last frame đã ghim thì gửi thêm. Gửi `quality=high` theo trường bắt buộc của API. Thời lượng 5–10 giây ở 768p.
- **Kling 3.0:** gửi first frame (hoặc ảnh đã duyệt đầu tiên) dưới dạng Base64, cùng last frame nếu có. Thời lượng 3–10 giây ở 720p. Ảnh nhân vật/props/bối cảnh khác được dùng để soạn prompt nhưng API image-to-video này chỉ nhận first/last frame; cần workflow Omni riêng nếu muốn gửi nhiều ảnh tham chiếu độc lập.
- **Seedance 2.0/2.5:** gửi tối đa 9 ảnh đã ghim làm `reference_image` qua BytePlus ModelArk, cùng prompt của shot. Thời lượng 3–10 giây ở 720p. Reference mode không trộn với strict first/last frame mode trong cùng request.

API tạo task bất đồng bộ; worker lưu task ID, theo dõi trạng thái, tải MP4 về MinIO, kiểm tra bằng `ffprobe`, rồi tạo take chờ duyệt. Nếu job thất bại **sau khi đã lưu task ID**, nút **Theo dõi lại task cũ** chỉ truy vấn task đó, không gửi yêu cầu tạo mới. Nếu không có task ID, kiểm tra lịch sử bên provider trước khi tạo job mới để tránh tính phí hai lần. Video trả về được lưu trong MinIO, còn URL tạm của provider không dùng để preview.

Giá Viggle 768p được ước tính theo thời lượng và phí enhance mặc định. Kling và Seedance không có giá cố định trong code vì phụ thuộc model và tài khoản; kiểm tra bảng giá và hạn mức hiện hành trước khi bật. Job vẫn ghi nhận chi phí thực nếu Kling trả về khoản thanh toán USD; các provider khác có thể chưa trả chi phí thực trong phản hồi task.

Tài liệu API chính thức: [Viggle H3](https://docs.viggle.ai/v1/api-reference/videos/create-from-first-frame), [Kling Image to Video](https://kling.ai/document-api/apiReference/model/imageToVideo), [BytePlus Seedance](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api).
