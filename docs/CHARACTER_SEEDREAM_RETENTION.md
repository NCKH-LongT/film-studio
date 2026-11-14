# Chỉ giữ ảnh nhân vật Seedream

## Vì sao Martin Vale còn nhiều phiên bản?

Một bộ asset chứa nhiều ảnh theo góc chụp và cảnh. Chức năng **Dọn ảnh cũ** chỉ xóa phiên bản cũ cùng tên tệp, nên ảnh ChatGPT hoặc Drive có tên khác vẫn nằm trong bộ Martin Vale.

## Cách dọn ảnh trong dự án

Chủ dự án mở **Asset Library → Chỉ giữ ảnh Seedream**. Màn hình xem trước cho biết số ảnh sẽ giữ, số ảnh sẽ xóa theo từng nhân vật và số ảnh đang ghim sẽ mất liên kết vì không có ảnh Seedream cùng tên. Nhập đúng tên dự án rồi bấm xóa. Giao diện xóa từng đợt tối đa 20 ảnh để tránh timeout; có thể mở lại nếu quá trình bị ngắt.

Hệ thống chỉ xem một ảnh là Seedream khi bản đã duyệt đến từ batch AI, có `generationJobId` trỏ tới job BytePlus `asset_image` chạy model Seedream trong cùng dự án và checksum của tệp khớp kết quả job. Ảnh ChatGPT Work, Drive, Web Upload và ảnh không chứng minh được nguồn Seedream đều thuộc nhóm xóa, kể cả khi prompt hoặc metadata ghi chữ “Seedream”. Không dựa vào tên tệp để xác minh nguồn.

Nếu có ảnh Seedream cùng tên trong cùng bộ asset, liên kết cảnh/shot và frame được ghim sang ảnh đó. Nếu không, liên kết và frame cũ bị gỡ; shot phụ thuộc được đánh dấu `STALE`, take đang chờ duyệt bị từ chối. Bản kịch bản và lịch sử job vẫn giữ thông tin cũ, nhưng media đã xóa không mở lại được. Sau khi dọn, kiểm tra shot thiếu ảnh, tạo và duyệt ảnh Seedream cần thiết, rồi duyệt lại kịch bản trước khi tạo video mới.

Ảnh được xóa khỏi database, MinIO và bản sao Firebase nếu có. Nếu storage lỗi, hệ thống ghi nhật ký để thử dọn lại bằng chức năng **Dọn ảnh cũ**.

## Tìm ảnh thay thế cho shot

Trong **Script Studio → Shots → Đổi ảnh asset cho shot**, chọn ảnh ghim cần đổi rồi gõ mã asset hoặc tên ảnh. Danh sách gợi ý hỗ trợ phím mũi tên và Enter. Chỉ ảnh hiện hành đã duyệt của dự án xuất hiện trong kết quả.

## Kiểm tra local

Chạy `pnpm check` và `node tests/asset-version-prune.mjs` với PostgreSQL, Redis và MinIO local. Test tích hợp kiểm tra phân loại nguồn, chuyển frame sang Seedream cùng tên, gỡ liên kết không có bản thay và xóa tệp MinIO.
