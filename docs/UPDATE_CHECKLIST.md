# Checklist triển khai `update.md`

Thực hiện tuần tự; chỉ chuyển bước sau khi API/UI liên quan đã build và kiểm tra luồng cũ. Không thay đổi dữ liệu production trực tiếp.

| Bước | Trạng thái | Mức ảnh hưởng | Việc làm và kiểm tra hồi quy |
| --- | --- | --- | --- |
| 1 | [x] | Cao: chất lượng và thời lượng MP4 | Tăng từ 640×360 lên 1920×1080, CRF 25→18; giữ audio gốc. MP4 cũ không bị thay đổi. Đã kiểm tra kích thước, thời lượng, audio bằng `ffprobe`. |
| 2 | [x] | Cao: dữ liệu timeline và preview | Route riêng; cắt/tua theo frame, zoom keyframe, nhạc nền. API xác thực, kiểm tra take và object cùng project; timeline cũ không có field mới vẫn đọc được. Đã thử render, byte range và audio. |
| 3 | [x] | Thấp: chỉ tạo văn bản | Prompt dùng brief, Bible, tập trước/sau và asset ghim; không tự sửa kịch bản hay gọi API trả phí. |
| 4 | [x] | Cao: ghi/xóa shot | Schema chung, giới hạn 100 shot, ID/order trùng, asset chưa ghim, quyền workspace, snapshot duyệt và job/take. Xóa cả cảnh trong transaction. Đã thử nhập/xóa/trùng/chặn sau duyệt. |
| 5 | [x] | Trung bình: truy vấn thống kê | Thống kê DB và listing MinIO/Firebase. Đã thử project trống, project khác quyền, dung lượng audio. Nếu Firebase không đọc được, UI báo chưa có số liệu kho đó. |
| 6 | [x] | Trung bình: hồi quy UI/build | Tách route, component và service theo nghiệp vụ. `pnpm check`, API test, render test, route HTTP và proxy media range đều qua. |

Rủi ro cần giữ: phiên bản kịch bản và timeline đã duyệt bất biến; không xóa shot có take/job hoặc nằm trong tập đã duyệt; render không tự phát sinh chi phí provider.

Giới hạn đã kiểm tra: Full HD không làm video đầu vào độ phân giải thấp sắc nét trở lại; dung lượng Firebase chỉ có khi credential đủ quyền đọc bucket; nhạc vừa tải nhưng chưa lưu timeline có thể còn ở MinIO cho đến khi xóa project. Trang timeline cần trình duyệt thực tế để kiểm tra cảm giác thao tác và bố cục trên nhiều màn hình; build/HTTP không thay thế được kiểm tra thị giác này.

Nghiệm thu local: `corepack pnpm check` qua; API test `update-workflow.mjs` qua; render test 60 giây qua (1920×1080, audio, zoom, SRT, HTTP 206); Docker image mới đã chạy và API health/route Timeline trả 200. Không gọi provider có phí.
