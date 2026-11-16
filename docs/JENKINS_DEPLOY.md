# Deploy Film Studio bằng Jenkins trên cùng server

Jenkins checkout `main`, chạy unit test, typecheck, build, build Docker image rồi deploy bằng Docker Compose trên **chính server chạy Jenkins executor**. Các bài tích hợp chuyên sâu có thể chạy riêng bằng các lệnh `pnpm test:*` trong README. Không cần SSH, host credential hoặc Docker registry.

## Jenkins credential duy nhất

Tạo credential có ID **`filmstudio-prod-env`**, kind **Secret file**. Nội dung là file `.env` production. Pipeline dùng Jenkins `withCredentials` để đọc file, sao chép tới `~/film-studio/.env` của tài khoản chạy executor với quyền `0600`, rồi triển khai. File này không được commit vào Git.

Nội dung tối thiểu:

```dotenv
JWT_SECRET=<chuoi-ngau-nhien-toi-thieu-32-ky-tu>
S3_SECRET_KEY=<chuoi-ngau-nhien-toi-thieu-8-ky-tu>
FRONTEND_URL=https://film.example.com
```

Chỉ cần một Secret File `.env`. Nếu có `POSTGRES_PASSWORD` hoặc `FILM_POSTGRES_PASSWORD`, pipeline dùng giá trị đó. Nếu thiếu, nó dùng mật khẩu trong file deploy trước đó; với lần đầu, nó thử lấy từ `DATABASE_URL`. Mật khẩu development (`film_dev_only` hoặc `film`), giá trị không an toàn cho URL hoặc giá trị không có sẽ được thay bằng mật khẩu ngẫu nhiên và lưu trong `~/film-studio/.env` với quyền `0600`. Giá trị này được tái sử dụng cho các lần deploy tiếp theo. Nếu đặt mật khẩu thủ công, chỉ dùng chữ ASCII, số, `_` và `-`. Không đặt dấu nháy quanh giá trị. Có thể thêm `S3_ACCESS_KEY`, `S3_BUCKET`, `FILM_WEB_HOST_PORT` (mặc định `47180`) và các biến ứng dụng như API key. Các tên `FILM_JWT_SECRET`, `FILM_POSTGRES_PASSWORD`, `FILM_S3_SECRET_KEY`, `FILM_FRONTEND_URL`, `FILM_S3_ACCESS_KEY`, `FILM_S3_BUCKET` vẫn được chấp nhận để tương thích với bản cấu hình trước. Giữ ổn định mật khẩu PostgreSQL và MinIO sau lần deploy đầu vì dữ liệu nằm trong Docker volumes. `FRONTEND_URL` phải là origin HTTPS thực tế người dùng mở trên trình duyệt, không có dấu `/` cuối. Pipeline từ chối localhost và URL không hợp lệ trước khi triển khai; giá trị trong Secret File được ưu tiên hơn biến cùng tên có sẵn ở môi trường Jenkins.

File `.env` local có thể dùng làm mẫu cho Secret File, nhưng hãy đặt `FRONTEND_URL` thành địa chỉ web thật và thay các secret development. Có thể kiểm tra file trước khi deploy bằng `FILM_PROD_ENV_FILE=/path/to/production.env bash scripts/deploy-local.sh --check`; lệnh này chỉ kiểm tra cấu hình trong thư mục tạm, không khởi động container.

### Firebase Admin SDK trên production

Pipeline hiện dùng **một** Jenkins Secret File `filmstudio-prod-env`. API nhận `FIREBASE_STORAGE_BUCKET` và `FIREBASE_SERVICE_ACCOUNT_JSON_BASE64` từ `.env` này rồi khởi tạo Firebase Admin SDK. Jenkins chép `.env` tới `~/film-studio/.env` với quyền `0600`; không cần chép JSON gốc vào image/container hoặc tạo credential thứ hai. Bucket là tên trong Firebase Console → Storage, không có tiền tố `gs://`. Tệp JSON service account phải giữ ngoài Git.

Trên máy có JSON, lấy **bản `.env` production đang dùng trong Jenkins** làm tệp đầu vào (không dùng nhầm `.env` development). Đặt `FIREBASE_STORAGE_BUCKET=...` trong tệp đó, rồi tạo bản mới mà không in khóa ra terminal:

