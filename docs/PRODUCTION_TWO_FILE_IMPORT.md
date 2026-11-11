# Nhập kịch bản và bộ prompt ảnh thành bản đồ sản xuất

Tính năng này nhận hai tệp văn bản cùng phim: kịch bản theo mẫu `Episode / Tên tập / Số cảnh / Timecode / Characters` và bộ prompt ảnh theo mã `C` (nhân vật), `P` (đạo cụ), `B` (bối cảnh), `F` (lớp hình). Mẫu Martin do người dùng cung cấp có 20 tập, 23 cảnh, 59 thiết kế ảnh và 195 lượt tham chiếu. Tệp gốc cá nhân không nằm trong Git.

## Cách dùng

1. Tạo một project mới, mở **AI Studio → Nhập kịch bản và bộ prompt ảnh**.
2. Chọn tệp kịch bản và tệp prompt `.txt` hoặc `.md`, bấm **Kiểm tra hai tệp**. Hệ thống báo số tập/cảnh, tổng thời lượng, số thiết kế và số tham chiếu. Nếu mã cảnh, nhân vật, timecode hoặc mã ảnh không khớp, sửa tệp rồi kiểm tra lại.
3. Bấm **Tạo bản đồ sản xuất**. Script Studio có các tập, cảnh và shot nháp khoảng 10 giây. Project nhận tên phim, outline, độ dài, tỷ lệ khung hình, phong cách; Film Bible giữ mô tả nhân vật và quy luật thế giới. Cùng một cặp tệp nhập lại trả `alreadyImported` và không tạo bản sao.
4. Vào **AI Studio → Bộ prompt ảnh theo mã và cảnh** để tạo prompt ảnh, hoặc nhập ảnh thật từ **Review Inbox/Google Drive**. Tên tệp ảnh phải khớp tên chuẩn trong bản đồ, ví dụ `Mira Vale__B.png`. Duyệt ảnh để tạo `AssetVersion`; lúc đó hệ thống tự ghim phiên bản đúng vào cảnh. **Script Studio → Bản đồ ảnh** cho biết ảnh nào còn thiếu và có nút gắn lại những ảnh đã duyệt.
5. Chọn cảnh và shot trong **Script Studio → Bản đồ ảnh và prompt video**; chọn Viggle, Kling hoặc Seedance rồi bấm **Tạo gói prompt**. Sao chép prompt, mở/tải từng ảnh đã duyệt và chuẩn bị job ở provider. Kling cần first frame đã duyệt cho shot; tạo nó trong phần shot trước khi bàn giao.

Gói prompt gồm hành động của shot, ngữ cảnh cảnh, nhân vật, quy luật thế giới, tỷ lệ phim, mã/tên chính xác của ảnh và danh sách `assetVersionId` đã ghim. Gói luôn báo điều kiện còn thiếu; không thay ảnh khác nếu thiếu ảnh cần dùng. Các shot là **bản nháp**; `readyForManualHandoff` chỉ bật khi tập có kịch bản đã duyệt, shot không `STALE` và đủ ảnh cần thiết. Duyệt episode trong Script Studio trước khi dùng luồng video chính của Film Studio.

Nhân vật được ghi `giọng` trong thẻ cảnh vẫn có mặt trong ngữ cảnh thoại nhưng không bị tính là ảnh tham chiếu bắt buộc.

## Dữ liệu và API

`ProductionSource` lưu checksum SHA-256 và nguyên văn hai nguồn. `ReferenceDesign` lưu mã, loại, tên, prompt thiết kế, tỷ lệ ảnh. `SceneReference` giữ quan hệ cảnh → thiết kế → biến thể → tên tệp → vai trò. `Episode`, `Scene`, `Shot` lưu cấu trúc biên tập; `StoryAssetLink` ghim đúng `AssetVersion` sau khi ảnh được duyệt. Không tạo asset giả khi mới nhập tệp văn bản. Một project đã có tập hoặc thiết kế ảnh khác sẽ từ chối lần nhập mới để tránh ghi đè.

| Route `/v1` | Công dụng |
| --- | --- |
| `POST /projects/:id/production-import/preview` | Kiểm tra hai chuỗi `scriptText`, `imagePromptText` và trả thống kê. |
| `POST /projects/:id/production-import` | Tạo dữ liệu trong một transaction; có khóa project và checksum chống trùng. |
| `GET /projects/:id/production-map` | Đọc tập/cảnh/shot và trạng thái ghim từng ảnh. |
| `POST /projects/:id/production-map/resolve` | Gắn ảnh đã duyệt có mã và tên tệp đúng. |
| `GET /shots/:id/production-prompt?provider=seedance|kling|viggle` | Tạo gói prompt, ảnh, điều kiện còn thiếu cho một shot. |

Parser nằm ở `packages/schemas/src/production-import.ts` và `production-map.ts`; API ở `apps/api/src/production-import.*` và `production-video.*`; UI ở `apps/web/src/components/ProductionIntakePanel.tsx` và `ProductionVideoPromptPanel.tsx`. Migration là `20261111190000_production_source_map`. Chạy `pnpm db:generate && pnpm db:migrate`, rồi `pnpm check` và `pnpm test:production-source` khi API cùng PostgreSQL/Redis/kho S3 đang chạy. Bài tích hợp kiểm tra nhập trùng, phân quyền workspace, map cảnh, duyệt ảnh và gói prompt theo provider.

## Giới hạn provider

Gói hiện là **bàn giao thủ công** (`automaticSubmissionAvailable: false`); không có API job trả phí cho Viggle/Kling/Seedance trong thay đổi này. Ảnh trong kho riêng của Film Studio phải được tải lên provider bằng cách hợp lệ; đường dẫn `/api/studio/...` không phải URL công khai để provider tải trực tiếp.

- Viggle: gói dùng luồng reference-to-video/H3; luồng Animate cần video điều khiển riêng. Xem [Viggle Developers](https://viggle.ai/developers).
- Kling: gói image-to-video cần first frame; việc đưa thêm nhiều ảnh tham chiếu phụ thuộc workflow/model được chọn. Xem [Kling Image to Video API](https://kling.ai/document-api/apiReference/model/imageToVideo).
- Seedance: gói reference-to-video chứa các ảnh tham chiếu; giới hạn số ảnh và vai trò ảnh tùy model. Mặc định gói cảnh báo nếu trên 9 ảnh theo cấu hình Seedance 2.0. Xem [BytePlus video generation API](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api).

Khi triển khai adapter thật, cần xác minh lại capability/giá, cấu hình credentials, URL ảnh mà provider truy cập được, retry/idempotency, chi phí và phê duyệt gọi trả phí. Các bài kiểm thử hiện không gọi API trả phí.
