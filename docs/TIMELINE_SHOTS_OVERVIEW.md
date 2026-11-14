# Timeline, shot AI và tổng quan dự án

## Cách dùng

1. Vào dự án, chọn **Timeline ↗** để mở trang hậu kỳ riêng. Chỉ take đã duyệt mới xuất hiện trong danh sách, sắp theo tập → cảnh → shot. Thêm take, chọn clip trên track, dùng nút trái/phải để xem từng frame, nhập frame bắt đầu và số frame cần giữ. Bấm **Phát từ đầu** để xem liên tục toàn bộ các clip trong timeline trước khi render; **Tạm dừng** dừng preview. Zoom đầu/cuối trong khoảng 1–2× được nội suy qua từng frame. Chọn tỷ lệ 16:9 hoặc 9:16 và 24/30 fps.
2. Tải nhạc nền MP3/WAV/M4A/AAC (tối đa 30 MB), nghe thử, chỉnh âm lượng. Thêm phụ đề nếu cần. **Lưu timeline** trước khi bấm **Render MP4 Full HD**; thay đổi chưa lưu sẽ khóa nút render. MP4 có âm thanh gốc của take và nhạc nền; phụ đề được xuất dưới dạng SRT riêng.
3. Ở **Script Studio**, mở một tập rồi mở **Prompt ChatGPT tạo shot cho cả tập**. Prompt gồm brief, Film Bible, kết tập trước, đầu tập sau, kịch bản, shot hiện có và asset đã ghim. Sao chép hoặc tải `.txt`, gửi cho ChatGPT Work. Với từng cảnh, mở tab **Shot → Nhập shot JSON do AI tạo**, tải JSON mẫu hoặc dán nội dung AI trả về rồi nhập.
4. Tab Shot cho xóa từng shot hoặc toàn bộ shot nháp của cảnh. Xóa cả cảnh là thao tác nguyên tử và bị chặn khi tập đã duyệt hoặc có job/take. Import chỉ thêm shot mới; mã và thứ tự trùng, asset chưa ghim, mô tả trống và thời lượng ngoài 1–30 giây đều bị từ chối.
5. Tab **Tổng quan** hiển thị số tập/cảnh/shot, bộ asset, phiên bản ảnh, video đã duyệt, render, tiến độ từng tập và dung lượng theo bucket/prefix MinIO, Firebase nếu đọc được.

## Cấu trúc code

- `apps/web/src/app/projects/[id]/timeline/page.tsx`: route hậu kỳ.
- `apps/web/src/components/TimelineStudio.tsx`: state và UI dựng phim theo frame.
- `apps/api/src/timeline.service.ts` và `apps/api/src/timeline.controller.ts`: lưu phiên bản timeline, kiểm tra take/audio, stream media theo byte range.
- `apps/render-worker/src/main.ts`: tải take, cắt/zoom từng frame, chuẩn hóa Full HD H.264 CRF 18, giữ audio gốc, trộn nhạc, ghép MP4 và xuất SRT.
- `apps/web/src/components/EpisodeShotTools.tsx`, `ShotImportPanel.tsx`: prompt liên tập và import JSON cho cảnh.
- `packages/schemas/src/index.ts`: `shotImportDocument` chuẩn. API xóa/import trong `apps/api/src/production.service.ts`.
- `apps/api/src/project-overview.service.ts`: thống kê DB và dung lượng object storage; giao diện trong `ProjectOverview.tsx`.

Timeline cũ không có `music`, `zoomStart`, `zoomEnd` vẫn mở và render bình thường. Không có migration: các trường mới nằm trong JSON `TimelineVersion.tracks`. Phiên bản timeline và kịch bản đã duyệt giữ bất biến. Dung lượng tổng quan là dung lượng vật lý trong MinIO cộng Firebase nếu Firebase đọc được; ảnh đồng bộ ở cả hai nơi được tính vào cả hai kho. Xuất 1080p giữ chi tiết của nguồn có sẵn, không thể phục hồi chi tiết đã mất ở video đầu vào độ phân giải thấp.

## Kiểm tra local

```bash
corepack pnpm check
API_PORT=53183 node --env-file=.env apps/api/dist/main.js
API_URL=http://127.0.0.1:53183 node --env-file=.env tests/update-workflow.mjs
API_URL=http://127.0.0.1:53183 RENDER_TEST_CLIPS=1 node --env-file=.env tests/render.mjs
```

Khi chạy test render, cần render worker bản mới đang hoạt động và PostgreSQL, Redis, MinIO local. Test dùng provider giả lập; không gọi API tạo video có phí.