```bash
python3 - /path/to/current-production.env \
  /path/to/ai-film-34f74-firebase-adminsdk-fbsvc-a6f4291b97.json \
  /path/to/production-with-firebase.env <<'PY'
import base64, json, os, sys
from pathlib import Path
source, key, output = map(Path, sys.argv[1:4])
account = json.loads(key.read_text())
if account.get('type') != 'service_account' or not account.get('private_key'):
    raise SystemExit('JSON không phải service account hợp lệ')
lines = source.read_text().splitlines()
if not any(line.startswith('FIREBASE_STORAGE_BUCKET=') and line.split('=', 1)[1] for line in lines):
    raise SystemExit('Cần FIREBASE_STORAGE_BUCKET trong production .env')
lines = [line for line in lines if not line.startswith('FIREBASE_SERVICE_ACCOUNT_JSON_BASE64=')]
lines.append('FIREBASE_SERVICE_ACCOUNT_JSON_BASE64=' + base64.b64encode(key.read_bytes()).decode('ascii'))
fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w') as file:
    file.write('\n'.join(lines) + '\n')
print('Đã tạo tệp production mới, quyền 0600:', output)
PY
```

Trong Jenkins, cập nhật Secret File credential **cùng ID `filmstudio-prod-env`** bằng `production-with-firebase.env`, chạy Build Now. Stage **Validate production config** kiểm tra cặp bucket/key và định dạng JSON trước khi khởi động container. Sau deploy, kiểm tra mà không in khóa: `docker exec filmstudio-prod-api-1 node -e 'console.log({bucket:process.env.FIREBASE_STORAGE_BUCKET,keyLoaded:!!process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64})'`. Ảnh đã nhập trước khi bật Firebase vẫn ở MinIO; cấu hình credential chỉ tác động đến các lượt tải ảnh mới.

Pipeline ép `ENABLE_PAID_PROVIDERS=false` và `MCP_LOCAL_DEV=false`; gateway MCP OAuth dùng `FRONTEND_URL` làm HTTPS issuer, Redis đang có và tài khoản Film Studio, không cần credential OAuth mới. Việc cung cấp API key trong `.env` không tự bật các cuộc gọi tính phí. Không dùng `.env.example` làm production secret.

## Điều kiện trên server

- Jenkins executor chạy trên đúng server web, có Docker Engine và Compose plugin hỗ trợ YAML `!reset`/`!override` (Compose 2.24 trở lên). Nếu Jenkins có nhiều agent, gán job vào node trên server web; `agent any` sẽ không tự đảm bảo điều này.
- Tài khoản chạy Jenkins executor dùng được `docker info` và `docker compose version` mà không cần `sudo`. Home directory của tài khoản này có đủ chỗ lưu image, cấu hình và Docker volumes.
- Server có reverse proxy HTTPS chuyển tới `127.0.0.1:47180`. Ví dụ Caddy: `film.example.com { reverse_proxy 127.0.0.1:47180 }`. API, PostgreSQL, Redis và MinIO chỉ nằm trong mạng Compose.
- Jenkins job checkout repo này từ `main` và có quyền dùng credential `filmstudio-prod-env`.

Sau khi tạo credential, chạy **Build Now** cho nhánh `main`. Compose project production cố định là `filmstudio-prod`; file cấu hình nằm ở `~/film-studio` của tài khoản chạy Jenkins executor. Job có thể chạy bằng Jenkins controller hoặc agent, miễn là executor và Docker daemon dùng chung server. Tên tool Node.js trong Jenkinsfile là `node22`, giống job đã chạy trong log.

Các stage triển khai hiện lên riêng trong Jenkins: **Prepare production config → Validate production config → Start data services → Verify database credentials → Migrate database → Start application → API health → Web health → Service status → Finalize release**. Credential chỉ được dùng ở stage Prepare. `compose.production.yml` chạy migration một lần trong stage Migrate; container API sau đó chỉ khởi động ứng dụng. Nếu stage nào thất bại, Jenkins lưu log container trước rồi gọi rollback trong post action. File `.pending-tag` trong thư mục deploy đánh dấu một lần triển khai chưa hoàn tất; lần chạy kế tiếp sẽ tự khôi phục nếu lần trước bị ngắt đột ngột.

Stage **Verify database credentials** phát hiện `P1000` trước khi migration. Bước này xác minh qua tên dịch vụ `postgres` và thử kết nối bằng chính container API; kết nối `127.0.0.1` trong container PostgreSQL có thể bỏ qua xác thực mật khẩu. PostgreSQL giữ mật khẩu được tạo khi volume khởi tạo, nên đổi `.env` không tự đổi mật khẩu trong database. Nếu chưa có release thành công và không có container ứng dụng production chạy, pipeline đồng bộ mật khẩu của role `film` qua socket nội bộ rồi xác minh lại đăng nhập qua mạng, giữ nguyên dữ liệu. Nếu đã có release thành công hoặc ứng dụng đang chạy, pipeline dừng và yêu cầu khôi phục mật khẩu đúng trong credential; nó không tự xoay mật khẩu trên hệ thống đang phục vụ.

## Nginx trên cùng server

