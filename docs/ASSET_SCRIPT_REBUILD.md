# Xuất asset và dựng lại tập phim

## Trên Web

1. Vào **Asset Library** và bấm **Xuất JSON** hoặc **Xuất MD** cho cả phim, hoặc ở từng bộ ảnh. JSON chứa `logicalId`, `versionId`, mô tả, metadata ảnh và tập đang dùng. Dùng bản xuất này làm ngữ cảnh để viết kịch bản; không tự tạo ID ảnh.
2. Vào **Script Studio → Xuất / nhập kịch bản** để lấy JSON hiện hành. `baseRevision` trong JSON là mã chống ghi đè khi người khác đang sửa. Mỗi `scene` và `shot` có thể chứa `assets: [{ "logicalId": "...", "versionId": "...", "role": "character" }]`. ID phải là phiên bản asset đã duyệt trong cùng dự án. Bỏ trường `assets` khi ghi đè để giữ liên kết cũ; dùng `[]` để bỏ liên kết.
3. Nếu muốn dựng lại từ đầu, chủ workspace chọn các tập hoặc **Xóa toàn bộ tập**. Xem số cảnh, shot, take, job, timeline, render sẽ mất; nhập đúng tên phim để xác nhận. Thư viện asset được giữ. Chờ job đang chạy hoàn tất trước khi xóa.
4. Nhập JSON mới ở Script Studio và xem trước số thay đổi. Chọn **Chỉ bổ sung** hoặc **Ghi đè nội dung cùng mã**. Các tập/cảnh/shot không xuất hiện trong tệp được giữ nếu chưa xóa trước đó. Sau khi nhập, kiểm tra shot bị đánh dấu `STALE` rồi duyệt lại kịch bản tập.

## Trong ChatGPT Work qua MCP

Gọi `film_get_asset_catalog` rồi `film_get_script_transfer`. Nếu cần xóa tập, gọi `film_preview_episode_reset`, cho người dùng xem kết quả, sau đó gọi `film_delete_episodes` với `projectName` và `revision` từ preview. Gọi lại `film_get_script_transfer` để lấy `baseRevision` mới. Soạn document theo cùng schema, dùng `logicalId` và `versionId` đúng từ catalog, gọi `film_preview_episode_import`, rồi `film_import_episodes`. Duyệt kịch bản trong Film Studio Web sau khi nhập.

Ví dụ một shot:

```json
{
  "stableId": "EP01-SC01-SH01",
  "order": 1,
  "content": { "description": "Martin bước vào phòng, nhìn chiếc đồng hồ.", "dialogue": "Martin: Chuyện gì vừa xảy ra?", "durationSec": 5 },
  "assets": [
    { "logicalId": "CHAR_MARTIN", "versionId": "id-phien-ban-da-duyet", "role": "character" }
  ]
}
```

## Prompt video và continuity

Gói prompt video ghi rõ shot trước, tư thế đầu/cuối, trang phục, đạo cụ, bối cảnh, thời lượng và lời thoại của shot. Nếu shot không có `content.dialogue`, hệ thống phân bổ các dòng trong `scene.content.dialogue` theo thứ tự shot. Hãy rà lại lời thoại trước khi gửi job trả phí. Mỗi lần gọi ModelArk là một tác vụ riêng; muốn nối ảnh liên tục, ghim **actual last frame** của take trước thành **first frame** của shot sau bằng chức năng tiếp nối frame và duyệt ảnh liên quan.

Seedance 1.5 Pro (`seedance-1-5-pro-251215`) đã ngừng cung cấp từ 11/11/2026 theo thông báo của BytePlus. Giao diện hiển thị lựa chọn này ở trạng thái khóa để giải thích cho dự án cũ; dùng Seedance 2.0 Mini hoặc model còn hoạt động cho job mới. Xem [thông báo ngừng model](https://docs.byteplus.com/en/docs/modelark/model-deprecation-notice).
