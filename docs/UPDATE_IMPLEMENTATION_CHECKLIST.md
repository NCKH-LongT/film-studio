# Checklist triển khai update.md

| Nhóm | Việc cần làm | Ảnh hưởng và rủi ro | Nghiệm thu |
| --- | --- | --- | --- |
| 1. Dữ liệu | Migration quota, khóa provider, thống kê snapshot | Cần migrate trước API; khóa phải mã hóa, không trả plaintext | Migration và quyền admin/user |
| 2. MCP/shot | Đọc tập/shot kèm asset; ghi shot theo revision, thay thế/xóa bản nháp | Không được làm thay đổi script đã duyệt hoặc xóa take/job | MCP và API kiểm tra quyền, xung đột, asset ghim |
| 3. Timeline | Kéo thả clip, cắt, nhạc/phụ đề trên track, âm lượng/keyframe | Render cần phản ánh chính xác track; không mất video cũ | Lưu/tải lại, render và ffprobe |
| 4. Video version | Xem prompt/asset, tạo lại take; chọn/xóa hàng loạt take không dùng | Không xóa take đang được timeline tham chiếu | Take cũ còn nguyên đến khi xóa chủ động |
| 5. Quản trị | Danh sách user/project, dung lượng, file mồ côi, quota | Quét kho dữ liệu có thể chậm; thống kê phải đọc snapshot | Admin xem được, user thường bị chặn |
| 6. Giao diện | Album modal, icon template, job panel thu gọn/co giãn, quay lại dự án | Responsive và accessibility | Kiểm tra build và luồng web |
| 7. Bàn giao | Typecheck, unit/integration, build, tài liệu, push main | main kích hoạt CI/CD production | Commit không chứa secret, push thành công |

Thứ tự phụ thuộc: migration → API/MCP → timeline/render → UI → kiểm thử → push.

Đã hoàn tất nhóm 1–6 và kiểm thử API, render local. Đã thêm đối soát Firebase cùng MinIO, kiểm tra quota tại worker và luồng quản lý phiên bản timeline. Nhóm 7 hoàn tất sau khi build, kiểm thử lần cuối và push `main`; xem [UPDATE_FEATURES.md](UPDATE_FEATURES.md) để sử dụng và giới hạn vận hành.
