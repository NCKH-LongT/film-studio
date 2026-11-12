# Prompt tạo gói ZIP nhập tài sản vào Film Studio

Tôi cần một gói ZIP hợp lệ để tải lên **Film Studio → Review Inbox → Tải tệp / ZIP**. Hãy dùng các tệp tôi cung cấp, không tự tạo ảnh hoặc thông tin không có trong nguồn.

1. Tạo `manifests/export-manifest.json` theo schema sau:

```json
{
  "schemaVersion": "1.0",
  "projectKey": "ten-du-an",
  "exportId": "ten-du-an-lan-xuat-001",
  "source": "chatgpt-work",
  "items": [
    { "logicalId": "CHAR_DEMO_001", "type": "character_image", "path": "assets/character.md" },
    { "logicalId": "CHAR_DEMO_001", "type": "character_image", "path": "assets/master.png" }
  ]
}
```

2. Mỗi tài sản có `logicalId` ổn định, chỉ gồm chữ cái ASCII, số, `_` hoặc `-` (2–80 ký tự). Ghi một tài liệu `.md`/`.json`/`.yaml` và tối đa một ảnh PNG/JPEG/WebP cho mỗi `logicalId`. `type` trong manifest có thể là `character_image`, `prop_image`, `location_image` hoặc `costume_image`.
3. Tài liệu Markdown phải có frontmatter:

```md
---
schema_version: "1.0"
id: CHAR_DEMO_001
type: character
name: Tên nhân vật
---
Mô tả ngắn, thuộc tính, nguồn và ghi chú sử dụng.
```

4. Mỗi `path` trong manifest phải trỏ đến tệp thật trong ZIP. Không dùng đường dẫn tuyệt đối, `..`, `\\`, thư mục ẩn hoặc trùng `logicalId` giữa các tài sản khác nhau. Giữ `exportId` cố định khi gửi lại cùng gói để tránh nhập trùng.
5. Đặt manifest đúng tại `manifests/export-manifest.json`; ZIP tối đa 50 MB. Kiểm tra ảnh thật, MIME, tên tệp và nội dung manifest trước khi trả gói ZIP. Nếu môi trường không tạo được ZIP hoặc không đọc được ảnh, nói rõ phần thiếu và chỉ trả cấu trúc/tài liệu có thể kiểm tra, không báo đã tải ảnh.

**Quan trọng:** Gói ZIP này tạo tài sản chờ duyệt. Để tự gắn ảnh vào mã C/P/B/F, tập và cảnh của một dự án đã có bộ prompt ảnh, hãy dùng mục **Nhập thư mục ảnh đã giải nén** trong Review Inbox; giữ nguyên tên thư mục và tên tệp theo catalog. Không gom bộ 145 ảnh vào một ZIP vì vượt giới hạn 50 MB.
