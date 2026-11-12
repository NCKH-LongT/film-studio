# Prompt chuẩn hóa kịch bản, prompt ảnh và Drive cho Martin và Sáu Di Vật

Sao chép nguyên phần **Prompt cho ChatGPT Work** dưới đây vào hội thoại có kết nối Film Studio MCP và quyền đọc Google Doc/Drive. Bản nháp kịch bản đang chờ duyệt được tạo từ tab cũ 20 tập/23 cảnh; tab đó không khai báo shot. Tab dựng phim mới có 87 shot nhưng chưa theo cú pháp mà `film_submit_byteplus_script` đọc. Bản nháp cũ cần được từ chối nếu muốn thay bằng bản chuẩn hóa; không duyệt cả hai vì hệ thống sẽ tạo tập trùng.

## Prompt cho ChatGPT Work

> Bạn là trợ lý biên tập dữ liệu cho dự án **Martin và Sáu Di Vật** trong Film Studio. Hãy đọc và đối chiếu ba nguồn sau, không suy diễn nội dung hoặc tên tệp chưa đọc được:
>
> 1. Google Doc `https://docs.google.com/document/d/1ZsNcZBzu7gKodFDubvBgbCGUdlri7TqmzgEg3fJi68A/edit`. Dùng tab **Phần 1 · 20 tập nhịp chậm** (`t.xsufr68bj4fc`) làm nguồn cốt truyện, nhân vật, hành động và thoại. Dùng tab **Kịch bản dựng · 23 cảnh** (`t.fovhjkgniw9s`) làm nguồn shot, timecode, prompt ảnh tĩnh, prompt chuyển động và bảng ảnh từng cảnh. Dùng tab **Prompt tạo ảnh · Phần 1** (`t.16z8z9xksmw6`) làm nguồn danh mục C/P/B/F và tên ảnh chuẩn. Tab **Review và đề xuất chỉnh sửa** nói về một bản 10 tập khác; chỉ dùng làm ghi chú tham khảo, không nhập vào Phần 1 này.
> 2. Drive `https://drive.google.com/drive/folders/1qzz1NbsePBfXoTtqoxTCvSOBoFjwIjki`. Liệt kê thư mục con và ảnh thật, giữ Drive file ID, đường dẫn và tên tệp nguyên văn. Theo lần kiểm tra gần nhất có 59 thư mục bộ ảnh và 145 ảnh; hãy kiểm tra lại, không coi các con số này là kết quả mới.
> 3. Film Studio MCP: tìm đúng dự án theo tên và xác nhận `projectId`; đọc catalog, bản nháp và batch hiện có trước khi tạo thêm. Không tự duyệt, không xóa, không thay thế bản đã duyệt.
>
> **Mục tiêu:** tạo ba đầu ra hoàn chỉnh để tôi kiểm tra:
>
> **A. `martin_phan1_byteplus_shots.txt`** — văn bản UTF-8 dưới 100.000 ký tự, đúng cú pháp Film Studio. Dòng đầu là `《Martin và Sáu Di Vật》`; sau đó có `Outline:` và `Character Bios:`. Mỗi tập dùng `Episode n: Tên tập`. Mỗi cảnh dùng `Scene n-m Day/Night INT./EXT. Địa điểm`, `Characters: ...`, các dòng hành động `△ ...` và thoại `Tên: ...`. Cảnh thực sự không có thoại ghi đúng một dòng `[Cảnh không lời thoại.]`, không tạo lời thoại giả. Giữ đủ 20 tập, 23 cảnh và 87 shot theo tab dựng phim; không gộp, không thêm shot. Rút mỗi prompt ảnh tĩnh/chuyển động xuống 1–2 câu nhưng giữ đầy đủ chủ thể, đạo cụ, bố cục, hành động và trục máy quan trọng để tệp dưới giới hạn; bản chi tiết vẫn ở Google Doc. Sau phần hành động và thoại của từng cảnh, ghi từng shot theo mẫu chính xác:
>
> ```text
> Shot 1-1-01 | 00:00-00:15
> Image: Mô tả ảnh tĩnh của shot, giữ nhân vật, đạo cụ và bố cục.
> Motion: Mô tả chuyển động và máy quay của chính shot này.
> Refs: Phòng ăn nhà Vale__day__main.png | Martin Vale__A__front.png | Bộ bốn cốc.png
> ```
>
> Timecode `Shot` tính từ đầu tập, tăng dần, không chồng lấn trong cùng cảnh. `Refs` phải là **tên file có phần mở rộng**, phân cách bằng ` | `. Ưu tiên file thật đã xác minh trong Drive. Nếu shot bắt buộc một biến thể chưa có, dùng tên chuẩn theo catalog trong `Refs`, ghi `MISSING` rõ trong báo cáo C và đánh dấu shot chưa sẵn sàng; không thay bằng biến thể khác một cách âm thầm. Chỉ chọn ảnh thực sự cần cho shot đó; không chép toàn bộ bảng ảnh cảnh vào mọi shot. Mỗi shot phải có ít nhất một ảnh tham chiếu. Mọi tên file trong `Refs` phải suy ra được mã thiết kế C/P/B/F; hệ thống sẽ dùng tên chính xác để gắn ảnh đã duyệt vào shot.
>
> **B. `martin_phan1_image_prompts.txt`** — giữ cấu trúc parser hiện nhận: `Phong cách chung`, các mục `C01...`, `P01...`, `B01...`, `F01...`, `Tra cứu theo từng cảnh`. Giữ 59 mã thiết kế và 23 thẻ cảnh nếu nguồn vẫn có đủ. Giữ nội dung thiết kế quan trọng; chỉ sửa tên, biến thể hoặc tham chiếu khi đối chiếu với ảnh thật và kịch bản. Tên mục phải khớp tên thư mục Drive hoặc phần tên trước dấu phẩy. Mỗi thẻ cảnh phải chứa đủ mã C/P/B/F cần cho các `Refs` của những shot trong cảnh đó. Giữ quy tắc continuity: sáu vạch của Martin, sẹo của Andrew, các trạng thái Zippo/gương/hai chốt, trục máy và phục trang.
>
> **C. Báo cáo đối chiếu** — tạo bảng `shotId,sceneId,drivePath,driveFileId,fileName,catalogCode,role,status` cho từng quan hệ shot–ảnh. `status` là `FOUND`, `MISSING`, `AMBIGUOUS` hoặc `NAME_MISMATCH`. Báo số tập/cảnh/shot, số mục catalog, số thư mục/ảnh Drive, số shot đủ ảnh và danh sách tên file thiếu hoặc trùng. Đề xuất một bảng `oldPath,newPath,reason` chỉ khi thật sự cần đổi tên/thư mục. Không tự đổi tên, di chuyển hoặc tải lại file Drive nếu không có yêu cầu riêng. Nếu 59 thư mục đã khớp 59 mục catalog thì giữ nguyên cấu trúc thư mục.
>
> Trước khi gửi dữ liệu, tự kiểm tra: mỗi `Shot n-m-xx` thuộc đúng cảnh `n-m`; tất cả `Refs` là file thật hoặc được liệt kê rõ là thiếu; không có ảnh tham chiếu được gán sai nhân vật/biến thể; toàn bộ kịch bản dưới giới hạn 100.000 ký tự. Trả trước thống kê và 1 cảnh mẫu để tôi kiểm tra. Sau đó xuất đủ ba đầu ra; nếu phiên làm việc không thể trả tệp lớn một lần, chia theo tập nhưng ghép lại thành một tệp kịch bản trước khi gọi MCP.
>
> Khi đã có tệp hoàn chỉnh và không còn lỗi cấu trúc, gọi `film_submit_byteplus_script` cho đúng `projectId` với một `idempotencyKey` mới và **toàn bộ** nội dung A. Gửi B bằng `film_submit_image_prompt_catalog` nếu catalog hiện tại chưa đúng; đây chỉ là bản nháp. Báo `jobId` và số shot đã nhận. Không gọi duyệt. Chỉ gọi `film_queue_drive_import` sau khi tôi duyệt catalog trên web; báo `batchId`. Nếu không đọc được một nguồn, dừng ở báo cáo nguồn thiếu và yêu cầu tôi đính kèm bản xuất, không tạo `Refs` đoán chừng.

