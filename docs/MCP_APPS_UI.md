# Film Studio UI trong ChatGPT/Work qua MCP Apps

## Hướng tích hợp

ChatGPT/Work là **MCP host**. Film Studio cung cấp MCP tools và một UI resource `ui://film-studio/project-board/v1.html` với MIME `text/html;profile=mcp-app`. Khi gọi `film_open_studio`, host hiển thị card Film Studio trong hội thoại. Card dùng MCP Apps bridge (`ui/initialize`, `tools/call`, `ui/message`) để chọn phim, tải brief và gửi yêu cầu sáng tác cho ChatGPT. Film Studio không gọi OpenAI API trong luồng này. Không có cơ chế MCP nào nhúng nguyên giao diện ChatGPT/Work vào iframe của web Film Studio.

```text
ChatGPT/Work (hội thoại + MCP Apps host)
  ├─ iframe UI resource do Film Studio cung cấp
  └─ MCP tools → Film Studio gateway → NestJS API → PostgreSQL/MinIO
                                              └─ Review trong Film Studio Web
```

## Mã nguồn

- `apps/mcp-server/src/main.ts`: đăng ký UI resource, `film_open_studio`, `film_submit_film_plan` và các tool đọc/gửi bản nháp hiện có. Gateway xác thực OAuth token rồi chuyển tiếp đến API bằng JWT nội bộ; quyền workspace vẫn được kiểm tra tại API.
- `apps/mcp-server/src/oauth.ts`: OAuth discovery, Dynamic Client Registration, authorization code + PKCE, token refresh và trang đăng nhập/đồng ý. Client, code và token lưu trong Redis; chỉ callback HTTPS của `chatgpt.com` được nhận.
- `apps/web/src/app/mcp-proxy.ts`: chuyển `/mcp`, `/oauth/*`, `/.well-known/*` cùng domain web đến gateway nội bộ.
- `apps/mcp-server/src/studio-ui.html`: card dự án độc lập, không tải script từ domain khác, giao tiếp với host qua MCP Apps bridge.
- `apps/api/src/ai-studio.service.ts`: nhận plan có cấu trúc, lưu GenerationJob `READY` provider `mcp` với idempotency và timestamp của brief; người dùng duyệt qua endpoint review đang dùng bởi web. Brief đổi trước khi duyệt sẽ bị chặn.
- `film_submit_byteplus_script` nhận văn bản kịch bản theo [mẫu BytePlus](BYTEPLUS_SCRIPT_WORKFLOW.md), kiểm tra định dạng và tạo bản nháp cùng quy trình duyệt. Card MCP Apps hướng ChatGPT dùng tool này khi người dùng chọn tạo kịch bản theo mẫu.
- `film_preview_episode_import` và `film_import_episodes` nhận JSON kịch bản mới. Mặc định `autoMapAssets: true`: ảnh đã duyệt được tìm theo tên file trong `referenceFileNames`, logical ID trong `assetIds`, tên `characters` và bối cảnh; shot thiếu gợi ý riêng kế thừa ảnh của cảnh. Đọc `assetMapping.unresolved` trước khi nhập và [xem quy tắc chi tiết](SCRIPT_TRANSFER.md). Liên kết rõ `assets` bằng version ID vẫn được ưu tiên.
- Với kịch bản đã nhập mà shot chưa có ảnh, dùng `film_preview_asset_mapping` rồi `film_map_script_assets` với `expectedRevision` từ preview. Công cụ chỉ gắn ảnh đã duyệt và trả danh sách ảnh thiếu/trùng tên để người dùng xử lý trong web.
- `film_get_image_prompt_catalog` và `film_compose_image_prompt` đọc [bộ prompt ảnh C/P/B/F](IMAGE_PROMPT_CATALOG.md), ghép prompt theo mã/biến thể/cảnh và trả tên file tham chiếu đã có hoặc đang thiếu. Tool chỉ đọc; ChatGPT/Work cần được cung cấp ảnh thật đúng `REF` trước khi tạo cảnh.
- `film_submit_image_prompt_catalog` nhận toàn bộ tệp prompt C/P/B/F làm **bản nháp**. Người dùng xem nội dung và duyệt trong AI Studio; sau khi duyệt, danh mục được lưu vào dự án và dùng để nhận diện thư mục ảnh phẳng trên Drive. MCP không tự duyệt.
- `film_queue_drive_import` nhận `projectId` và link thư mục Drive công khai. Server dùng `GOOGLE_DRIVE_API_KEY` để tải ảnh thật vào Review Inbox; card MCP Apps cũng có ô dán link này. Dùng `film_get_import_status` để xem batch, rồi người dùng duyệt ảnh trên web. Tool không cấp quyền duyệt ảnh cho MCP.
- `film_get_prompt_template` là công cụ chỉ đọc để Work lấy toàn bộ nội dung UTF-8, tên tệp và URL tải mẫu. Các giá trị `kind`: `production-script` (cặp kịch bản/shot), `byteplus-script` (kịch bản BytePlus), `image-prompt-catalog` (catalog C/P/B/F), `image-generation-work` (hướng dẫn tạo ảnh, đặt tên, sắp xếp Drive), `script-audit-work` (kiểm tra kịch bản từ đầu đến cuối). Ví dụ: “Gọi `film_get_prompt_template` với `kind=image-generation-work`, làm theo mẫu và báo các ảnh còn thiếu.” Người dùng cũng tải hai prompt Work ở **AI Studio → ChatGPT/Work** trên web. Tool không tự tạo ảnh hoặc ghi file vào Drive.

