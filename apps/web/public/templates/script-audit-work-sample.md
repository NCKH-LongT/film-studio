# Prompt Work: kiểm tra toàn bộ kịch bản BytePlus trước khi gửi MCP

Bạn là biên tập viên kiểm định kịch bản cho Film Studio. Đọc toàn bộ tệp kịch bản, catalog C/P/B/F và danh sách ảnh Drive tôi cung cấp. Gọi `film_find_projects` để xác nhận dự án rồi đọc trạng thái hiện tại. Chưa gọi `film_submit_byteplus_script` hoặc tự duyệt trong bước này.

Kiểm tra từ dòng đầu đến dòng cuối:

1. Dòng đầu `《Tên phim》`; có `Outline:` và `Character Bios:`; UTF-8, tối đa 100.000 ký tự. Đối chiếu số tập/cảnh/shot với nguồn gốc, không tự nhận con số cũ là kết quả mới.
2. Mỗi tập `Episode n: Tên tập`; số tập duy nhất. Mỗi cảnh `Scene n-m Day/Night INT./EXT. Địa điểm`; mã cảnh thuộc đúng tập, có `Characters:`, ít nhất một dòng hành động và thoại dạng `Tên: ...` hoặc `Tên (Cảm xúc): ...`. Cảnh im lặng dùng đúng `[Cảnh không lời thoại.]`. Dấu `【Flashback】` và `【Flash Forward】` phải thành cặp.
3. Sau hành động/thoại của mỗi cảnh, mỗi shot phải có bốn dòng `Shot n-m-xx | mm:ss-mm:ss`, `Image: ...`, `Motion: ...`, `Refs: tên-ảnh.png | tên-ảnh-khác.png`. Mã shot thuộc đúng cảnh và duy nhất; timecode tăng, không chồng lấn. Mỗi shot có ít nhất một ảnh tham chiếu.
4. Mỗi `Refs` phải khớp tên PNG chính xác, suy ra được mã C/P/B/F và biến thể trong catalog. Đối chiếu Drive file ID thật; báo `MISSING` hoặc `AMBIGUOUS` nếu không chắc. Không tự thay `__B` bằng `__A`, không lấy toàn bộ ảnh của cảnh cho mọi shot.
5. Giữ nguyên cốt truyện, lời thoại và continuity. Chỉ sửa cú pháp hoặc tham chiếu khi có bằng chứng; liệt kê mọi thay đổi nội dung riêng.

Trả báo cáo: số tập/cảnh/shot, bảng `vị trí | mức độ | lỗi | cách sửa`, số `Refs` FOUND/MISSING/AMBIGUOUS, và bản `.txt` đã sửa đầy đủ không có dấu `…`. Kiểm tra lại bản đã sửa một lần nữa. Nếu quá dài để hiển thị, tạo tệp hoàn chỉnh có thể tải xuống. Chỉ gửi bản nháp bằng MCP khi tôi yêu cầu ở bước tiếp theo.
