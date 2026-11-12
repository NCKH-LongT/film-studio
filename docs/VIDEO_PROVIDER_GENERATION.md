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

Chỉ cần điền key của provider muốn dùng. `BYTEPLUS_MODEL` là model mặc định trên web; có thể để trống và chọn model cho từng job, khi đó mặc định là Seedance 2.5. Web hỗ trợ các ID video `dreamina-seedance-2-5-260628`, `dreamina-seedance-2-0-260128`, `dreamina-seedance-2-0-fast-260128`, `dreamina-seedance-2-0-mini-260615`, `seedance-1-0-pro-fast-251015` và `seedance-1-0-pro-250528`. Hai model 1.0 chỉ dùng **một ảnh đầu** trong Film Studio, không nhận nhiều ảnh tham chiếu như 2.0/2.5. Model được chọn phải được **Activate** trong cùng project ModelArk của API key; giao diện không tự kiểm tra trạng thái Activate. Model chữ và model tạo ảnh không xuất hiện trong danh sách tạo video. [Seedance 1.5 pro đã ngừng hoạt động](https://docs.byteplus.com/en/docs/modelark/model-deprecation-notice), nên không dùng làm phương án dự phòng. `SEEDANCE_API_KEY` và `SEEDANCE_MODEL` cũ vẫn được hỗ trợ nếu `BYTEPLUS_*` để trống. Deploy lại API, `media-worker` và `ai-worker` để nhận key và model mới. Mặc định `ENABLE_PAID_PROVIDERS=false`, nên gói prompt vẫn xem và sao chép được nhưng không có nút gửi job tính phí.

Các key hiện là **cấu hình chung của server**, không phải key riêng do từng người dùng nhập trên web. Chỉ thành viên có quyền Editor trong project mới gửi hoặc tiếp tục job. Mỗi lần gửi mới cần xác nhận phí ở giao diện. Để cấp quyền theo từng người dùng cần thêm kho credential mã hóa và hạn mức riêng.

## Cách gửi ảnh

- **Viggle H3:** chọn gửi tối đa bốn ảnh tham chiếu hoặc một first frame và last frame (nếu có); hai chế độ không được trộn. Chọn `quality` low/high, 5–15 giây, độ phân giải 480p/768p/1080p/2k/4k, tỷ lệ khung hình, seed tùy chọn, enhance và watermark. Viggle luôn tạo âm thanh gốc; enhance làm tăng 1 credit.
- **Kling 3.0:** gửi first frame (hoặc ảnh đã duyệt đầu tiên) dưới dạng Base64, cùng last frame nếu có. Chọn 3–15 giây, 720p/1080p/4k, âm thanh native/off và cho phép chia nhiều góc máy. Tỷ lệ khung hình lấy từ ảnh đầu. Ảnh nhân vật/props/bối cảnh khác được dùng để soạn prompt nhưng API image-to-video này chỉ nhận first/last frame; cần workflow Omni riêng nếu muốn gửi nhiều ảnh tham chiếu độc lập.
- **BytePlus · Seedance 2.0/2.5:** gửi ảnh đã ghim làm `reference_image` qua ModelArk, cùng prompt của shot. Chọn độ phân giải theo model (480p/720p; thêm 1080p cho 2.5 và 2.0 chuẩn, 4k cho 2.0 chuẩn), tỷ lệ khung hình, âm thanh và watermark; Seedance 2.5 còn cho chọn seed. Seedance 2.0 nhận tối đa 9 ảnh và 4–15 giây; Seedance 2.5 nhận tối đa 30 ảnh và 4–30 giây. Với 2.5, request đặt `omni_reference_task_type=reference` để xác định đúng luồng. Reference mode không trộn với strict first/last frame mode trong cùng request; `camera_fixed` không hỗ trợ reference image nên không có trong form.
- **BytePlus · Seedance 1.0 Pro/Fast:** gửi **một ảnh đầu** (`first_frame`) và prompt; Film Studio cho chọn 4–12 giây, 480p/720p/1080p. API ModelArk cho phép 2–12 giây, nhưng giao diện giữ mức tối thiểu 4 giây để phù hợp shot hiện tại. Hai model này không nhận `reference_image` hoặc `generate_audio` trong request của Film Studio. Ảnh đầu phải thể hiện sẵn nhân vật, props và bối cảnh cần có.

API tạo task bất đồng bộ; worker lưu task ID, theo dõi trạng thái, tải MP4 về MinIO, kiểm tra bằng `ffprobe`, rồi tạo take chờ duyệt. Nếu job thất bại **sau khi đã lưu task ID**, nút **Theo dõi lại task cũ** chỉ truy vấn task đó, không gửi yêu cầu tạo mới. Nếu không có task ID, kiểm tra lịch sử bên provider trước khi tạo job mới để tránh tính phí hai lần. Video trả về được lưu trong MinIO, còn URL tạm của provider không dùng để preview.

Nếu ModelArk trả `content[1] ... may contain real person`, request bị từ chối **trước khi có task ID**. `content[0]` là prompt chữ; `content[1]` là ảnh tham chiếu #1, `content[4]` là ảnh #4, v.v. Tab **Jobs → chi tiết job** hiển thị tên ảnh theo đúng thứ tự đã gửi và đánh dấu ảnh bị từ chối. Cảnh báo dựa trên phân loại hình ảnh; một nhân vật do AI tạo nhưng có khuôn mặt chân thực vẫn có thể bị đánh dấu. Cảnh báo không chứng minh ảnh là người thật.

**Giữ asset nhân vật trong dự án** và chọn luồng dựng phù hợp với ảnh hiện có:

1. Trong **Script Studio → Prompt video**, bấm **Thử Viggle với ảnh tham chiếu**, tạo gói prompt mới và chọn tối đa bốn ảnh gồm nhân vật và các ảnh cần thiết khác. Viggle có chính sách kiểm duyệt riêng; cần kiểm tra kết quả trước khi gửi thêm job tính phí.
2. Hoặc bấm **Thử Kling với ảnh đầu**, dùng ảnh first frame đã có cả nhân vật, đạo cụ và bối cảnh. Adapter Kling image-to-video hiện không gửi từng ảnh nhân vật/prop/background độc lập. Nếu chưa có ảnh tổng hợp cho shot, cần tạo và duyệt ảnh đó trước khi gửi Kling.
3. Nếu bắt buộc dùng Seedance 2.0/2.5, làm theo [quy trình ảnh chân dung tin cậy của ModelArk](https://docs.byteplus.com/en/docs/ModelArk/seedance-portrait-asset-guide). Với ảnh AI có mặt người, tài liệu nêu các kết quả text-to-image Seedream 5.0 trong cùng tài khoản ModelArk, còn hạn 30 ngày và giữ nguyên đầu ra gốc là một đường được hỗ trợ. Ảnh tạo ở dịch vụ khác hoặc đã chỉnh sửa/tải lại không mặc nhiên được tin cậy. Film Studio hiện gửi ảnh đã lưu bằng Base64 `reference_image`, chưa hỗ trợ chuyển nguyên URI/URL đầu ra tin cậy của ModelArk hay `asset://`, nên đường này cần thêm tích hợp trước khi dùng chắc chắn trong Film Studio.

Không tự động gửi lại cùng ảnh bị từ chối; đổi sang Seedance 2.0/2.5 khác cũng có thể gặp cùng kiểm duyệt. Nếu nghi là nhận diện nhầm, gửi BytePlus request ID và bằng chứng nguồn gốc ảnh qua kênh hỗ trợ của họ. Chỉ bỏ một ảnh khỏi lần gửi tiếp theo khi shot thực sự không cần ảnh đó; việc này không xóa asset hoặc liên kết trong dự án.

## Tạo lại ảnh nhân vật với Seedream Flash

Trong **Asset Library → mở ảnh nhân vật → Tạo lại ảnh nhân vật bằng Seedream**, form AI Studio điền sẵn Asset ID, tên và prompt để sửa. Model là `dola-seedream-5-0-flash-260915`; theo [bảng giá BytePlus](https://docs.byteplus.com/en/docs/modelark/model-pricing), giá tham khảo khoảng **$0.018/ảnh** tại thời điểm viết. Kích hoạt model này trong cùng tài khoản ModelArk với `BYTEPLUS_API_KEY`, bật `ENABLE_PAID_PROVIDERS=true`, kiểm tra prompt và xác nhận phí trước khi gửi. AI worker tạo **một PNG** kích thước 1.5K, lưu bản xem trước vào MinIO và bản sao Firebase nếu đã cấu hình. Vào **AI Studio → Chờ duyệt** để xem ảnh, bấm **Đưa vào Review Inbox**, rồi duyệt ảnh ở Review Inbox. Khi duyệt ảnh tạo lại từ Asset Library, Film Studio tạo phiên bản bất biến mới, chuyển mọi liên kết scene/shot và frame đầu/cuối đang trỏ đến phiên bản được chọn sang bản mới, rồi đánh dấu các shot liên quan và phụ thuộc là `STALE`. Take đang chờ duyệt của các shot đó bị từ chối và dọn khỏi kho tạm; con trỏ video hiện hành bị xóa. Ảnh cũ và video đã duyệt vẫn giữ để đối chiếu. Gói prompt video mới dùng ảnh hiện hành; kiểm tra ảnh đã chọn trước khi tạo video mới. Tạo ảnh bằng cách nhập Asset ID thủ công nhưng không chọn ảnh gốc không tự thay các liên kết cũ.

Video mới chỉ được lưu ở `pending-takes/` để xem trước trong **24 giờ**. Duyệt take sẽ chuyển MP4 sang `takes/` để dùng cho timeline và trích frame cuối; từ chối sẽ xóa MP4 tạm. Worker tự đánh dấu take chờ duyệt quá 24 giờ là `REJECTED` và xóa tệp tạm. Metadata job và take vẫn có trong database để tra lịch sử. Các clip đã duyệt trước đây không bị thay đổi khi tạo lại ảnh.

Mặc định form chỉ gửi **prompt chữ**. Nếu chọn “Dùng ảnh cũ làm tham chiếu”, Seedream dùng image-to-image để cố giữ ngoại hình, nhưng đầu ra đó **không nằm trong nhóm text-to-image được ModelArk công bố là tin cậy** cho Seedance 2.0/2.5. Với ảnh chỉ tạo từ prompt, hệ thống giữ URL đầu ra gốc của ModelArk và, nếu được duyệt trong khoảng 23 giờ, gửi URL gốc đó vào job Seedance thay cho bản Base64; sau đó dùng ảnh đã lưu trong MinIO làm dự phòng. [ModelArk chỉ tin cậy đầu ra gốc cùng tài khoản trong 30 ngày](https://docs.byteplus.com/en/docs/ModelArk/seedance-portrait-asset-guide), còn URL ảnh trực tiếp [hết hạn sau 24 giờ](https://docs.byteplus.com/en/docs/modelark/image-generation-api). Đường này tăng khả năng được nhận diện đúng nguồn ảnh, **không bảo đảm vượt kiểm duyệt**; muốn dùng sau 24 giờ cần tích hợp lưu nguyên bản vào BytePlus TOS. Không gửi job tính phí tự động trong kiểm thử CI.

Giá Viggle được ước tính theo độ phân giải, thời lượng và lựa chọn enhance. Kling và Seedance không có giá cố định trong code vì phụ thuộc model và tài khoản; kiểm tra bảng giá và hạn mức hiện hành trước khi bật. Job vẫn ghi nhận chi phí thực nếu Kling trả về khoản thanh toán USD; các provider khác có thể chưa trả chi phí thực trong phản hồi task. API kiểm tra thông số trước khi xếp hàng và lưu cùng job để worker dùng đúng giá trị đã chọn. Job cũ đã xếp hàng trước khi có form tùy chọn vẫn chạy bằng cấu hình trước đây.

Tài liệu API chính thức: [Viggle H3](https://docs.viggle.ai/v1/api-reference/videos/create-from-first-frame), [Kling Image to Video](https://kling.ai/document-api/apiReference/model/imageToVideo), [BytePlus Seedance](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api).
