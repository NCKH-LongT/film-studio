# Token, PayOS, Discord và Cloudflare Turnstile

## Cập nhật database

Chạy `corepack pnpm db:generate` và `corepack pnpm db:migrate` trước khi khởi động phiên bản mới. Hai migration `20261115130000_token_wallet` và `20261115133000_metered_tokens` thêm ví, sổ giao dịch, đơn PayOS, cấu hình giá, thông báo và thống kê usage vào job. Số dư của tài khoản hiện có bắt đầu bằng 0; admin dùng không giới hạn.

## Cấu hình

Đặt trong Jenkins file credential `.env` (không commit khóa):

```dotenv
PAYOS_CLIENT_ID=
PAYOS_API_KEY=
PAYOS_CHECKSUM_KEY=
DISCORD_ADMIN_WEBHOOK_URL=
CAPTCHA_ENABLED=false
TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=
```

Trong PayOS, cấu hình webhook URL `https://ai-film.tiemnet.fun/api/payments/payos/webhook`. URL thanh toán trả về và URL hủy dùng `FRONTEND_URL`; trên production phải đặt `FRONTEND_URL=https://ai-film.tiemnet.fun`. Webhook xác thực chữ ký HMAC, so khớp đơn hàng và số tiền, rồi cộng token một lần duy nhất. PayOS có thể gửi một giao dịch mẫu `orderCode=123`, `amount=3000` khi xác nhận webhook; hệ thống trả thành công nhưng không cộng token cho giao dịch mẫu đó. Không dùng redirect trình duyệt làm bằng chứng thanh toán. Kiểm thử tự động dùng response giả lập và chữ ký thử nghiệm, không gọi API có phí.

Sau khi PayOS chuyển về web, tab **Thanh toán** tự đối soát mã đơn trên server với API PayOS, tải lại số dư và lịch sử. Nếu webhook đến chậm, web thử lại trong khoảng 30 giây. Với đơn cũ còn `PENDING`, người dùng bấm **Kiểm tra lại**; server chỉ cộng token khi PayOS trả `PAID`, đúng mã đơn, đúng số tiền và đã nhận đủ tiền. Webhook và bước đối soát dùng cùng một giao dịch idempotent nên không cộng hai lần. Nếu trạng thái vẫn chờ, kiểm tra webhook URL đã lưu trong kênh PayOS, log của container `web`/`api` và khả năng truy cập `https://ai-film.tiemnet.fun/api/payments/payos/webhook` từ bên ngoài.

Trong Cloudflare Turnstile, tạo site key và secret key cho hostname `ai-film.tiemnet.fun`. Đặt cả hai khóa và `CAPTCHA_ENABLED=true` trong Jenkins file credential `.env`, rồi deploy lại để API, Web và MCP container cùng nhận cấu hình. Form web và form OAuth MCP đều yêu cầu Turnstile. Khi kết nối MCP bằng phiên web hoặc email/mật khẩu, người dùng hoàn tất CAPTCHA trước khi bấm cho phép; API xác minh token bằng Siteverify, kiểm tra hostname và kiểm tra action `mcp_oauth` cho nhánh phiên web. Token CAPTCHA chỉ dùng được một lần; nếu hết hạn hoặc xác minh thất bại, tải lại form và thử tiếp. Nếu mới có một phần khóa, giữ `CAPTCHA_ENABLED=false` đến khi cấu hình đủ, nếu không đăng nhập sẽ bị chặn.

`DISCORD_ADMIN_WEBHOOK_URL` là webhook kênh quản trị. Người dùng có thể đặt webhook riêng ở **Hồ sơ & token**; URL được mã hóa trong database và không trả lại qua API. Hệ thống gửi thông báo cho admin khi có tài khoản mới hoặc PayOS cộng token, và gửi cho admin cùng người dùng khi job tạo nội dung hoặc render hoàn tất/thất bại. Thông báo nằm trong database để thử lại tối đa 5 lần. Không gửi URL webhook hoặc khóa vào nội dung thông báo.

