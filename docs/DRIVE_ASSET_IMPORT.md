# Nhập bộ ảnh assets từ Google Drive

Nếu Google chặn tải bytes từ IP server, dùng luồng **tải thư mục về máy → giải nén → Review Inbox → Tải thư mục / tệp**. Hướng dẫn đầy đủ và Firebase Storage: [FIREBASE_IMAGE_WORKFLOW.md](FIREBASE_IMAGE_WORKFLOW.md).

## Chuẩn bị thư mục

Chia sẻ **thư mục gốc** ở chế độ **Anyone with the link / Viewer** và bảo đảm các thư mục, ảnh bên trong kế thừa quyền xem. Cấu trúc khuyến nghị:

```text
Film EP01/
├── Nhân vật/
│   └── Minh Anh/
│       ├── EP01/SC01/minh-anh-phong-khach.png
│       └── EP02/SC04/minh-anh-ngoai-troi.jpg
├── Props/
│   └── Đèn lồng/
│       └── EP01/SC01/den-long.webp
└── Bối cảnh/
    └── Sân ga/
        └── EP01/SC01/san-ga.png
```

Tên ba thư mục cấp đầu được nhận diện bằng tiếng Việt (`Nhân vật`, `Props` hoặc `Đạo cụ`, `Bối cảnh`) hoặc tiếng Anh (`Characters`, `Props`, `Locations`). Mỗi thư mục ngay dưới một nhóm là **một bộ asset**; có thể đặt thêm thư mục con theo tập/cảnh. Tên `EP01`, `Episode 1`, `Tập 1` và `SC01`, `Scene 1`, `Cảnh 1` được đọc thành **gợi ý** tập/cảnh. Gợi ý từ tên thư mục không tạo liên kết kịch bản. Chỉ khi gắn một ảnh vào scene hoặc shot, Asset Library mới hiện tập phim đang dùng thật.

Thư mục gốc cũng có thể chứa trực tiếp các bộ ảnh, ví dụ `Film/Mira Vale/Mira Vale__B.png`. Ảnh được tải về Review Inbox ngay cả khi dự án chưa có [bộ prompt ảnh theo mã](IMAGE_PROMPT_CATALOG.md). Chọn tệp prompt `.txt`/`.md` ngay trong form nhập Drive để lưu danh mục C/P/B/F trước khi quét. Khi tên thư mục khớp tên mục trong danh mục hoặc tên rút gọn trước dấu phẩy, ảnh được phân loại và gắn mã. Tên file tham chiếu chuẩn là `<tên mục>[__biến thể][__v02].png` (JPEG/WebP cũng nhập được). Bộ ảnh không khớp vẫn được tải nhưng chờ phân loại; hệ thống sẽ từ chối duyệt chúng để tránh tạo asset sai loại. Có thể nạp catalog sau khi tải rồi duyệt, không cần tải lại bytes ảnh.

Hỗ trợ ảnh PNG, JPEG, WebP, tối đa `MAX_UPLOAD_MB` cho mỗi ảnh (mặc định 50 MB), 500 ảnh và 150 thư mục mỗi lần quét. Google Docs, shortcut và định dạng ảnh khác được bỏ qua. Đặt tên file có ý nghĩa; tên file, mô tả Drive, đường dẫn, gợi ý tập/cảnh và dung lượng được giữ trong metadata của mỗi ảnh.

## Cấu hình

Tạo **Google Cloud API key** có quyền dùng Google Drive API và thêm dòng sau vào `.env` của API server:

```dotenv
GOOGLE_DRIVE_API_KEY=your-server-side-key
```

Với Jenkins trên cùng server, thêm dòng này vào **Secret File `filmstudio-prod-env` hiện có**. Không cần credential thứ hai. Không đặt key trong `NEXT_PUBLIC_*`, không commit `.env`. Sau khi chỉnh credential, chạy lại pipeline để API container nhận biến mới. Khoá này dùng để đọc dữ liệu Drive được chia sẻ công khai; thư mục riêng tư cần một cơ chế OAuth riêng và hiện chưa được hỗ trợ.

## Sử dụng

Nếu Google chặn tải ảnh từ IP server, tải thư mục về máy và giải nén. Trong **Review Inbox → Tải tệp / ZIP → Nhập thư mục ảnh đã tải từ Drive**, chọn đúng thư mục gốc chứa các bộ ảnh. Form này tải từng ảnh qua Web, đối chiếu tên thư mục/tệp với catalog C/P/B/F và giữ ảnh ở trạng thái chờ duyệt. Gói ZIP mẫu ở cùng tab chỉ minh họa cấu trúc manifest và có giới hạn 50 MB; không dùng một ZIP cho bộ ảnh lớn. Các biểu tượng tải cạnh form cung cấp ZIP mẫu và prompt hướng dẫn AI tạo gói.

