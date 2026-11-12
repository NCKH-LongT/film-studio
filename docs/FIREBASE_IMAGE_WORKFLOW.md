# Ảnh tạo từ ChatGPT Work, Firebase Storage và nhập ảnh từ Drive

## Cấu hình Firebase

Tạo Firebase project và Cloud Storage bucket. Dùng **đúng tên bucket** Firebase hiển thị (có thể là `PROJECT_ID.firebasestorage.app` hoặc tên bucket khác). Tạo service account ở Firebase Console → Project settings → Service accounts → Generate new private key. Tài khoản này chỉ nằm trên server; không dùng Firebase web config hoặc `NEXT_PUBLIC_*` cho quyền ghi ảnh. Xem [hướng dẫn Firebase Admin SDK](https://firebase.google.com/docs/admin/setup) và [Cloud Storage Admin](https://firebase.google.com/docs/storage/admin/start).

Chuyển tệp JSON khóa thành một dòng base64 trên máy tin cậy:

```bash
base64 -w0 /duong-dan/service-account.json
```

Thêm **hai dòng** sau vào Secret File `.env` đã dùng cho Jenkins (`filmstudio-prod-env`), không tạo credential Jenkins mới:

```dotenv
FIREBASE_STORAGE_BUCKET=PROJECT_ID.firebasestorage.app
FIREBASE_SERVICE_ACCOUNT_JSON_BASE64=BASE64_CUA_JSON
```

Sau đó chạy lại pipeline. Không commit file JSON hoặc `.env`. Bucket nên để private; Film Studio đọc ảnh đã duyệt qua API có kiểm tra quyền. Khi chưa cấu hình `FIREBASE_STORAGE_BUCKET`, ảnh vẫn lưu vào MinIO và `firebasePath` là `null`; tool sẽ không xác nhận đã lưu Firebase.

## Cấu trúc trong bucket

Mỗi project dùng ID ổn định của Film Studio, không dùng tên phim có thể đổi. Ví dụ:

```text
projects/<projectId>/
├── Character/<logicalId>/<sha-prefix>/<ten-anh>.png
├── Props/<logicalId>/<sha-prefix>/<ten-anh>.png
├── BackgroundScene/<logicalId>/<sha-prefix>/<ten-anh>.png
├── image-prompt-catalog.txt
├── asset-<importItemId>.json
├── prompt-<importItemId>.md
├── asset-job-<generationJobId>.json
└── prompt-job-<generationJobId>.md
```

Các tệp JSON/Markdown ở **gốc dự án**, cùng cấp với ba thư mục ảnh. JSON ghi mã C/P/B/F, tên, mô tả, prompt, checksum và đường dẫn trong Firebase. `image-prompt-catalog.txt` là bản catalog đã lưu trong AI Studio. `Character` chứa mã C; `Props` chứa P; `BackgroundScene` chứa B, F và các ảnh bối cảnh/cảnh. Ảnh nháp trong Work hoặc ảnh AI Studio vẫn được lưu ở MinIO để Review Inbox, preview và các worker hiện tại hoạt động; Firebase là bản lưu có cấu trúc thêm. Xóa project từ Dashboard xóa cả prefix Firebase khi bucket được cấu hình.

## ChatGPT Work → Film Studio

1. Trong Work, chọn plugin Film Studio và tìm đúng dự án bằng `film_find_projects`.
2. Gọi `film_get_image_prompt_catalog` hoặc `film_compose_image_prompt` để lấy mã và prompt chuẩn. Catalog C/P/B/F phải được lưu trong AI Studio trước khi gửi ảnh.
3. Tạo ảnh PNG. Đưa **tệp PNG thật** vào cuộc trò chuyện dưới dạng tệp đính kèm mà plugin truy cập được. Gọi `film_upload_generated_image` với `projectId`, `catalogCode`, `variant` (nếu có), `prompt`, `description`, `file`. Tool dùng cơ chế file parameter của ChatGPT; `file` phải là đối tượng tệp do ChatGPT cấp, gồm `download_url` và `file_id`, không phải một URL Drive hay đoạn văn mô tả ảnh.
4. Chỉ xác nhận lưu Firebase khi tool trả `mediaState=READY` và `firebasePath` khác `null`. Dùng `film_get_import_status` xem `batchId`; vào Film Studio Web → Review Inbox để duyệt. Khi duyệt, ảnh thành AssetVersion và được gắn tới scene có cùng mã và tên tệp tham chiếu. Shot cần có `Refs` đúng tên; ảnh first/last frame vẫn chọn tại shot.

ChatGPT Work có thể chỉ hiển thị ảnh trong câu trả lời mà không cấp ảnh đó dưới dạng tệp cho tool. Khi đó hãy **tải PNG về rồi đính kèm lại** cho Work, hoặc dùng form nhập thư mục trên Web. Không báo đã upload khi chưa có kết quả tool. Cơ chế file parameter và các trường `download_url`/`file_id` được mô tả trong [tài liệu plugin chính thức](https://developers.openai.com/plugins/reference#file-apis).

Prompt ngắn để dùng trong Work:

> Tìm dự án của tôi trong Film Studio. Đọc catalog C/P/B/F, chọn đúng mã cho ảnh tôi đính kèm, rồi gọi `film_upload_generated_image` với PNG thật, prompt và mô tả. Báo `batchId`, `itemId`, `firebasePath` và trạng thái chờ duyệt. Nếu không nhận được tệp cho tool, nói rõ và hướng dẫn tôi đính kèm PNG; không tạo metadata giả.

Sau khi deploy tool mới, mở cài đặt plugin trong ChatGPT Work, **Refresh** danh sách công cụ, lưu cấu hình rồi bắt đầu phiên Work mới.

## Tải ảnh từ Drive về và nhập qua Web

Trên máy tính có thể tải ảnh bằng trình duyệt ngay cả khi IP server bị Google chặn ở `files.get?alt=media`:

1. Mở [thư mục Drive của bộ ảnh](https://drive.google.com/drive/folders/1qzz1NbsePBfXoTtqoxTCvSOBoFjwIjki). Bấm phải thư mục gốc → **Download**. Google thường đóng gói thành ZIP; nếu có nhiều ZIP, giải nén chúng vào **cùng một thư mục gốc** và giữ nguyên các thư mục con. Xem [hướng dẫn tải tệp của Google](https://support.google.com/drive/answer/2423534?hl=en).
2. Kiểm tra trên máy có ảnh PNG trong các thư mục bộ ảnh. Giữ tên thư mục trùng mục catalog C/P/B/F hoặc tên rút gọn trước dấu phẩy; giữ tên tệp dạng `<tên mục>.png`, `<tên mục>__B.png`, `<tên mục>__B__v02.png`. Không đổi tên hàng loạt nếu chưa đối chiếu prompt và `Refs` của shot.
3. Vào `https://ai-film.tiemnet.fun/` → đúng project → **AI Studio** và nạp bộ prompt ảnh C/P/B/F nếu chưa có.
4. Vào **Review Inbox → Tải thư mục / tệp → Nhập thư mục ảnh đã tải từ Drive**. Chọn thư mục **đã giải nén**, không chọn tệp ZIP. Dùng Chrome/Edge hoặc trình duyệt hỗ trợ chọn thư mục. Web gửi từng ảnh có đường dẫn tương đối, báo tiến độ và danh sách ảnh sai tên/không khớp catalog. Chọn lại cùng thư mục để thử lại; ảnh đã nhận được giữ nguyên.
5. Vào **Chờ duyệt**, kiểm tra ảnh và thuộc tính, duyệt theo batch hoặc từng ảnh. Vào **Assets** và **Script Studio** kiểm tra ảnh đã gắn vào scene/shot. Những ảnh không có mã hoặc `Refs` đúng phải chỉnh catalog/kịch bản rồi nhập lại.

Form **Import export package** cũ dành cho ZIP có `manifests/export-manifest.json`; ZIP tải trực tiếp từ Drive **không** có manifest này, nên phải giải nén và dùng form chọn thư mục mới.

Giới hạn mỗi ảnh là `MAX_UPLOAD_MB` (mặc định 50 MB). Chỉ nhận PNG/JPEG/WebP; nội dung ảnh được kiểm tra bằng chữ ký file và checksum. Mỗi ảnh vào Review Inbox trước khi thành asset được duyệt.
