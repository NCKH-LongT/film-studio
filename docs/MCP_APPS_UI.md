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

- `apps/mcp-server/src/main.ts`: đăng ký UI resource, `film_open_studio`, `film_submit_film_plan` và các tool đọc/gửi bản nháp hiện có. Gateway chỉ chuyển tiếp đến API với Bearer token; quyền được kiểm tra tại API.
- `apps/mcp-server/src/studio-ui.html`: card dự án độc lập, không tải script từ domain khác, giao tiếp với host qua MCP Apps bridge.
- `apps/api/src/ai-studio.service.ts`: nhận plan có cấu trúc, lưu GenerationJob `READY` provider `mcp` với idempotency và timestamp của brief; người dùng duyệt qua endpoint review đang dùng bởi web. Brief đổi trước khi duyệt sẽ bị chặn.
- `film_submit_byteplus_script` nhận văn bản kịch bản theo [mẫu BytePlus](BYTEPLUS_SCRIPT_WORKFLOW.md), kiểm tra định dạng và tạo bản nháp cùng quy trình duyệt. Card MCP Apps hướng ChatGPT dùng tool này khi người dùng chọn tạo kịch bản theo mẫu.
- `film_get_image_prompt_catalog` và `film_compose_image_prompt` đọc [bộ prompt ảnh C/P/B/F](IMAGE_PROMPT_CATALOG.md), ghép prompt theo mã/biến thể/cảnh và trả tên file tham chiếu đã có hoặc đang thiếu. Tool chỉ đọc; ChatGPT/Work cần được cung cấp ảnh thật đúng `REF` trước khi tạo cảnh.
- `apps/web/src/components/AiStudioPanel.tsx`: hiển thị plan chờ duyệt và cách mở ChatGPT/Work; form Mock chỉ để thử luồng local.

## Luồng người dùng

1. Tạo phim trong Film Studio Web, điền synopsis, thể loại, độ dài, đối tượng, phong cách, ngôn ngữ và tỉ lệ khung hình.
2. Cài Film Studio MCP server vào ChatGPT/Work khi server đã có HTTPS và OAuth hợp lệ. Trong chat, yêu cầu: “Mở Film Studio”. ChatGPT gọi `film_open_studio`; card dự án xuất hiện.
3. Chọn phim, nhập yêu cầu, bấm **Tạo cốt truyện và cảnh**. Card gửi tin nhắn vào hội thoại. ChatGPT đọc trạng thái qua MCP và gửi kết quả bằng `film_submit_film_plan` với `projectId`, `idempotencyKey`, `plan`.
4. Mở Film Studio Web → **AI Studio** để xem và duyệt plan. Plan được lưu là bản nháp và không tự thêm scene cho tới khi duyệt. Nếu brief đổi, tạo plan mới.
5. Với ảnh, yêu cầu ChatGPT tạo ảnh rồi gửi metadata bằng `film_push_asset_metadata` với `requiresBinary=true`. Metadata xuất hiện trong Review Inbox dưới trạng thái `PENDING_BINARY`; mở item đó, bấm **Tải ảnh còn thiếu**, chọn tệp PNG/JPEG/WebP thật rồi duyệt. MCP hiện chưa tự chuyển bytes ảnh do ChatGPT tạo sang MinIO.

## Chạy và thử trên máy local

```bash
docker compose --profile app up -d --build
pnpm test:mcp-ui
```

Gateway local nghe `127.0.0.1:43184/mcp`, yêu cầu Bearer JWT Film Studio; `GET /health` cho biết đã chạy. `pnpm test:mcp-ui` tự bật rồi tắt một gateway local. Test kiểm tra resource UI, tool metadata, đọc project, gửi plan qua MCP, idempotency, duyệt plan bằng web API và ảnh thiếu binary rồi upload tệp thật. Muốn thử thủ công bằng MCP Inspector, chạy `MCP_LOCAL_DEV=true pnpm --filter @film/mcp-server dev` ở terminal riêng. Card thực tế cần host hỗ trợ MCP Apps; việc trả về resource qua protocol chưa đồng nghĩa nó đã hiển thị trong ChatGPT/Work.

## Kết nối ChatGPT/Work từ xa

Gateway hiện chỉ bind loopback và dùng JWT ứng dụng, nên **chưa thể cài trực tiếp vào ChatGPT/Work**. Trước khi kết nối cần:

1. Một URL HTTPS tới `/mcp` hoặc Secure MCP Tunnel được tài khoản/workspace hỗ trợ.
2. OAuth 2.1 cho người dùng: authorization server có discovery metadata, PKCE, resource metadata, token có issuer/audience/scope phù hợp; gateway xác minh token ở mỗi request và ánh xạ về user/workspace Film Studio. Không đưa JWT nội bộ hoặc khóa API vào UI resource.
3. Cấu hình `securitySchemes` cho tool đọc và tool ghi bản nháp, giới hạn quyền theo workspace và kiểm tra Origin/rate limit. Chính sách duyệt/xóa/xuất bản vẫn ở Film Studio Web.
4. Cài custom MCP server thành plugin trong ChatGPT/Work và thử thực tế với quyền của workspace. Khả năng chạy UI, write tools và gửi file phụ thuộc host/tài khoản.

Tài liệu chính thức: [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui), [MCP server + UI quickstart](https://developers.openai.com/plugins/build/app-quickstart), [Plugin authentication](https://developers.openai.com/plugins/build/auth), [Connect custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Giới hạn hiện tại

- Card MCP Apps chỉ xuất hiện trong host có hỗ trợ UI; web Film Studio hiển thị danh sách bản nháp và hành động duyệt.
- MCP tool gửi plan có cấu trúc và metadata ảnh; bytes ảnh vẫn cần đường upload có chủ đích. `PENDING_BINARY` không phải một asset đã duyệt.
- Form Mock trong web sinh dữ liệu mẫu để kiểm tra quy trình, không gọi mô hình AI. Không cấu hình `OPENAI_API_KEY` cho hướng MCP này.
