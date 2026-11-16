# AI Film Studio: chức năng và cách kết nối AI bên ngoài qua MCP

Tài liệu này mô tả **mã đang chạy trong repository**. Dùng nó làm ngữ cảnh cho một AI client khi cần đọc hoặc thao tác với dự án. Danh sách tool thực tế được đăng ký tại `apps/mcp-server/src/main.ts`; API nghiệp vụ ở `apps/api/src`.

## Dự án làm gì?

AI Film Studio quản lý quy trình làm phim từ brief đến video:

| Khu vực | Chức năng chính |
| --- | --- |
| Dashboard / Overview | Tạo phim, quản lý brief, workspace, tiến độ và tác vụ. |
| AI Studio | Chuẩn bị kịch bản, bộ prompt ảnh, nhập hai tệp nguồn, nhận đề xuất AI và gửi bản nháp đi duyệt. |
| Review Inbox | Nhập ảnh/tài liệu từ web, ZIP, Drive, Local Bridge hoặc MCP; duyệt/từ chối trước khi thành asset chính thức. |
| Asset Library | Xem nhân vật, đạo cụ, bối cảnh, các phiên bản ảnh và liên kết với tập/cảnh/shot; chia sẻ album vào thư viện chung. |
| Script Studio | Quản lý tập, cảnh, shot, kịch bản và ảnh ghim theo phiên bản; xem tác động khi chỉnh sửa. |
| Video / Timeline | Tạo và duyệt take, ghép clip, âm thanh, phụ đề và render MP4/SRT. |
| Quản trị | Quản lý tài khoản, dự án, token và quyền truy cập. |

PostgreSQL lưu project, kịch bản, metadata asset và lịch sử; kho S3 tương thích MinIO lưu ảnh/âm thanh/video; Redis xử lý hàng đợi. Web là giao diện cho người dùng, NestJS API áp dụng quyền và quy tắc nghiệp vụ, MCP gateway chuyển tool call của AI client vào API. Các tác vụ AI hoặc media chạy qua worker. Ảnh gửi vào Review Inbox chỉ thành `AssetVersion` sau khi người dùng duyệt.

## MCP là gì trong dự án này?

MCP (Model Context Protocol) là giao thức để **ứng dụng chạy mô hình AI** gọi các công cụ do Film Studio cung cấp. Gemini, Claude, ChatGPT hoặc mô hình khác không tự đọc database; cần một host/client hỗ trợ **MCP Streamable HTTP** và đăng ký Film Studio làm remote server. Việc một sản phẩm cụ thể cho phép remote MCP và tool ghi phụ thuộc vào phiên bản, tài khoản và cấu hình của host đó.

```text
Người dùng → AI host có MCP → HTTPS /mcp → MCP gateway → /v1 API
                                                    ├─ PostgreSQL
                                                    └─ kho S3
```

**Kết nối từ xa:** đăng ký URL `https://<domain-film-studio>/mcp` trong AI host, chọn OAuth nếu host hỗ trợ. Gateway công bố OAuth metadata ở `/.well-known/oauth-protected-resource` và `/.well-known/oauth-authorization-server`, dùng đăng nhập Film Studio, PKCE và scope `film:read film:draft`. URL triển khai trong repository là cùng origin với web; không dùng trực tiếp URL API `/v1` làm MCP server. Người dùng phải có quyền với project; tool chỉ thấy project được cấp quyền. Không đặt JWT, khóa provider hay mật khẩu trong prompt/tài liệu.

**Local cho lập trình viên:** đặt `MCP_LOCAL_DEV=true`, chạy API và `pnpm --filter @film/mcp-server dev`, kết nối `http://127.0.0.1:43184/mcp` bằng Bearer JWT của tài khoản thử nghiệm. Chế độ này chỉ nghe loopback, không dành cho AI host từ xa.

**Liêm's Studio OAuth:** Gateway chấp nhận callback `http://127.0.0.1:<cổng>/oauth/film/callback` hoặc `http://localhost:<cổng>/oauth/film/callback` cho ứng dụng trên cùng máy với trình duyệt. Nếu Liêm's Studio chạy trên domain HTTPS, thêm origin (ví dụ `https://studio.example.com`) vào `MCP_OAUTH_ALLOWED_REDIRECT_ORIGINS` trong môi trường MCP gateway, triển khai lại và đặt `PUBLIC_BASE_URL` của Liêm's Studio đúng origin đó. Chỉ path `/oauth/film/callback` được chấp nhận; URL có query, fragment hoặc userinfo không hợp lệ. Chính sách ChatGPT connector vẫn được giữ.

**Quy tắc cho AI client:** bắt đầu bằng `film_find_projects`, lấy đúng `projectId`, rồi `film_get_project_state`. Chỉ đọc cảnh/asset liên quan. Tool tạo kịch bản hoặc ảnh thường tạo **bản nháp chờ duyệt**; không nói đã lưu ảnh nếu chưa có bytes hoặc tool báo lỗi. Khi cần chia sẻ, phải hiểu rằng album được công bố cho **mọi tài khoản Film Studio**, và chỉ gọi `film_share_asset` khi người dùng yêu cầu rõ.

## Các MCP tool cần biết