Có thể nhập bằng CLI trên máy đang chứa ảnh. Lệnh hỏi email/mật khẩu trong terminal (mật khẩu không hiện và không ghi vào lịch sử shell), xác minh dự án/catalog trước khi tải, dùng batch key ổn định để tiếp tục sau lỗi, duyệt ảnh rồi chạy lại mapping:

```bash
node scripts/import-reference-folder.mjs \
  --folder "/đường/dẫn/tới/thư/mục/ảnh" \
  --project PROJECT_ID \
  --origin https://ai-film.tiemnet.fun \
  --approve
```

CLI hiển thị riêng số **bộ asset**, số **ảnh đã duyệt**, số ảnh chờ duyệt và số ảnh cần tải. Thêm `--verify` thay cho `--approve` để chỉ kiểm tra, không tải hay duyệt. Chỉ dùng `--approve` khi đã kiểm tra danh sách ảnh và muốn đưa toàn bộ ảnh hợp lệ thành asset được duyệt; bỏ cờ này để kiểm tra thủ công trong Review Inbox. CLI không gửi mật khẩu tới nơi khác ngoài endpoint đăng nhập Film Studio tại origin đã chọn. Kết quả cuối in số liên kết cảnh mới và số tham chiếu chưa khớp. Nếu còn ảnh lỗi, chạy lại nguyên lệnh; ảnh đã duyệt hoặc đã tải chờ duyệt được bỏ qua, kể cả khi nằm trong batch khác.

1. Vào project → **Review Inbox → Google Drive** và dán URL dạng `https://drive.google.com/drive/folders/FOLDER_ID` (có thể kèm `resourcekey`). Với cấu trúc bộ ảnh ngay dưới gốc, chọn thêm tệp prompt ảnh C/P/B/F trong cùng form; nếu đã lưu catalog trong AI Studio thì không cần chọn lại.
2. Bấm **Tải bộ ảnh**. Job chạy qua Redis; màn hình tự cập nhật trạng thái `QUEUED`, `PROCESSING`, `READY`, `PARTIAL` hoặc `FAILED`.
3. Nếu batch báo **Tải thất bại** hoặc **Một số ảnh tải lỗi**, bấm **Thử lại batch · chỉ tải ảnh thiếu** ngay dưới trạng thái batch. Hệ thống dùng lại link Drive đã lưu, quét lại toàn bộ thư mục, giữ nguyên ảnh có `storageKey` trong MinIO và chỉ tải ảnh chưa có tệp. Có thể bấm lại sau khi sửa quyền Drive hoặc sự cố mạng; batch đang chạy không nhận thêm lượt retry.
4. Xem từng ảnh trong Review Inbox rồi bấm **Approve** hoặc **Reject**. Nếu ảnh của bộ nằm ngay dưới gốc chưa có mã C/P/B/F, nạp catalog trong AI Studio hoặc chọn tệp ở form Drive trước khi duyệt. Tên thư mục cần khớp mục catalog; tên không khớp sẽ được báo cụ thể. Ảnh tải lỗi hiện `PENDING_BINARY`; có thể tải tệp thủ công vào item đó rồi duyệt.
5. Vào **Asset Library** để xem ba nhóm Nhân vật / Bối cảnh / Props. Mỗi thẻ là một bộ ảnh; bấm ảnh để phóng to và xem tên, thuộc tính, gợi ý tập/cảnh, tập đang dùng. Trong Script Studio, chọn đúng ảnh khi gắn vào scene; ở shot, chọn đúng ảnh cho first/last frame.

Dán lại cùng URL sẽ quét để lấy ảnh mới và cập nhật phân loại cho ảnh chờ duyệt nếu vừa thêm catalog. Ảnh đã tải không tải lại; ảnh đã duyệt không tạo phiên bản trùng. Nếu nội dung file Drive đổi, checksum/modified time tạo một item mới và cần duyệt lại. Phiên bản đã duyệt vẫn bất biến và các liên kết scene/shot cũ tiếp tục ghim vào phiên bản cũ.

## Khi Google Drive trả HTTP 403

Mở được thư mục trong trình duyệt không xác nhận API key của **API container** dùng được. Production lấy `GOOGLE_DRIVE_API_KEY` từ Secret File Jenkins `filmstudio-prod-env`, khác với `.env` local. Kiểm tra lỗi thực tế từ trong container trước khi đổi quyền chia sẻ. Nếu `files.get` hoặc `files.list` đều 403, kiểm tra key có trong container, Google Drive API đã bật, API restrictions cho phép Google Drive API, và application restrictions phù hợp với **IP public đi ra của server**. Key giới hạn HTTP referrer của website không phù hợp với request Node.js từ server; không thêm referrer giả vào code. Nếu chỉ một ảnh lỗi, kiểm tra quyền tải của chính ảnh đó và `resourcekey` trong link chia sẻ.