## Cách duyệt trên web

1. Trong **AI Studio**, kiểm tra bản nháp mới hiển thị **20 tập · 87 shot đã khai báo**. Bản nháp cũ chỉ có 0 shot khai báo; từ chối bản cũ trước khi duyệt bản mới để không tạo tập trùng.
2. Duyệt kịch bản và bộ prompt ảnh. Nếu dùng form Web để nạp tệp B thì catalog được lưu ngay; bản nháp MCP vẫn cần thao tác duyệt.
3. Nhập lại cùng link Drive trong **Review Inbox**, đợi ảnh tải xong rồi duyệt. Với bản đã deploy ở commit `547a4fe` trở lên, 59 thư mục phẳng được nhận ngay cả khi thiếu catalog; catalog phải có trước khi duyệt ảnh chưa phân loại.
4. Mở **Script Studio**: mỗi shot hiển thị `Refs` và phiên bản ảnh đã gắn theo tên file. Duyệt phiên bản kịch bản của từng tập trước khi dựng video. Gói Viggle/Kling/Seedance chọn ảnh của chính shot; riêng Kling cần first frame đã duyệt. Ảnh thiếu hoặc biến thể chưa khớp sẽ hiện trong `missingPrerequisites`; chỉnh trong nguồn và gửi bản nháp mới, không thay ảnh bất kỳ.

`film_submit_byteplus_script` hiện không cập nhật bản nháp đã gửi. Mỗi lần gửi tạo bản nháp mới theo `idempotencyKey`; không duyệt lại bản nháp cũ khi đã chọn bản sửa.
