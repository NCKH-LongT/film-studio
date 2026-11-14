# Phụ đề tự động từ âm thanh trong Timeline

Trong **Timeline → Phụ đề**, thêm các take đã duyệt rồi bấm **Tạo phụ đề từ âm thanh (Whisper)**. Media worker cắt đúng đoạn âm thanh của từng clip theo `trimStartSec` và `durationSec`, gửi tới Whisper chạy nội bộ, rồi dùng thời điểm từng từ để đặt phụ đề theo thứ tự timeline. Clip tắt tiếng hoặc không có track âm thanh sẽ được bỏ qua. Hệ thống không đọc lời thoại từ prompt hoặc kịch bản cho thao tác này.

Job chạy nền và xuất hiện trong **Tác vụ → Nhận dạng phụ đề từ âm thanh**. Khi thành công, kết quả hiện trên timeline để xem trước và sửa thủ công trước khi **Lưu timeline**; không tự ghi đè bản đã lưu. Nếu thứ tự hoặc đoạn cắt clip thay đổi trong khi job chạy, giao diện yêu cầu tạo lại để tránh lệch thời điểm. Mỗi thẻ tối đa hai dòng, mỗi dòng tối đa năm từ và được chia ngắn theo mốc nói thực. Sau lời nói, thẻ giữ thêm tối đa 0,2 giây, dừng ở thẻ tiếp theo hoặc cuối clip. Khoảng im lặng sẽ không có phụ đề.

API: `POST /v1/projects/:id/timeline/audio-subtitles` với `{ "clips": [...] }` tạo job; `GET /v1/projects/:id/timeline/audio-subtitles/:jobId` xem trạng thái và kết quả. Cả hai đều kiểm tra quyền dự án, thao tác tạo cần vai trò editor. Kết quả được lưu trong `GenerationJob.result`; log tiến độ ngắn hạn ở Redis theo chính sách TTL của hệ thống. Phụ đề chỉ được ghi vào `TimelineVersion` khi người dùng lưu timeline. Render worker đốt chữ nhỏ, cân giữa phía dưới MP4 và tạo SRT riêng.

Docker Compose build dịch vụ Faster Whisper nội bộ (`apps/whisper`) trên CPU; không công khai cổng và không dùng OpenAI API key. Mô hình `small` được tải về volume `whisper_cache` ở lần khởi động đầu, nên job đầu tiên có thể lâu hơn. Media worker gọi `WHISPER_URL=http://whisper:9000`. Local development ngoài Docker có thể đặt `WHISPER_URL=http://localhost:9000` nếu đã tự chạy dịch vụ. Dịch vụ dùng word timestamps và VAD; người dùng nên rà lại tên riêng, dấu câu và đoạn có nhạc nền trước khi render.

Tài liệu khả năng word timestamps và VAD: [Faster Whisper](https://github.com/SYSTRAN/faster-whisper#word-level-timestamps).