Với thư mục Martin `1qzz1NbsePBfXoTtqoxTCvSOBoFjwIjki`, kiểm tra ngày 12/11/2026: API container production đọc được 145 ảnh/59 nhóm nhưng `files.get?alt=media` trả HTML 403 với thông báo Google phát hiện **truy vấn tự động từ mạng của server**; trên máy local, cùng thư mục và ảnh mẫu tải được. Đây là chặn theo mạng ở bước tải bytes, không phải lỗi chia sẻ thư mục. Hệ thống nhận diện thông báo này, dừng ngay batch thay vì gửi tiếp hàng trăm yêu cầu có thể làm tình trạng nặng hơn. Kiểm tra các dịch vụ khác trên cùng IP public, proxy/VPN hoặc lưu lượng bất thường; trao đổi với nhà cung cấp server nếu IP dùng chung hay đang bị Google hạn chế. Trong lúc chờ, có thể tải ảnh trên máy có quyền truy cập rồi đưa vào **Review Inbox → Tải tệp / ZIP** theo từng asset; gói ZIP hoặc Local Bridge cần `manifests/export-manifest.json` đúng định dạng theo hướng dẫn import. Không tự động đổi IP/proxy để né cơ chế chặn của Google.

Sau khi sửa Secret File (nếu lỗi thực sự do key), chạy lại Jenkins để tạo API container với key mới rồi nhập lại cùng URL. Trang Review Inbox giữ lỗi Google trả về; từ bản có chẩn đoán mới, lỗi không phải JSON sẽ chỉ rõ thao tác `files.get`/`files.list` và Content-Type. Không gửi giá trị API key hoặc URL có tham số `key=` khi nhờ hỗ trợ.

## API và source

- `POST /v1/projects/:id/drive-imports` nhận `{ "folderUrl": "https://drive.google.com/drive/folders/..." }`; yêu cầu quyền EDITOR.
- `POST /v1/imports/batches/:id/retry` thử lại batch Drive `FAILED`/`PARTIAL`; yêu cầu quyền EDITOR trong project. Trả 409 nếu batch đang chạy hoặc trạng thái đã đổi.
- `GET /v1/projects/:id/imports` trả batch, trạng thái, lỗi và item; duyệt dùng endpoint `POST /v1/imports/items/:id/review` hiện có với quyền REVIEWER.
- `apps/api/src/drive-import.helpers.ts`: kiểm tra URL cố định tới Drive, phân loại thư mục, đọc gợi ý tập/cảnh, gọi Drive `files.list` và `files.get?alt=media` với API key/resource key.
- `apps/api/src/drive-import.service.ts`: BullMQ job quét theo nhánh, giới hạn kích thước/số lượng, tải bytes, gọi `StudioService.addItem` và `uploadItem` để dùng chung quyền và MinIO.
- `StudioService.reviewItem`: dùng ID thư mục con làm stable `Asset.logicalId`, mỗi ảnh duyệt thành `AssetVersion` bất biến; kiểm tra SHA để tránh trùng. `listAssets` trả toàn bộ ảnh và tập phim được liên kết thật.
- `apps/web/src/components/DriveImporter.tsx` và `AssetLibrary.tsx`: form, trạng thái và bộ sưu tập ảnh/preview.

Nguồn kỹ thuật Google: [tìm file trong thư mục bằng `files.list`](https://developers.google.com/workspace/drive/api/guides/search-files), [tải file bằng `files.get`](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [resource keys cho link chia sẻ](https://developers.google.com/workspace/drive/api/guides/resource-keys), [API key cho dữ liệu công khai](https://developers.google.com/workspace/guides/create-credentials).

## Kiểm thử

```bash
pnpm test
pnpm typecheck
pnpm build
API_URL=http://localhost:43181 pnpm test:drive-group
API_URL=http://localhost:43181 pnpm test:image-prompts
```

`test:drive-group` dùng PostgreSQL và MinIO thật, tạo dữ liệu Drive mẫu qua API và kiểm tra gom bộ ảnh, metadata, tập đang dùng, nhập trùng. Unit test mock Google HTTP và kiểm tra URL, phân loại, phân trang, giới hạn ảnh. Chưa chạy kiểm thử tải từ Drive thật vì cần folder URL công khai và API key do người vận hành cung cấp.
