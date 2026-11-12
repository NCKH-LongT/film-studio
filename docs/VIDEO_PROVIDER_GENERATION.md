# Tạo video từ Script Studio

Trong **Script Studio → chọn cảnh → Prompt video**, chọn shot và Viggle, Kling hoặc **BytePlus · Seedance**. Với BytePlus, chọn model trước khi bấm **Tạo gói prompt**. Film Studio lấy kịch bản đã duyệt, prompt của shot và các phiên bản ảnh đã ghim vào cảnh. Bảng hiển thị ảnh được dùng, ảnh còn thiếu và trạng thái kết nối provider. Chọn thông số video cho job hiện tại, xác nhận chi phí rồi bấm **Tạo video từ ảnh và prompt**. Model và thông số được lưu cùng job; video hoàn tất xuất hiện ngay bên dưới để preview và duyệt take.

## Cấu hình

Giữ API key trong Jenkins Secret File `.env` trên server, tuyệt đối không đặt trong frontend hoặc Git:

```dotenv
ENABLE_PAID_PROVIDERS=true
VIGGLE_API_KEY=
KLING_API_KEY=
BYTEPLUS_API_KEY=
BYTEPLUS_MODEL=dreamina-seedance-2-5-260628
```

Chỉ cần điền key của provider muốn dùng. `BYTEPLUS_MODEL` là model mặc định trên web; có thể để trống và chọn model cho từng job, khi đó mặc định là Seedance 2.5. Web hỗ trợ các ID `dreamina-seedance-2-5-260628`, `dreamina-seedance-2-0-260128`, `dreamina-seedance-2-0-fast-260128` và `dreamina-seedance-2-0-mini-260615`. Model được chọn phải được **Activate** trong cùng project ModelArk của API key; giao diện chỉ hiển thị các model mà luồng ảnh tham chiếu của Film Studio hỗ trợ, không tự kiểm tra trạng thái Activate. Seedance 1.5 pro và Seedream tạo ảnh chưa thuộc luồng này. `SEEDANCE_API_KEY` và `SEEDANCE_MODEL` cũ vẫn được hỗ trợ nếu `BYTEPLUS_*` để trống. Deploy lại API và `media-worker` để nhận key hoặc model mặc định mới. Mặc định `ENABLE_PAID_PROVIDERS=false`, nên gói prompt vẫn xem và sao chép được nhưng không có nút gửi job tính phí.

Các key hiện là **cấu hình chung của server**, không phải key riêng do từng người dùng nhập trên web. Chỉ thành viên có quyền Editor trong project mới gửi hoặc tiếp tục job. Mỗi lần gửi mới cần xác nhận phí ở giao diện. Để cấp quyền theo từng người dùng cần thêm kho credential mã hóa và hạn mức riêng.

## Cách gửi ảnh

- **Viggle H3:** chọn gửi tối đa bốn ảnh tham chiếu hoặc một first frame và last frame (nếu có); hai chế độ không được trộn. Chọn `quality` low/high, 5–15 giây, độ phân giải 480p/768p/1080p/2k/4k, tỷ lệ khung hình, seed tùy chọn, enhance và watermark. Viggle luôn tạo âm thanh gốc; enhance làm tăng 1 credit.
- **Kling 3.0:** gửi first frame (hoặc ảnh đã duyệt đầu tiên) dưới dạng Base64, cùng last frame nếu có. Chọn 3–15 giây, 720p/1080p/4k, âm thanh native/off và cho phép chia nhiều góc máy. Tỷ lệ khung hình lấy từ ảnh đầu. Ảnh nhân vật/props/bối cảnh khác được dùng để soạn prompt nhưng API image-to-video này chỉ nhận first/last frame; cần workflow Omni riêng nếu muốn gửi nhiều ảnh tham chiếu độc lập.
- **BytePlus · Seedance 2.0/2.5:** gửi ảnh đã ghim làm `reference_image` qua ModelArk, cùng prompt của shot. Chọn độ phân giải theo model (480p/720p; thêm 1080p cho 2.5 và 2.0 chuẩn, 4k cho 2.0 chuẩn), tỷ lệ khung hình, âm thanh và watermark; Seedance 2.5 còn cho chọn seed. Seedance 2.0 nhận tối đa 9 ảnh và 4–15 giây; Seedance 2.5 nhận tối đa 30 ảnh và 4–30 giây. Với 2.5, request đặt `omni_reference_task_type=reference` để xác định đúng luồng. Reference mode không trộn với strict first/last frame mode trong cùng request; `camera_fixed` không hỗ trợ reference image nên không có trong form.

API tạo task bất đồng bộ; worker lưu task ID, theo dõi trạng thái, tải MP4 về MinIO, kiểm tra bằng `ffprobe`, rồi tạo take chờ duyệt. Nếu job thất bại **sau khi đã lưu task ID**, nút **Theo dõi lại task cũ** chỉ truy vấn task đó, không gửi yêu cầu tạo mới. Nếu không có task ID, kiểm tra lịch sử bên provider trước khi tạo job mới để tránh tính phí hai lần. Video trả về được lưu trong MinIO, còn URL tạm của provider không dùng để preview.

Nếu ModelArk trả `content[1] ... may contain real person`, request bị từ chối **trước khi có task ID**. `content[0]` là prompt chữ; `content[1]` là ảnh tham chiếu #1, `content[4]` là ảnh #4, v.v. Tab **Jobs → chi tiết job** hiển thị tên ảnh theo đúng thứ tự đã gửi và đánh dấu ảnh bị từ chối. Trong **Script Studio → Prompt video**, có thể bỏ các ảnh đó khỏi lựa chọn cho job mới nếu shot vẫn đủ ảnh phù hợp; ảnh gốc và liên kết trong dự án không bị xóa. Không tự động gửi lại cùng ảnh. Với ảnh chân dung cần dùng một trong các [quy trình chính thức của ModelArk](https://docs.byteplus.com/en/docs/ModelArk/seedance-portrait-asset-guide). Adapter hiện gửi ảnh dưới dạng Base64 `reference_image`; chưa hỗ trợ URI tài sản chân dung đã xác thực (`asset://`) của ModelArk. Ảnh tạo từ dịch vụ khác không mặc nhiên được ModelArk coi là tài sản tin cậy.

Giá Viggle được ước tính theo độ phân giải, thời lượng và lựa chọn enhance. Kling và Seedance không có giá cố định trong code vì phụ thuộc model và tài khoản; kiểm tra bảng giá và hạn mức hiện hành trước khi bật. Job vẫn ghi nhận chi phí thực nếu Kling trả về khoản thanh toán USD; các provider khác có thể chưa trả chi phí thực trong phản hồi task. API kiểm tra thông số trước khi xếp hàng và lưu cùng job để worker dùng đúng giá trị đã chọn. Job cũ đã xếp hàng trước khi có form tùy chọn vẫn chạy bằng cấu hình trước đây.

Tài liệu API chính thức: [Viggle H3](https://docs.viggle.ai/v1/api-reference/videos/create-from-first-frame), [Kling Image to Video](https://kling.ai/document-api/apiReference/model/imageToVideo), [BytePlus Seedance](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api).