Trong **Hồ sơ & token → Quản trị**, admin bấm **Gửi tin nhắn thử** để kiểm tra webhook từ container API tới Discord. Trong **Tổng quan**, người dùng đã lưu webhook cá nhân có nút **Thử Discord**. API trả lỗi cụ thể nếu chưa có URL hợp lệ hoặc Discord từ chối request. Thông báo thanh toán chỉ được xếp hàng sau khi đơn được ghi nhận `PAID`; bước đối soát cũng xếp hàng thông báo nếu webhook PayOS bị lỡ.

## Giá và cách trừ token

Admin mở **Hồ sơ & token → Quản trị token**, đặt VND cho 1.000 token, token cho mỗi ảnh Seedream, token cho mỗi giây Seedance. Giá 0 nghĩa là chưa thu token cho loại đó. User mua bội số 1.000 token qua PayOS. Token Film Studio là đơn vị ví nội bộ; `providerUsage` trong chi tiết job là số liệu provider trả về nếu có, không phải số token ví.

Admin có thể mở **Hồ sơ & token → Cấp token cho người dùng**, chọn tài khoản USER, nhập 1 đến 10 triệu token và ghi chú rồi bấm **Cấp token**. Số dư tăng ngay, người nhận thấy dòng `ADMIN_GRANT` trong lịch sử giao dịch, còn admin thấy danh sách các lần cấp gần đây. API `POST /v1/admin/users/:id/tokens` chỉ cho ADMIN gọi; mỗi lần gửi có `requestId` UUID để thử lại sau lỗi mạng mà không cộng hai lần. Chức năng này cấp token nội bộ, không tạo đơn PayOS.

- Ảnh Seedream đơn lẻ: trừ khi nhận job, hoàn nếu job lỗi trước khi tạo ảnh thành công.
- Bộ ảnh Seedream: mỗi ảnh con được trừ ngay trước khi gọi provider; ảnh lỗi được hoàn, ảnh đã tạo thành công giữ nguyên phí. Chạy lại album chỉ tạo và tính phí các ảnh chưa thành công.
- Video Seedance: trừ theo thời lượng trước khi đưa vào hàng đợi. Nếu lỗi trước khi provider cấp task ID, hoàn token. Nếu đã có task ID, giữ khoản token để người dùng tiếp tục theo dõi cùng task, tránh tạo yêu cầu mới và trừ lặp.
- Admin không bị trừ ví và không bị giới hạn số lượt model/giây video.

Giá token nội bộ **không thay thế phí của nhà cung cấp**. Nếu user cấu hình API key riêng, provider vẫn có thể tính phí trên tài khoản đó. Job chỉ gửi đi khi người dùng xác nhận dùng provider có phí như trước.

## Xem thông tin

**Hồ sơ & token** hiển thị số dư, giao dịch gần đây, đơn PayOS, thống kê Seedream/Seedance và usage của từng job. `meteredTokens` là mức dùng theo giá admin đặt, kể cả admin miễn phí; `billedTokens` là số thực sự trừ ví. Admin xem tổng hợp số dư và giao dịch của các user. Trong **Tác vụ**, chi tiết video ghi phim, tập, cảnh, shot, hai số token này và usage provider (nếu có). Admin có quyền đọc dự án/video của user trên dashboard; thao tác sửa vẫn cần quyền trong workspace.

## Kiểm thử local

```bash
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm --filter @film/api build
corepack pnpm test:billing
corepack pnpm test
corepack pnpm typecheck
corepack pnpm build
```

`test:billing` tạo user/đơn tạm trong PostgreSQL local rồi tự xóa, giả lập PayOS và kiểm tra trừ/hoàn, admin miễn phí, cấp token và thử lại không cộng trùng, chữ ký, số tiền, webhook lặp, đối soát đơn và gửi thử Discord. Nó không gọi PayOS hoặc Discord thật.

Tài liệu đối chiếu: [PayOS API](https://payos.vn/docs/api/), [chữ ký webhook PayOS](https://payos.vn/docs/tich-hop-webhook/kiem-tra-du-lieu-voi-signature/), [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [Discord webhooks](https://discord.com/safety/using-webhooks-and-embeds).
