# Checklist triển khai `update.md` (15/11/2026)

| Mục | Thay đổi | Ảnh hưởng | Kiểm tra |
| --- | --- | --- | --- |
| 1–4 | Timeline chọn nhiều video/audio/subtitle, xóa bằng nút hoặc Delete; xóa render và tệp; thêm nhiều take đã duyệt; giảm tải lại giao diện | UI timeline, API render, MinIO | Typecheck/build; unit test kiểm tra quyền và đường dẫn render |
| 5–6 | Whisper nhận gợi ý lời thoại kịch bản và đối chiếu từ theo thời gian; phụ đề nhỏ hơn, nhiều từ hơn | Whisper, media worker, render worker | 4 kiểm thử phụ đề; typecheck/build |
| 7–9 | Ví token, giá admin, usage Seedream/Seedance, PayOS, miễn phí admin | Prisma, API, AI/media worker, profile | Migration local; test trừ/hoàn, chữ ký và webhook lặp |
| 10 | Admin đọc dự án và video của user, quyền sửa vẫn theo workspace | API phân quyền, dashboard | Unit test admin chỉ đọc |
| 11 | Hồ sơ, giao dịch, số dư, lịch sử tác vụ, admin tổng hợp | API, web | Typecheck/build |
| 12 | Chi tiết job video có phim, tập, cảnh, shot và token | Job Monitor API/UI | Typecheck/build |
| 13 | Discord cho job, user mới, thanh toán; Turnstile cho Web và OAuth MCP | API, Web, MCP, Prisma | Unit test CAPTCHA; typecheck/build |

## Giới hạn kiểm thử

- Chưa thực hiện giao dịch PayOS hoặc gọi provider có phí; test PayOS dùng `fetch` giả lập. PayOS không có sandbox riêng theo [tài liệu PayOS](https://payos.vn/docs/moi-truong-test/).
- Chưa gửi webhook Discord thật; cần URL hợp lệ trong credential `.env` trên server.
- Chưa kiểm tra hình ảnh timeline trên trình duyệt production; đã kiểm tra TypeScript và build Next.js.
- Migration chỉ áp dụng trên PostgreSQL local. Production sẽ áp dụng qua pipeline deploy khi triển khai source mới.
