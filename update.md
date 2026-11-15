- token còn lại sẽ nằm thêm ở trên thanh header cho user dễ xem, và có nút mua thêm token.
- thông báo noti qua discord, discord chính chỉ thông báo cho admin biết về user nạp tiền thôi, và nên cho thêm tên user và email user, còn thông báo khác của riêng user thì nếu user có điền noti thì nó sẽ gửi sang đó.
- ở danh sách sinh viên tôi muốn có chức năng xem chi tiết các dự án của 1 user.
- admin có quyền cấp thêm token, hoặc thu hồi token 1 user nếu muốn.

## Trạng thái triển khai

- [x] Hiển thị số dư token và nút mua thêm trên header.
- [x] Discord quản trị chỉ nhận thông báo nạp tiền, kèm tên và email người nạp; thông báo tác vụ gửi tới webhook cá nhân nếu người dùng cấu hình.
- [x] Admin xem và mở chi tiết các dự án do người dùng tạo hoặc thuộc workspace của họ.
- [x] Admin cấp hoặc thu hồi token có ghi lịch sử và kiểm tra số dư.
