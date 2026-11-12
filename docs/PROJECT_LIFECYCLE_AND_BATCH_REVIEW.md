# Xóa dự án và duyệt nhiều mục

## Trên web

- **Xóa dự án:** chủ workspace mở phim → **Xóa dự án**, nhập chính xác tên phim rồi xác nhận. Dashboard hiển thị **Hoàn tất xóa** nếu lần dọn trước bị ngắt. Đây là thao tác xóa vĩnh viễn trong Film Studio; tệp gốc trong Google Drive không bị sửa.
- **Duyệt ảnh:** **Review Inbox → Chờ duyệt** xếp ảnh thành **Nhân vật / Bối cảnh / Props / Khác**, rồi gom theo mã asset hoặc bộ ảnh. Có thể duyệt từng ảnh, **Duyệt nhóm**, hoặc **Chọn ảnh sẵn sàng** để duyệt nhiều nhóm. Chọn **Loại asset** để thu hẹp danh sách. Ảnh thiếu file hoặc có lỗi tải không được chọn để duyệt; tải lại file hoặc retry batch Drive trước khi duyệt.
- **Ảnh nháp cũ:** Nếu duyệt báo “Ảnh này đã có phiên bản mới hơn”, mục lỗi vẫn được chọn. Bấm **Duyệt thay bản hiện hành** và xác nhận để dùng chính ảnh nháp đó thay phiên bản đang dùng cùng tên. Hệ thống chuyển các liên kết cảnh/shot của ảnh cũ sang phiên bản vừa duyệt và đánh dấu đầu ra liên quan cần tạo lại. Chỉ dùng khi ảnh nháp thật sự là ảnh muốn giữ; có thể xóa nháp hoặc tạo lại bộ ảnh theo phiên bản mới nhất nếu không muốn thay. API batch hỗ trợ `supersedeNewer: true` với `action: "approve"`; mặc định vẫn từ chối bản nháp cũ để tránh ghi đè ngoài ý muốn.
- **Xử lý ảnh lỗi:** bộ lọc **Ảnh lỗi / thiếu file** cho thấy các mục chưa duyệt bị lỗi tải hoặc không có binary; có thể **Xóa lỗi** trong một nhóm hoặc xóa toàn bộ mục lỗi đang hiện. Web hỏi xác nhận và chia tối đa 100 ID mỗi yêu cầu. Batch `FAILED` chưa tạo ảnh vẫn hiện trong bộ lọc này và có nút **Xóa batch lỗi**. Xóa các mục lỗi trong batch Drive không sửa thư mục gốc; nếu cần tải lại, nên dùng **Google Drive → Retry** trước khi xóa mục lỗi.
- **Xóa ảnh nháp:** EDITOR hoặc OWNER bấm **Xóa nháp** trên item chưa duyệt; tệp MinIO tương ứng cũng bị xóa. Ảnh đã duyệt là `AssetVersion` bất biến nên không xóa riêng bằng nút này.
- **Duyệt kịch bản:** **Script Studio** cho chọn nhiều tập và duyệt cùng lúc. Mỗi lần duyệt lưu phiên bản tập bất biến chứa toàn bộ cảnh và shot hiện tại. Scene và shot không có trạng thái duyệt độc lập; vì vậy chọn tập là cách duyệt hàng loạt cảnh và shot. Duyệt lại snapshot không đổi không tạo version trùng.
- **Xóa cảnh/shot:** trong Script Studio chỉ xóa được cảnh hoặc shot nháp thuộc tập chưa có version được duyệt và chưa có job/take phụ thuộc. Khi đã duyệt tập, cần tạo bản sửa mới theo quy trình version, không xóa dữ liệu lịch sử.

Review Inbox có các mục con **Chờ duyệt**, **Google Drive**, **Tải tệp / ZIP**. AI Studio có **Chờ duyệt**, **Nhập 2 tệp**, **Prompt ảnh**, **Kịch bản BytePlus**, **ChatGPT/Work**, **Mock**. Script Studio chia chi tiết cảnh thành **Kịch bản & asset**, **Shot**, **Prompt video**, **AI & góp ý**. Trên màn hình hẹp, các thanh mục có thể cuộn ngang.

## API và quyền

| Tác vụ | Endpoint `/v1` | Quyền |
| --- | --- | --- |
| Xóa dự án | `DELETE /projects/:id` với `{ "confirmation": "Tên phim" }` | OWNER |
| Duyệt/từ chối item | `POST /projects/:id/imports/review` với `itemIds` và `action` | REVIEWER trở lên |
| Xóa item chưa duyệt | `DELETE /imports/items/:id` | EDITOR trở lên |
| Xóa tối đa 100 item lỗi/thiếu file | `DELETE /projects/:id/imports/problem-items` với `itemIds` | EDITOR trở lên |
| Xóa batch FAILED rỗng | `DELETE /projects/:id/imports/batches/:batchId` | EDITOR trở lên |
| Duyệt phiên bản tập | `POST /projects/:id/episodes/approve` với `episodeIds` | REVIEWER trở lên |
| Xóa cảnh hoặc shot nháp | `DELETE /scenes/:id`, `DELETE /shots/:id` | EDITOR trở lên |

Mỗi batch ảnh nhận tối đa 100 ID, batch tập tối đa 24 ID. API kiểm tra tất cả ID thuộc đúng project trước khi xử lý; kết quả trả `succeeded` và `failed` cho từng ID. Web tự chia danh sách ảnh dài thành các nhóm 100 ID. MCP không có các công cụ xóa hoặc duyệt.

Các lưới ảnh dùng thumbnail WebP 320 px; bấm ảnh để xem bản gốc. Thumbnail ảnh đã duyệt được cache riêng trong trình duyệt 5 phút, ảnh nháp luôn tải mới. Khi đang nhập Drive, web chỉ thăm dò trạng thái batch mỗi 5 giây ở tab đang mở và nạp lại asset một lần khi hoàn tất.

## Vòng đời xóa

`ProjectDeletionService` kiểm tra OWNER, tên xác nhận và job Drive/generation/render đang chạy. Sau đó đánh dấu `Project.deletingAt`, xóa object dưới các prefix `imports/<projectId>/`, `ai-candidates/<projectId>/`, `takes/<projectId>/`, `frames/<projectId>/`, `renders/<projectId>/` trong MinIO, cuối cùng xóa các bản ghi phụ thuộc và Project trong một transaction. Dự án đang dọn không nhận thao tác mới; nếu MinIO lỗi, project vẫn tồn tại để chủ sở hữu chạy lại. Đường dẫn object phải tiếp tục có project ID khi thêm kiểu media mới; đồng thời bổ sung prefix đó vào dịch vụ xóa.

Migration: `prisma/migrations/20261112090000_project_deletion`. Sau khi cập nhật source, chạy `pnpm db:migrate` và `pnpm db:generate` trước khi khởi động API.

Kiểm thử: `pnpm check`; với API mới và PostgreSQL/Redis/MinIO local đang chạy, dùng `API_URL=http://127.0.0.1:43181 node --env-file=.env tests/project-lifecycle.mjs`. Bài tích hợp tạo workspace thử riêng, xác minh quyền chéo workspace, duyệt theo lô, xóa nháp, duyệt tập, xóa database và object ở từng prefix media. Không chạy bài này với dữ liệu production.
