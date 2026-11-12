# Tài khoản admin và user

Sau migration `20261112190000_system_roles`, tài khoản hiện có `truonglongkt2021@gmail.com` nhận role hệ thống `ADMIN`. Mọi tài khoản khác nhận `USER`. Role hệ thống dùng cho quản lý tài khoản; quyền với project vẫn do `WorkspaceMember` quyết định.

## Khởi tạo và đăng nhập

Đăng ký công khai `/v1/auth/register` đã đóng và nút đăng ký trên Web đã ẩn. Nếu email admin đã tồn tại, chạy migration là đủ; đăng nhập bằng mật khẩu hiện tại. Nếu chưa tồn tại, tạo một lần sau migration:

```bash
# Chạy tại repo hoặc trong container API, dùng mật khẩu nhập tại terminal.
read -rsp 'Mật khẩu admin ban đầu: ' BOOTSTRAP_ADMIN_PASSWORD; echo
export BOOTSTRAP_ADMIN_PASSWORD
pnpm --filter @film/api build
pnpm db:bootstrap-admin
unset BOOTSTRAP_ADMIN_PASSWORD
```

Trên server Compose, chạy `docker compose -p filmstudio-prod -f docker-compose.yml -f compose.production.yml exec -T -e BOOTSTRAP_ADMIN_PASSWORD api node apps/api/dist/bootstrap-admin.js` sau khi nhập và export biến như ví dụ trên. Không ghi mật khẩu vào Git hay log CI. Nếu tài khoản đã tồn tại, lệnh chỉ xác nhận role ADMIN và không cần biến mật khẩu.

## Quản lý trên Web

Admin đăng nhập và mở **Dashboard → Quản lý tài khoản**. Form tạo tài khoản chọn role `USER` hoặc `ADMIN` và:

- Chọn workspace mình sở hữu để cấp quyền `EDITOR` cho tài khoản mới; hoặc
- Tạo workspace riêng, tài khoản mới là `OWNER` của workspace đó.

Admin có thể đổi role hệ thống trong danh sách. Không thể hạ quyền tài khoản admin đang đăng nhập hoặc email quản trị chính. Người dùng thường không thấy bảng này và API trả 403 nếu họ gọi trực tiếp.

API: `GET /v1/admin/users`, `POST /v1/admin/users`, `PATCH /v1/admin/users/:id/role`. API không trả mật khẩu hay token của tài khoản được tạo. Gửi mật khẩu ban đầu cho người dùng qua kênh riêng; hiện chưa có luồng tự đổi mật khẩu, nên đặt mật khẩu dài và riêng cho từng người.

Các script E2E tạo fixture trực tiếp trong PostgreSQL local qua `tests/test-account-fixture.mjs`; helper từ chối API/database ngoài máy local. Đây là dữ liệu kiểm thử, không mở lại route đăng ký công khai.

## AI Studio

Sau khi ảnh ứng viên hoặc album hoàn tất được chuyển vào Review Inbox, job ảnh chuyển sang `REVIEW` và biến khỏi tab **Chờ duyệt** của AI Studio. Màn hình giữ nguyên tại AI Studio; số mục chờ ở Review Inbox được cập nhật. Job vẫn còn trong dữ liệu tác vụ để đối chiếu lịch sử và ảnh vẫn phải được duyệt ở Review Inbox trước khi thành phiên bản asset.