### Khi ChatGPT/Work nói rằng chỉ có thể gửi metadata

Tool nhập Drive đã có trong source từ commit `0b279af`. Kiểm tra Jenkins đã deploy commit này và credential `filmstudio-prod-env` có `GOOGLE_DRIVE_API_KEY`. Sau khi deploy, vào chi tiết plugin Film Studio tại ChatGPT Plugins, chọn **Refresh** để nạp lại danh sách tool, kiểm tra có `film_queue_drive_import`, rồi mở hội thoại mới. Đây là quy trình cập nhật tool của MCP tùy chỉnh theo [tài liệu OpenAI](https://developers.openai.com/plugins/deploy/connect-chatgpt). Nếu thiếu tool sau Refresh, kiểm tra image của container `filmstudio-prod-mcp-1` và log Jenkins; GitHub Actions thành công không xác nhận Jenkins đã deploy.

Trong hội thoại mới, chọn plugin Film Studio và yêu cầu rõ: “Dùng `film_find_projects` để lấy ID dự án, gọi `film_queue_drive_import` với `projectId` đó và URL thư mục Drive, rồi dùng `film_get_import_status` để báo tiến độ và `batchId`. Không dùng `film_push_asset_metadata` cho ảnh đã có trong Drive.” Tool chỉ đưa ảnh thật vào Review Inbox; người dùng vẫn phải duyệt ảnh trên `https://ai-film.tiemnet.fun/` trước khi chúng xuất hiện là asset đã duyệt.
- `apps/web/src/components/AiStudioPanel.tsx`: hiển thị plan chờ duyệt và cách mở ChatGPT/Work; form Mock chỉ để thử luồng local.

## Luồng người dùng

Trong card Film Studio đã có mục **Hướng dẫn dùng plugin**. Trong hội thoại, có thể yêu cầu “Dùng `film_get_help` hướng dẫn tôi nhập ảnh và duyệt kịch bản”. Công cụ chỉ đọc này nêu thứ tự thao tác và vị trí duyệt trên web. Sau khi Jenkins deploy tool mới, mở chi tiết plugin trong ChatGPT, bấm **Refresh**, rồi mở hội thoại mới; trang cài đặt tải lại tool, mô tả và server instructions theo [tài liệu OpenAI](https://developers.openai.com/api/docs/guides/custom-mcp-server).

1. Tạo phim trong Film Studio Web, điền synopsis, thể loại, độ dài, đối tượng, phong cách, ngôn ngữ và tỉ lệ khung hình.
2. Cài Film Studio MCP server vào ChatGPT/Work khi server đã có HTTPS và OAuth hợp lệ. Trong chat, yêu cầu: “Mở Film Studio”. ChatGPT gọi `film_open_studio`; card dự án xuất hiện.
3. Chọn phim, nhập yêu cầu, bấm **Tạo cốt truyện và cảnh**. Card gửi tin nhắn vào hội thoại. ChatGPT đọc trạng thái qua MCP và gửi kết quả bằng `film_submit_film_plan` với `projectId`, `idempotencyKey`, `plan`.
4. Mở Film Studio Web → **AI Studio** để xem và duyệt plan. Plan được lưu là bản nháp và không tự thêm scene cho tới khi duyệt. Nếu brief đổi, tạo plan mới.
5. Với ảnh, yêu cầu ChatGPT tạo ảnh rồi gửi metadata bằng `film_push_asset_metadata` với `requiresBinary=true`. Metadata xuất hiện trong Review Inbox dưới trạng thái `PENDING_BINARY`; mở item đó, bấm **Tải ảnh còn thiếu**, chọn tệp PNG/JPEG/WebP thật rồi duyệt. Nếu ảnh đã nằm trong thư mục Drive công khai, dán link vào card MCP Apps hoặc gọi `film_queue_drive_import`; server tải file thật, sau đó mở web để duyệt. MCP không tự lấy bytes từ ảnh chỉ hiển thị trong ChatGPT.

Nếu Drive đặt các bộ ảnh trực tiếp dưới thư mục gốc (không có `Nhân vật/Props/Bối cảnh`), `film_queue_drive_import` vẫn tải ảnh thật vào **Review Inbox** khi thiếu catalog. Để duyệt và map vào cảnh, gọi `film_get_image_prompt_catalog`; khi `configured: false`, gửi toàn bộ văn bản prompt bằng `film_submit_image_prompt_catalog` rồi duyệt bản nháp trong **AI Studio**, hoặc nạp tệp prompt ở form **Review Inbox → Nhập bộ ảnh từ Google Drive**. Sau đó duyệt ảnh đã tải; không cần tải lại bytes. Tên thư mục phải khớp tên mục C/P/B/F hoặc tên rút gọn trước dấu phẩy. MCP không có quyền tự duyệt.

## Chạy và thử trên máy local

```bash
docker compose --profile app up -d --build
pnpm test:mcp-ui
pnpm test:mcp-oauth
```

Gateway local test nghe `127.0.0.1:43184/mcp` khi chạy `MCP_LOCAL_DEV=true pnpm --filter @film/mcp-server dev`; chế độ này nhận JWT Film Studio cho MCP Inspector. `pnpm test:mcp-ui` kiểm tra UI và tool; `pnpm test:mcp-oauth` kiểm tra discovery, DCR, PKCE, đăng nhập, token và refresh với API/Redis local đang chạy. Card thực tế cần host hỗ trợ MCP Apps; việc trả về resource qua protocol chưa đồng nghĩa nó đã hiển thị trong ChatGPT/Work.

## Kết nối ChatGPT/Work từ xa

Sau khi Jenkins deploy bản có gateway OAuth, vào ChatGPT/Work → thêm MCP server tùy chỉnh:

1. **URL server:** `https://ai-film.tiemnet.fun/mcp`.
2. **Xác thực:** OAuth; để tự phát hiện cài đặt, không cần nhập client ID/secret thủ công. Gateway dùng Dynamic Client Registration và tài khoản Film Studio hiện có.
3. Chấp nhận cảnh báo kết nối. Nếu đã đăng nhập Film Studio Web trong cùng trình duyệt, trang cấp quyền hiện nút **Tiếp tục bằng phiên web**; chọn nút này để cấp quyền mà không cần nhập lại mật khẩu. Gateway làm mới phiên web và tạo phiên MCP riêng, nên cả web lẫn MCP tiếp tục hoạt động. Nếu không thấy nút, nhập email/mật khẩu của tài khoản Film Studio và bấm **Đăng nhập và cho phép**. Tool chỉ đọc dữ liệu hoặc tạo bản nháp; việc duyệt vẫn thực hiện trong web Film Studio.

Trang đăng nhập OAuth có hiệu lực 30 phút; khi nhập sai mật khẩu, phiên được gia hạn nhưng tối đa một giờ từ lúc mở trang. Nếu thấy **Phiên kết nối đã hết hạn**, quay về cuộc trò chuyện Work và bắt đầu kết nối lại để lấy trang đăng nhập mới; không gửi lại form từ tab cũ.

Nếu Console báo `Sending form data ... violates Content Security Policy directive: form-action`, phiên bản cũ của gateway đang chặn luồng đăng nhập. Chrome có thể áp dụng `form-action` cả cho chuyển hướng 303 từ Film Studio về ChatGPT, kể cả khi URL gửi form ban đầu được cho phép. Trang OAuth hiện bỏ riêng chỉ thị `form-action`; URL form vẫn cố định tại domain Film Studio, callback vẫn phải khớp chính xác với URL ChatGPT đã đăng ký, và các giới hạn CSP còn lại vẫn giữ. Sau khi Jenkins deploy bản sửa, mở **một phiên kết nối mới trong ChatGPT Work**; tab đăng nhập cũ vẫn giữ CSP cũ. Nếu bấm lại sau khi yêu cầu đã gửi, gateway chuyển tiếp cùng callback khi mã còn hiệu lực hoặc hiện trạng thái đã gửi thay vì báo sai là phiên hết hạn.

Jenkins Secret File `.env` cần `FRONTEND_URL=https://ai-film.tiemnet.fun`. Web proxy cùng domain nên không cần thêm location mới trong Nginx Proxy Manager nếu Proxy Host hiện tại đã forward toàn bộ đường dẫn đến container `web:43180`. Kiểm tra sau deploy:

```bash
curl -i https://ai-film.tiemnet.fun/.well-known/oauth-protected-resource
curl -i https://ai-film.tiemnet.fun/.well-known/oauth-authorization-server
curl -i https://ai-film.tiemnet.fun/mcp
```

Hai URL discovery phải trả JSON `200`; `/mcp` chưa có token phải trả `401` kèm `WWW-Authenticate`. Nếu còn `404`, bản web/gateway mới chưa được deploy hoặc Nginx không chuyển đường dẫn tới web. Nếu `502`, kiểm tra container `mcp` và `MCP_UPSTREAM_URL`. Không đưa JWT nội bộ hoặc khóa API vào giao diện ChatGPT.

Tài liệu chính thức: [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui), [MCP server + UI quickstart](https://developers.openai.com/plugins/build/app-quickstart), [Plugin authentication](https://developers.openai.com/plugins/build/auth), [Connect custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Giới hạn hiện tại

- Card MCP Apps chỉ xuất hiện trong host có hỗ trợ UI; web Film Studio hiển thị danh sách bản nháp và hành động duyệt.
- MCP có thể nhận bytes ảnh qua `film_upload_generated_image` hoặc `film_upload_asset_replacement` khi host cung cấp tệp thật; nếu chỉ gửi metadata thì ảnh ở `PENDING_BINARY`. Mọi ảnh vẫn cần người dùng duyệt trên web.
- Form Mock trong web sinh dữ liệu mẫu để kiểm tra quy trình, không gọi mô hình AI. Không cấu hình `OPENAI_API_KEY` cho hướng MCP này.
- `test:mcp-oauth` mô phỏng OAuth với callback ChatGPT, chưa xác nhận giao diện liên kết trên tài khoản ChatGPT/Work thực tế. Việc hiển thị UI và quyền plugin phụ thuộc tài khoản/workspace.
