# Deploy Film Studio bằng Jenkins trên cùng server

Jenkins chạy `pnpm check` và bộ kiểm thử tích hợp, sau đó dùng image Docker vừa kiểm thử để deploy nhánh `main` bằng Docker Compose trên **chính server chạy Jenkins executor**. Không cần SSH, host credential hoặc Docker registry.

## Jenkins credential duy nhất

Tạo credential có ID **`filmstudio-prod-env`**, kind **Secret file**. Nội dung là file `.env` production. Pipeline dùng Jenkins `withCredentials` để đọc file, sao chép tới `~/film-studio/.env` của tài khoản chạy executor với quyền `0600`, rồi triển khai. File này không được commit vào Git.

Nội dung tối thiểu:

```dotenv
JWT_SECRET=<chuoi-ngau-nhien-toi-thieu-32-ky-tu>
POSTGRES_PASSWORD=<chuoi-chu-so-gach-duoi-hoac-gach-ngang>
S3_SECRET_KEY=<chuoi-ngau-nhien-toi-thieu-8-ky-tu>
FRONTEND_URL=https://film.example.com
```

`POSTGRES_PASSWORD` chỉ dùng chữ ASCII, số, `_` và `-` vì Compose ghép nó vào URL PostgreSQL. `DATABASE_URL` trong `.env` local không thay thế được biến này vì nó có thể trỏ tới `localhost` và mật khẩu development. Không đặt dấu nháy quanh giá trị. Có thể thêm `S3_ACCESS_KEY`, `S3_BUCKET`, `FILM_WEB_HOST_PORT` (mặc định `47180`) và các biến ứng dụng như API key. Các tên `FILM_JWT_SECRET`, `FILM_POSTGRES_PASSWORD`, `FILM_S3_SECRET_KEY`, `FILM_FRONTEND_URL`, `FILM_S3_ACCESS_KEY`, `FILM_S3_BUCKET` vẫn được chấp nhận để tương thích với bản cấu hình trước. Giữ ổn định mật khẩu PostgreSQL và MinIO sau lần deploy đầu vì dữ liệu nằm trong Docker volumes. `FRONTEND_URL` phải là origin thực tế người dùng mở trên trình duyệt, không có dấu `/` cuối.

File `.env` local hiện tại chưa có `POSTGRES_PASSWORD` và `FRONTEND_URL` trỏ tới `localhost`; hãy tạo Secret File production riêng với giá trị thật trên server. Pipeline sẽ báo tên biến thiếu trước khi gọi Docker Compose.

Pipeline ép `ENABLE_PAID_PROVIDERS=false` và `MCP_LOCAL_DEV=false`; việc cung cấp API key trong `.env` không tự bật các cuộc gọi tính phí. Không dùng `.env.example` làm production secret.

## Điều kiện trên server

- Jenkins executor chạy trên đúng server web, có Docker Engine và Compose plugin hỗ trợ YAML `!reset`/`!override` (Compose 2.24 trở lên). Nếu Jenkins có nhiều agent, gán job vào node trên server web; `agent any` sẽ không tự đảm bảo điều này.
- Tài khoản chạy Jenkins executor dùng được `docker info` và `docker compose version` mà không cần `sudo`. Home directory của tài khoản này có đủ chỗ lưu image, cấu hình và Docker volumes.
- Server có reverse proxy HTTPS chuyển tới `127.0.0.1:47180`. Ví dụ Caddy: `film.example.com { reverse_proxy 127.0.0.1:47180 }`. API, PostgreSQL, Redis và MinIO chỉ nằm trong mạng Compose.
- Jenkins job checkout repo này từ `main` và có quyền dùng credential `filmstudio-prod-env`.

Sau khi tạo credential, chạy **Build Now** cho nhánh `main`. Compose project production cố định là `filmstudio-prod`; file cấu hình nằm ở `~/film-studio` của tài khoản chạy Jenkins executor. Job có thể chạy bằng Jenkins controller hoặc agent, miễn là executor và Docker daemon dùng chung server.

## Kiểm tra và khôi phục

Khi build thành công, Jenkins in tag dạng `film-studio:git-<sha>-<build>` và trạng thái container. Trên server, dưới cùng tài khoản chạy Jenkins executor:

```bash
cd ~/film-studio
cat .release-tag
FILM_DEPLOY_IMAGE_TAG="$(cat .release-tag)" docker compose -p filmstudio-prod --env-file .env -f docker-compose.yml -f compose.production.yml --profile app ps
curl -I http://127.0.0.1:47180/
```

Nếu health check thất bại, pipeline tự khôi phục image, Compose và `.env` của lần deploy thành công gần nhất rồi báo build thất bại. Thư mục `~/film-studio/.previous` giữ cấu hình trước đó. Với lần deploy đầu thất bại, các container ứng dụng sẽ dừng. Không xóa Docker volumes khi deploy hoặc rollback.

Sao lưu volumes trước khi cập nhật schema. Rollback image không tự đảo ngược migration cơ sở dữ liệu. Không chạy `docker compose down --volumes` trên production.
