# Xuất, sửa và nhập lại kịch bản

Trong **Script Studio → Xuất / nhập kịch bản**:

1. Bấm **Tải Markdown** để đọc toàn bộ tập, cảnh, shot và các asset đã ghim. Tệp này chỉ để kiểm tra.
2. Bấm **Tải JSON chỉnh sửa**. Sửa `title`, `content`, `order` hoặc thêm tập/cảnh/shot mới trong `episodes`. Giữ nguyên `projectId`, `baseRevision`, số tập và `stableId` của các mục muốn cập nhật.
3. Chọn tệp JSON đã sửa và chế độ nhập. **Chỉ bổ sung mục mới** giữ nguyên nội dung đang có. **Ghi đè nội dung cùng mã** cập nhật tiêu đề, thứ tự và nội dung của tập/cảnh/shot trùng mã, đồng thời thêm mục mới.
4. Xem số mục sẽ thêm/sửa, rồi bấm **Nhập kịch bản** và xác nhận. Các mục vắng mặt trong tệp không bị xóa. Liên kết asset đã ghim, video đã duyệt và các snapshot kịch bản đã duyệt vẫn được giữ. Shot bị ảnh hưởng được đánh dấu `STALE` và cần kiểm tra video trước khi dùng tiếp; hãy duyệt phiên bản tập mới sau khi kiểm tra.

JSON có `schemaVersion: "1.0"`, `projectId`, `projectName`, `exportedAt`, `baseRevision` và danh sách `episodes`. Mỗi tập có `number`, `title`, `scenes`; mỗi cảnh có `stableId`, `order`, `title`, `content`, `shots`; mỗi shot có `stableId`, `order`, `content`. `content` là object JSON, có thể chứa `action`, `dialogue`, `description`, `durationSec`, `referenceFileNames` và những trường hiện có. Tệp tối đa 1,9 MB. Mã cảnh/shot và thứ tự trong cùng tập/cảnh phải duy nhất.

Nếu kịch bản trên web thay đổi sau khi xuất JSON, bước nhập trả xung đột. Xuất JSON mới rồi chuyển phần sửa sang đó. Preview và import đều kiểm tra quyền EDITOR trong workspace và project ID; export cho phép VIEWER. Import ghi trong một transaction, không tự duyệt tập hoặc gọi provider có phí.

API: `GET /v1/projects/:id/script-transfer`, `POST /v1/projects/:id/script-transfer/preview`, `POST /v1/projects/:id/script-transfer` với body `{ "document": <JSON đã xuất>, "mode": "merge" | "override" }`.

Kiểm thử local: chạy `pnpm check`, khởi động API cùng PostgreSQL/Redis/MinIO, rồi chạy `API_URL=http://127.0.0.1:43181 node --env-file=.env tests/script-transfer.mjs`. Bài kiểm thử xác nhận export, diff preview, ghi đè cảnh/shot, giữ liên kết asset và snapshot duyệt cũ, xung đột revision, merge chỉ thêm, kiểm tra mã trùng và quyền workspace.
