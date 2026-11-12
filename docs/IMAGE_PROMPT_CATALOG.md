# Bộ prompt ảnh theo mã và cảnh

Tính năng này nhận tệp văn bản theo cấu trúc của bộ prompt **Martin và Sáu Di Vật**: `Phong cách chung`, `Chữ và dấu cần ghép hậu kỳ`, danh mục `Cxx/Pxx/Bxx/Fxx`, rồi `Tra cứu theo từng cảnh`. Tệp gốc do người dùng cung cấp được nạp trong giao diện; repo chỉ có [mẫu ngắn không nhạy cảm](../examples/image-prompt-sample.txt). Parser hiện nhận 59 mục và 23 cảnh của bộ gốc: C01–C10, P01–P34, B01–B12, F01–F03.

## Cách dùng

1. Mở phim → **AI Studio → Bộ prompt ảnh theo mã và cảnh**. Chọn tệp `.txt`/`.md` hoặc dán nội dung rồi bấm **Lưu bộ prompt**. Mỗi lần lưu có revision; nếu người khác vừa sửa, tải lại trước khi lưu để tránh ghi đè.
2. Chọn **Ảnh tham chiếu**, mã ảnh và hậu tố biến thể rồi bấm **Ghép prompt**. Prompt gồm phong cách chung, mô tả riêng, tỉ lệ khung hình, quy tắc continuity và tên file. C/P/B/F lần lượt dùng tỉ lệ mặc định 2:3 / 16:9 / 9:16 / 16:9. Sao chép prompt sang ChatGPT/Work để tạo ảnh thật.
3. Chọn **Ảnh cảnh** để lấy prompt 9:16 cùng danh sách `REF` chính xác. Mục ảnh có mã phụ thuộc trong nội dung, chẳng hạn F02 dùng C09/C08, cũng yêu cầu đúng ảnh tham chiếu đó. Giao diện cho biết ảnh nào đã có bản được duyệt, ảnh nào còn thiếu. Cần cung cấp đúng file tham chiếu cho ChatGPT/Work; nếu thiếu, tạo hoặc tải ảnh đó trước. Không tự thay bằng biến thể khác.
4. Khi nhận được ảnh, bấm **Tạo item chờ ảnh**, mở **Review Inbox**, tải file ảnh thật **đúng tên và đúng định dạng** mà prompt chỉ ra vào item `PENDING_BINARY`, xem trước rồi duyệt. Hoặc nhập cả folder Drive theo cấu trúc dưới đây; xem trước rồi bấm **Duyệt tất cả ảnh đã tải** trong batch Drive. Ảnh sau duyệt thành `AssetVersion` bất biến trong Asset Library.

### Kịch bản đã gửi bằng MCP

Khi duyệt bản nháp `film_submit_byteplus_script`, các tập/cảnh và shot nháp được tạo. Nếu bộ prompt ảnh đã lưu, hệ thống tạo `ProductionSource`, thiết kế C/P/B/F và `SceneReference` ngay. Nếu bộ prompt được lưu **sau** khi duyệt kịch bản, thao tác lưu sẽ tạo bản đồ cho kịch bản đã duyệt. Trong **Script Studio**, mở một cảnh để xem thumbnail và tình trạng từng ảnh. Nút **Tạo / kiểm tra bản đồ ảnh** hoặc **Gắn lại ảnh đã duyệt** có thể chạy lại bước đối chiếu an toàn.

Kịch bản BytePlus có thể khai báo shot thật sau phần hành động/thoại của cảnh bằng bốn dòng `Shot n-m-xx | mm:ss-mm:ss`, `Image: ...`, `Motion: ...`, `Refs: file.png | file-khac.png`. Bản nháp AI Studio hiện số shot và danh sách ảnh của từng shot. Sau khi duyệt, Script Studio giữ các prompt và file tham chiếu trong nội dung shot; gói Viggle/Kling/Seedance chỉ lấy các ảnh đã duyệt đúng tên của shot đó. Kịch bản cũ không có các dòng này vẫn tạo shot phác từ nhịp `△` sau khi duyệt, nhưng không có mapping ảnh theo shot. Xem [prompt chuẩn hóa bộ Martin](PROMPT_CHUAN_HOA_MARTIN_SHOTS.md).

Để nhập bộ ảnh Martin đang ở Drive: vào đúng dự án → **Review Inbox → Nhập bộ ảnh từ Google Drive**, chọn tệp prompt ảnh và dán link folder gốc, rồi bấm **Tải bộ ảnh**. Nếu catalog đã lưu trong AI Studio, chỉ cần dán link. Đợi batch `READY`, xem trước và **Duyệt tất cả ảnh đã tải**, rồi vào **Script Studio** kiểm tra bản đồ. Cũng có thể gửi link bằng `film_queue_drive_import` trong MCP; ảnh được tải trước, nhưng cần duyệt catalog trên web trước khi duyệt ảnh chưa phân loại. MCP không mang bytes ảnh đang hiển thị trong ChatGPT. Các ảnh có tên biến thể khác tên suy ra hiện thành ảnh thiếu; ở từng ảnh đó chọn phiên bản đã duyệt đúng mã rồi bấm **Gắn ảnh này**. Chọn một lần sẽ cập nhật các cảnh dùng cùng mã và tên dự kiến. Hệ thống không tự đoán biến thể khác.