| Mục đích | Tool | Đầu vào chính | Kết quả |
| --- | --- | --- | --- |
| Tìm phim | `film_find_projects` | `query` | ID và tên project có quyền truy cập. |
| Đọc trạng thái | `film_get_project_state` | `projectId` | Brief, tiến độ, script revision. |
| Đọc cảnh/shot | `film_get_work_packet`, `film_get_episode_work`, `film_get_shot_work` | ID tương ứng | Ngữ cảnh và asset đã ghim. |
| Liệt kê asset dự án | `film_list_assets` | `projectId`, tùy chọn `type`, `query`, `offset`, `limit` | `assets[]`, `total`, `nextOffset`; mỗi asset có `id`, `logicalId`, `type`, `masterVersionId`, `versionIds`. |
| Đọc chi tiết asset | `film_get_asset_catalog` | `projectId`, tùy chọn `assetId` | Metadata, tên file, version ID và tập liên quan. |
| Tìm album đã chia sẻ | `film_list_shared_assets` | tùy chọn `kind`, `query` | Danh sách shared item ID, chủ sở hữu và số ảnh; API giới hạn 100 mục gần nhất. |
| Chia sẻ album | `film_share_asset` | `projectId`, `assetId` | `id` của shared item, `fileCount`, `alreadyPublished`. Chỉ nhận `CHARACTER`, `PROP`, `LOCATION` đã duyệt. |
| Nhập album vào dashboard khác | `film_import_shared_asset` | `targetProjectId`, `sharedItemId` | Asset ID mới ở project đích, số ảnh, `alreadyImported`; cần quyền sửa project đích. |
| Gửi nội dung để duyệt | `film_submit_byteplus_script`, `film_push_asset_metadata`, `film_upload_generated_image`, `film_upload_asset_replacement` | Project, nội dung/ảnh thật | Bản nháp/Review Inbox; không tự duyệt. |
| Nhập/sửa script có kiểm tra revision | `film_get_script_transfer`, `film_preview_episode_import`, `film_import_episodes` | Project và JSON script | Preview, xung đột revision hoặc kết quả nhập. |
| Mở card trong host hỗ trợ MCP Apps | `film_open_studio` | tùy chọn `projectId` | UI resource và trạng thái project. |

`film_get_help` trả hướng dẫn ngắn ngay trong MCP. Các tool khác về prompt, Drive, shot và video được mô tả tại `apps/mcp-server/src/main.ts`. MCP không cung cấp quyền duyệt asset hay kịch bản thay người dùng.

## Chia sẻ asset giữa các dashboard

Hai dashboard tương ứng hai **project**. Thư viện chung dùng bản sao riêng, nên project đích không tham chiếu trực tiếp ảnh ở project nguồn:

1. Gọi `film_list_assets({"projectId":"SOURCE_ID","type":"CHARACTER"})` để lấy đúng `assetId`.
2. Gọi `film_share_asset({"projectId":"SOURCE_ID","assetId":"ASSET_ID"})`. Lưu `id` được trả về làm `sharedItemId`.
3. Nếu cần tìm lại, gọi `film_list_shared_assets({"query":"tên album"})`.
4. Gọi `film_import_shared_asset({"targetProjectId":"TARGET_ID","sharedItemId":"SHARED_ID"})` cho từng project đích.
5. Dùng `film_list_assets({"projectId":"TARGET_ID"})` để kiểm tra asset mới. Nhập lại cùng shared item không tạo thêm asset.

Thao tác chia sẻ sao chép ảnh đã duyệt vào kho chung; nhập sao chép ảnh từ kho chung vào project đích và tính dung lượng project đích. Xóa project nguồn hoặc gỡ chia sẻ không xóa bản sao đã nhập. Album được chia sẻ là công khai **trong phạm vi các tài khoản Film Studio**, không phải đường link ảnh công khai trên internet.

### Khi ảnh đã bị xóa

- Nếu metadata còn nhưng **ảnh nguồn đã mất** trước khi chia sẻ, API trả lỗi rõ ràng và không tạo một shared item thành công giả.
- Nếu bản sao trong thư viện chung đã mất, gọi lại `film_share_asset` với cùng asset nguồn sẽ khôi phục từ ảnh nguồn còn tồn tại. Nếu nguồn cũng mất, cần khôi phục ảnh trước.
- Khi nhập, API kiểm tra toàn bộ ảnh trong thư viện. Nếu thiếu ảnh, thao tác dừng trước khi tạo asset đích; các bản sao tạo dở được dọn và quota được hoàn lại khi xảy ra lỗi.
- Nếu asset ở project đích vẫn có metadata nhưng một **tệp ảnh đã nhập** bị mất, gọi lại `film_import_shared_asset` sẽ sao chép lại tệp từ thư viện chung. Nếu bản ghi phiên bản ảnh cũng bị xóa một phần, API trả lỗi để xử lý khôi phục dữ liệu thay vì báo `alreadyImported` sai.
- Danh sách `versionIds` phản ánh bản ghi database; kiểm tra tệp vật lý diễn ra lúc chia sẻ/nhập. Đừng coi ID trong danh sách là bằng chứng ảnh còn tồn tại.

## Ví dụ yêu cầu cho AI bên ngoài

> Dùng MCP server Film Studio đã kết nối. Tìm project “Phim A” và “Phim B”. Đọc danh sách asset nhân vật ở Phim A, xác định album “Lia”, chia sẻ album đó vào thư viện chung rồi nhập vào Phim B. Báo lại source asset ID, shared item ID, target asset ID và lỗi nếu ảnh bị thiếu. Chỉ gọi tool chia sẻ sau khi đã xác định đúng album.

Khi host không có hỗ trợ MCP, có thể dùng web UI hoặc xây adapter gọi API Film Studio với cùng cơ chế xác thực và quyền; chỉ gửi một prompt cho mô hình sẽ không tạo kết nối đến project.