Compose chỉ mở web trên loopback của host: `127.0.0.1:${FILM_WEB_HOST_PORT:-47180}`. Cổng `43180` chỉ là cổng **bên trong container**. Nếu Nginx được cài trực tiếp trên host, cấu hình upstream như sau (thay domain và đường dẫn chứng chỉ theo server):

```nginx
server {
    listen 443 ssl;
    server_name film.example.com;
    ssl_certificate /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:47180;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Nếu đặt `FILM_WEB_HOST_PORT` trong credential, đổi cổng của `proxy_pass` tương ứng. Nếu Nginx chạy trong container, `127.0.0.1` là chính container Nginx; cho Nginx vào cùng mạng Compose rồi dùng `proxy_pass http://web:43180;` thay vì địa chỉ loopback.

Với Nginx Proxy Manager trong container, cấu hình Proxy Host dùng **Scheme** `http`, **Forward Hostname/IP** `filmstudio-prod-web-1`, **Forward Port** `43180` sau khi cho Nginx vào mạng `filmstudio-prod_default`. Credential production phải đặt `FRONTEND_URL=https://<domain-thực-tế>` (hoặc `FILM_FRONTEND_URL`); web dùng origin này để kiểm tra các request POST sau reverse proxy. Nếu domain sai, đăng nhập và thao tác quản trị sẽ trả `403 Origin mismatch`.

Khi gặp 502/504, chạy trên host: `curl -I --max-time 5 http://127.0.0.1:47180/`, `docker ps --filter label=com.docker.compose.project=filmstudio-prod --format '{{.Names}} {{.Ports}}'`, `sudo nginx -t` và xem `error.log` của Nginx. Nếu `curl` trả `200` mà domain vẫn timeout, kiểm tra `proxy_pass` và vị trí chạy Nginx. Cảnh báo `next start` với `output: standalone` không phải nguyên nhân timeout; từ bản này web dùng chế độ build phù hợp với `next start`.

## Log Next.js: Server Reference ID không hợp lệ

Nếu log ghi `The Server Reference ID did not match the expected format. Received "y"`, request đã gửi mã Server Action sai định dạng. Có thể tái hiện bằng POST tới trang `/` với header `Next-Action: y`; đây không phải lỗi khởi động. Traffic quét tự động là một khả năng, nhưng cần đối chiếu thời gian, đường dẫn, phương thức và user-agent trong access log của reverse proxy để xác định nguồn. Không ghi cookie, token hoặc nội dung request vào log.

Film Studio hiện dùng các Route Handler `/api/*`, `/oauth/*`, `/mcp`; không có Server Action trong trang. `apps/web/src/proxy.ts` từ chối POST tới `/` và `/projects/:id/timeline` bằng HTTP 405 trước khi Next xử lý payload. GET/HEAD và các Route Handler vẫn hoạt động. Nếu sau này thêm Server Action hoặc form POST trực tiếp vào trang, phải cập nhật chính sách này cùng kiểm thử.

Sau khi pipeline triển khai bản sửa, kiểm tra trên server (đổi cổng nếu dùng `FILM_WEB_HOST_PORT` khác):

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:47180/
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Next-Action: y' -H 'Content-Type: text/plain' --data '[]' \
  http://127.0.0.1:47180/
docker logs --since 5m filmstudio-prod-web-1
```

Kết quả mong đợi lần lượt là `200`, `405`, không có stack trace Server Reference ID mới từ request thử. Log cũ vẫn còn trong container. Nếu thao tác thật trong trình duyệt bị hỏng, kiểm tra request bị lỗi trong Network và phiên bản image/JS đang phục vụ. [Tài liệu Next.js](https://nextjs.org/docs/messages/failed-to-find-server-action) phân biệt sai định dạng ID với ID hợp lệ nhưng không có trong bản build; thay encryption key không sửa được mã `y` sai định dạng.

## Kiểm tra và khôi phục

Khi build thành công, Jenkins in tag dạng `film-studio:git-<sha>-<build>` và trạng thái container. Trên server, dưới cùng tài khoản chạy Jenkins executor:

```bash
cd ~/film-studio
cat .release-tag
FILM_DEPLOY_IMAGE_TAG="$(cat .release-tag)" docker compose -p filmstudio-prod --env-file .env -f docker-compose.yml -f compose.production.yml --profile app ps
curl -I http://127.0.0.1:47180/
```

Nếu một stage triển khai thất bại, pipeline tự khôi phục image, Compose và `.env` của lần deploy thành công gần nhất rồi báo build thất bại. Thư mục `~/film-studio/.previous` giữ cấu hình trước đó. Với lần deploy đầu thất bại, các container ứng dụng sẽ dừng. Không xóa Docker volumes khi deploy hoặc rollback.

Sao lưu volumes trước khi cập nhật schema. Rollback image không tự đảo ngược migration cơ sở dữ liệu. Không chạy `docker compose down --volumes` trên production.