Nếu làm trong ChatGPT Work, đưa tệp prompt ảnh vào hội thoại và yêu cầu `film_submit_image_prompt_catalog`. Mở AI Studio Web để duyệt bộ prompt; có thể gọi `film_queue_drive_import` trước hoặc sau bước này. Với dự án đã có kịch bản BytePlus được duyệt, bước duyệt catalog cũng tạo bản đồ ảnh/cảnh. Batch cũ báo `FAILED` có thể chạy lại cùng link sau khi deploy phiên bản mới, không cần tạo dự án mới.

Web hiện ghép prompt và quản lý review; form Mock ở AI Studio chỉ tạo ảnh thử quy trình. Web và MCP chưa gọi dịch vụ tạo ảnh thật, cũng chưa tự lấy bytes ảnh từ ChatGPT. Nếu ChatGPT/Work không có quyền ghi Drive, yêu cầu trả tệp ảnh thật và tải qua Review Inbox. Chỉ coi ảnh đã lưu khi thấy file/ID Drive hoặc item đã có bytes và được duyệt.

## Tên file và Drive

Với bộ prompt đã lưu, Drive chấp nhận hai cách tổ chức:

```text
Film/
├── Mira Vale/
│   ├── Mira Vale.png
│   ├── Mira Vale__B.png
│   └── Mira Vale__B__v02.png
├── Đèn lồng đồng/
│   └── Đèn lồng đồng.png
└── Sân ga/
    └── Sân ga.png
```

Hoặc giữ ba thư mục nhóm `Nhân vật/Props/Bối cảnh`, mỗi thư mục con mang tên mục trong bộ prompt. Thư mục trực tiếp dưới gốc cũng nhận tên rút gọn trước dấu phẩy, ví dụ `Evelyn Hart` cho mục `Evelyn Hart, bà ngoại Martin`. Khi tên thư mục khớp danh mục, mã mục được lưu trong metadata và dùng làm stable asset ID. Tên `<tên thư mục>[__biến thể][__v02].png` được phân tích thành biến thể/phiên bản; tên khác vẫn được nhập để người dùng đối chiếu thủ công. Hậu tố `__B` là biến thể B, `__v02` là phiên bản mới. Tên file trùng trong cùng bộ bị từ chối. Folder trực tiếp dưới gốc không khớp catalog vẫn tải được nhưng phải chỉnh tên folder hoặc cập nhật catalog cho khớp trước khi duyệt.

Prompt xuất ra dùng tên `.png` chuẩn cho `REF`. Nếu nhập JPEG/WebP, hiện phải tạo bản PNG đúng tên tham chiếu để thẻ cảnh tìm thấy; hệ thống không tự chuyển định dạng. Mỗi ảnh được duyệt có thể gắn vào scene/shot; chỉ liên kết đã gắn mới hiện là **tập đang dùng thật**.

## API và MCP

- `GET /v1/projects/:id/image-prompts`: lấy catalog đã lưu.
- `PUT /v1/projects/:id/image-prompts`: lưu `{text, expectedRevision}` với quyền EDITOR. Dữ liệu nằm trong `Project.bible.imagePromptCatalog`; không cần migration.
- `POST /v1/projects/:id/image-prompts/compose`: nhận `{code, variant}` hoặc `{scene}`, trả prompt, filename, `referenceAssets` và `missingReferences`.
- `POST /v1/projects/:id/image-prompts/drafts`: nhận `{code, variant}`, tạo item Web `PENDING_BINARY`; duyệt qua API import hiện có.
- `POST /v1/imports/batches/:id/review-ready`: duyệt tối đa 25 ảnh Drive có binary mỗi lần; UI gọi tiếp cho đến hết.
- `GET /v1/projects/:id/production-map`, `POST /v1/projects/:id/production-map/resolve`: xem và gắn lại ảnh đã duyệt, đồng thời tạo bản đồ cho kịch bản MCP cũ nếu cần.
- `POST /v1/projects/:id/production-map/references/:referenceId/bind`: nhận `{assetVersionId}` của ảnh đã duyệt cùng mã thiết kế và cập nhật mọi cảnh dùng cùng tên tham chiếu.
- MCP `film_get_image_prompt_catalog` đọc danh mục ngắn; `film_compose_image_prompt` ghép prompt và trả trạng thái tham chiếu. MCP không duyệt và không ghi media.
- MCP `film_queue_drive_import` gửi link Drive công khai đến cùng endpoint nhập ảnh của web; API tải bytes vào MinIO dưới dạng item chờ duyệt. Cần `GOOGLE_DRIVE_API_KEY` trên server.

Parser và composer ở [`packages/schemas/src/image-prompts.ts`](../packages/schemas/src/image-prompts.ts); API ở [`image-prompt-catalog.service.ts`](../apps/api/src/image-prompt-catalog.service.ts); UI ở [`ImagePromptCatalogPanel.tsx`](../apps/web/src/components/ImagePromptCatalogPanel.tsx). Công cụ ghép prompt không ước tính chi phí và không bảo đảm một host ChatGPT/Work có quyền tạo hoặc xuất file; quyền này phải kiểm tra ở tài khoản thực tế.

## Kiểm thử

```bash
pnpm check
pnpm test:image-prompts
pnpm test:mcp-drive-map
```

Test đơn vị kiểm tra cú pháp, biến thể, `REF`, và folder Drive; test tích hợp dùng API, PostgreSQL và MinIO thật để kiểm tra revision, item thiếu binary, upload, duyệt, tìm đúng file tham chiếu và chặn item trùng.
