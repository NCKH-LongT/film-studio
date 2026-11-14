# Dọn ảnh cũ và đổi ảnh cho shot

## Ảnh nào được giữ lại?

Một asset có thể chứa nhiều ảnh. Nút **Dọn ảnh nhân vật cũ** chỉ xử lý asset loại `CHARACTER`; toàn bộ phiên bản của props và bối cảnh được giữ nguyên. Với nhân vật, hệ thống xem `fileName` (hoặc `imageName`) là tên của một ảnh trong bộ và giữ phiên bản đã duyệt mới nhất **cho từng tên ảnh**. Các góc ảnh có tên khác nhau vẫn được giữ.

Chủ workspace mở **Asset Library → Dọn ảnh nhân vật cũ**, xem số lượng, rồi nhập đúng tên dự án để xác nhận. Đây là thao tác xóa vĩnh viễn: hệ thống chuyển liên kết cảnh, shot và frame sang phiên bản mới cùng tên; đánh dấu shot phụ thuộc `STALE`; xóa bản ghi version cũ, tệp MinIO và bản sao Firebase nếu có. Các import item đã duyệt vẫn giữ thông tin kiểm duyệt nhưng không còn binary của bản cũ. Job tạo nội dung đang chạy sẽ chặn thao tác. Nếu xóa tệp gặp lỗi, hệ thống lưu bản ghi lỗi của nhân vật; bấm **Dọn ảnh nhân vật cũ** lần nữa để thử lại.

Snapshot kịch bản và lịch sử job đã lưu vẫn giữ ID ảnh cũ để đối chiếu lịch sử; media của ảnh bị xóa không thể mở lại. Sau khi dọn các ảnh có liên kết kịch bản, duyệt lại tập trước khi tạo video mới.

## Đổi ảnh cho shot và prompt video

- **Script Studio → Shots → Đổi ảnh asset cho shot:** chọn liên kết đang ghim và một ảnh hiện hành bất kỳ trong dự án. Có thể đổi sang asset khác. Hệ thống cập nhật tên ảnh/mã asset của shot, frame dùng cùng ảnh, đánh dấu shot và các shot phụ thuộc `STALE`, rồi yêu cầu duyệt lại tập.
- **Script Studio → Prompt video:** tạo gói prompt, dùng ô **Chọn ảnh hiện còn từ Asset Library** để thay hoặc bổ sung ảnh gửi tới Viggle/Kling/Seedance. Thumbnail chỉ hiển thị ảnh mặc định hoặc đã chọn để tránh tải cả thư viện. Ảnh được chọn sẽ được ghi vào job và gửi theo thứ tự đang hiển thị. Luồng gửi video vẫn cần xác nhận phí.

## API và kiểm thử

- `GET /v1/projects/:id/assets/old-versions`: xem trước số ảnh **nhân vật** hiện hành, ảnh cũ và tệp chờ dọn lại; cần quyền OWNER.
- `POST /v1/projects/:id/assets/prune` với `{ "confirmation": "<tên dự án>" }`: chỉ xóa bản cũ cùng tên của **nhân vật**; cần OWNER. Props và bối cảnh không bị xóa.
- `PUT /v1/shots/:id/assets/:linkId` với `{ "assetVersionId": "<version hiện hành>" }`: đổi ảnh ghim; cần EDITOR.
- Chạy `node tests/asset-version-prune.mjs` với PostgreSQL và MinIO local, sau đó `pnpm check`.
