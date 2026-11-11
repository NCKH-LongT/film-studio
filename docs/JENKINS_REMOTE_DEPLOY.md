# Deploy Film Studio từ Jenkins lên server

Pipeline chạy `pnpm check` và bộ kiểm thử tích hợp trên Jenkins agent trước khi deploy. Chỉ build từ nhánh `main` mới chạy bước deploy. Jenkins chuyển image Docker đã kiểm thử qua SSH; server lưu Compose và `.env` tại `~/film-studio`, rồi chạy PostgreSQL, Redis, MinIO, API, web và ba worker. Không cần Docker registry.

## Credentials cần tạo trong Jenkins

Tạo bốn credentials trong phạm vi job/pipeline và dùng **đúng ID** sau:

| ID | Jenkins kind | Nội dung |
| --- | --- | --- |
| `filmstudio-deploy-ssh-key` | **SSH Username with private key** | Username của tài khoản deploy trên server và private key tương ứng. Public key nằm trong `~/.ssh/authorized_keys` của tài khoản đó. |
| `filmstudio-deploy-host` | **Secret text** | DNS name hoặc IPv4 của server, không có `ssh://`, cổng hay username. |
| `filmstudio-deploy-known-hosts` | **Secret file** | File `known_hosts` chứa host key đã xác minh của server. |
| `filmstudio-prod-env` | **Secret file** | File `.env` production theo mẫu bên dưới. |

Nếu SSH không chạy trên cổng 22, đặt biến môi trường `FILM_DEPLOY_SSH_PORT` ở job Jenkins. Tên credential không đổi. Jenkins không in private key hoặc nội dung `.env` trong log.

Lấy host key bằng `ssh-keyscan -p 22 <host>` rồi **đối chiếu fingerprint với server qua kênh tin cậy** trước khi lưu file `known_hosts`. Nếu dùng cổng khác, dòng trong `known_hosts` phải ghi `[host]:port`.

## File `.env` production

Tạo file UTF-8 với các dòng tối thiểu sau và tải lên credential `filmstudio-prod-env`:

```dotenv
FILM_JWT_SECRET=<chuoi-ngau-nhien-toi-thieu-32-ky-tu>
FILM_POSTGRES_PASSWORD=<chuoi-chu-so-gach-duoi-hoac-gach-ngang>
FILM_S3_SECRET_KEY=<chuoi-ngau-nhien-toi-thieu-8-ky-tu>
FILM_FRONTEND_URL=https://film.example.com
```

`FILM_POSTGRES_PASSWORD` chỉ dùng chữ ASCII, số, `_` và `-` vì Compose ghép nó vào URL PostgreSQL. Không đặt dấu nháy quanh giá trị. Có thể thêm `FILM_S3_ACCESS_KEY`, `FILM_S3_BUCKET`, `FILM_WEB_HOST_PORT` (mặc định `47180`) và các biến ứng dụng như API key. Giữ ổn định mật khẩu PostgreSQL và MinIO sau lần deploy đầu vì dữ liệu nằm trong Docker volumes. `FILM_FRONTEND_URL` phải là origin thực tế người dùng mở trên trình duyệt, không có dấu `/` cuối.

Pipeline ép `ENABLE_PAID_PROVIDERS=false` và `MCP_LOCAL_DEV=false`; việc cung cấp API key trong `.env` không tự bật các cuộc gọi tính phí. Không tải `.env` production lên Git hoặc dùng `.env.example` làm production secret.

## Chuẩn bị server

- Linux có Docker Engine và Compose plugin hỗ trợ YAML `!reset`/`!override` (Compose 2.24 trở lên), có thể kéo image nền từ registry.
- Tài khoản deploy SSH chạy được `docker info` và `docker compose version` mà không cần `sudo`; home directory của tài khoản đó còn chỗ cho image và volumes.
- Jenkins agent có Docker, SSH, SCP, gzip, Node 22 và Corepack/pnpm. Jenkins agent và server cùng kiến trúc image (`amd64` hoặc `arm64`).
- Server có reverse proxy HTTPS chuyển tới `127.0.0.1:47180`. Ví dụ Caddy: `film.example.com { reverse_proxy 127.0.0.1:47180 }`. API, PostgreSQL, Redis và MinIO chỉ nằm trong mạng Compose, không mở cổng ra host.
- Sao lưu volumes trước khi cập nhật schema hoặc thay đổi mật khẩu. Script rollback khôi phục image và Compose trước đó; migration cơ sở dữ liệu không được tự đảo ngược.

Job Jenkins phải checkout repo này từ `main`, có quyền dùng bốn credentials và tự chạy khi có commit mới hoặc được bấm **Build Now**. Bản deploy nằm ở `~/film-studio` của SSH user, Compose project cố định là `filmstudio-prod`.

## Kiểm tra và khôi phục

Khi build thành công, Jenkins in tag dạng `film-studio:git-<sha>-<build>` và trạng thái container. Trên server:

```bash
cd ~/film-studio
cat .release-tag
FILM_DEPLOY_IMAGE_TAG="$(cat .release-tag)" docker compose -p filmstudio-prod --env-file .env -f docker-compose.yml -f compose.production.yml --profile app ps
curl -I http://127.0.0.1:47180/
```

Nếu health check thất bại, pipeline tự khôi phục image, Compose và `.env` của lần deploy thành công gần nhất, rồi báo build thất bại. Thư mục `~/film-studio/.previous` giữ cấu hình trước đó để kiểm tra. Với lần deploy đầu thất bại, các container ứng dụng sẽ dừng để tránh chạy bản lỗi. Không xóa Docker volumes khi deploy hoặc rollback.

Nếu cần rollback thủ công sau một build thành công, tạo một build mới từ commit cũ hoặc dùng snapshot/backup dữ liệu đã kiểm tra. Không chạy `docker compose down --volumes` trên production.
