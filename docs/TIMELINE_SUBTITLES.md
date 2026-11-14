# Phụ đề tự động trong Timeline

Trong **Timeline → Phụ đề**, thêm các take đã duyệt rồi bấm **Tạo phụ đề từ kịch bản**. Hệ thống đọc lời thoại của shot tương ứng với từng clip theo thứ tự timeline. Phụ đề hiện trong preview, lưu cùng `TimelineVersion`, được đốt vào MP4 khi render và có tệp SRT để tải riêng.

Nguồn ưu tiên: `shot.content.dialogueCues` (mảng `{text,startSec,endSec}`), `shot.content.dialogue` / `spokenLines`, lời thoại được trích trong `motionPrompt`/`videoPrompt`/`description` nếu có động từ nói và câu trong dấu ngoặc kép. Nếu cảnh chỉ có một shot, hệ thống dùng `scene.content.dialogue`. Với cảnh nhiều shot, hãy đưa lời thoại vào đúng shot; hệ thống không tự đoán cảnh nào nói câu nào. Các clip thiếu lời thoại được báo sau khi tạo.

Mốc giây trong `dialogueCues` hoặc prompt được dùng trước. Hệ thống hiểu mốc tính từ đầu shot, hoặc mốc tính từ đầu scene nếu shot có `startSec/endSec` tương ứng. Khi không có mốc, hệ thống ước tính theo số từ và đặt từ đầu clip. Mỗi đoạn được hiển thị đến khi có đoạn mới hoặc tối đa 0,2 giây sau khi hết lời thoại, không vượt ranh giới clip. Đoạn dài chia thành nhiều thẻ nối tiếp, tối đa hai dòng và năm từ mỗi dòng. Phụ đề nằm giữa mép dưới khung hình. Hãy kiểm tra lại thời điểm trước khi lưu/render, nhất là take đã cắt đầu hoặc có khoảng im lặng.

Nút tạo sẽ hỏi trước khi thay các phụ đề đang chỉnh. Người dùng vẫn có thể sửa chữ, thời điểm, kéo và xóa từng đoạn bằng công cụ phụ đề hiện có. API đọc nguồn `GET /v1/projects/:id/timeline/script-subtitles` kiểm tra quyền dự án và chỉ trả shot có take đã duyệt.
