# Kịch bản theo mẫu BytePlus trong Film Studio

Nguồn tham chiếu là file [`3 PROMPT MẪU ĐỂ TẠO KỊCH BẢN BYTEPLUS TRÊN CHAT GPT.docx`](3%20PROMPT%20M%E1%BA%AAU%20%C4%90%E1%BB%82%20T%E1%BA%A0O%20K%E1%BB%8ACH%20B%E1%BA%A2N%20BYTEPLUS%20TR%C3%8AN%20CHAT%20GPT.docx) do dự án cung cấp. Tài liệu này mô tả **mẫu văn bản cần tạo**; khả năng nhập trực tiếp vào sản phẩm BytePlus bên ngoài chưa được kiểm chứng. Không coi câu “hãy ghi nhớ mẫu” trong prompt là bộ nhớ bền vững của ChatGPT.

## Ba prompt trong tài liệu được chuyển thành một luồng

1. Prompt đầu là quy tắc định dạng: tựa phim ở dòng đầu trong `《...》`; mỗi tập có `Episode n`; mỗi cảnh có số `n-m`, heading gồm địa điểm, Day/Night và INT./EXT., danh sách `Characters`, hành động/hình ảnh, lời thoại. `△`, `VO`, `OS`, `【Flashback】` và `【Flash Forward】` được giữ trong văn bản.
2. Prompt thứ hai yêu cầu ChatGPT tạo một “master prompt”. Film Studio tạo prompt trực tiếp từ brief và quy tắc ở bước 1 để người dùng không phải qua một vòng prompt trung gian.
3. Prompt thứ ba cung cấp tên phim, thể loại, outline, số tập, thời lượng và ngôn ngữ. Tên/thể loại/outline lấy từ Project Brief; AI Studio cho nhập thêm số tập, phút mỗi tập và ngôn ngữ thoại rồi **Sao chép prompt kịch bản**.

Người dùng dùng ChatGPT/Work để viết. Nếu đã kết nối MCP, ChatGPT gửi toàn bộ kịch bản qua `film_submit_byteplus_script`; nếu chưa, dán văn bản vào AI Studio và chọn **Kiểm tra và gửi bản nháp**. Film Studio không gọi OpenAI API trong luồng này.

## Kiểm tra và lưu

Parser ở `packages/schemas` kiểm tra dòng tiêu đề, số tập/cảnh duy nhất và khớp nhau, heading, nhân vật, hành động, thoại và cặp dấu flashback/flash forward. Giới hạn hiện tại: 100.000 ký tự, 24 tập, 30 cảnh mỗi tập. Lỗi trả về số dòng hoặc trường còn thiếu. Front matter `Outline` và `Character Bios` có thể bỏ qua; khi thiếu outline, tóm tắt được suy ra từ hành động đầu tiên. Một cảnh cần ít nhất một dòng thoại, kể cả `VO`/`OS`.

Ví dụ 2 trong DOCX không có dòng `Characters`, dù phần quy tắc đánh dấu mục này là bắt buộc. Film Studio theo quy tắc bắt buộc: thêm `Characters: ...` vào cảnh đó trước khi gửi bản nháp.

Kết quả trở thành `GenerationJob` trạng thái `READY`, workflow `film_plan`, có idempotency key và mốc revision của Project Brief. Người có quyền **REVIEWER** xem trước rồi duyệt hoặc từ chối; MCP không được tự duyệt. Khi duyệt, hệ thống tạo Episode/Scene và lưu `heading`, `characters`, `sourceSceneNumber`, hành động, thoại trong `Scene.content`; bản văn gốc và character bios được giữ trong Film Bible. Nếu brief đổi sau khi gửi bản nháp, phải tạo lại bản nháp.

Số tập/cảnh từ văn bản nguồn được giữ dưới dạng metadata. Khi dự án đã có tập, tập mới được nối tiếp số thứ tự hiện có; Film Studio không ghi đè tập đã duyệt. Các cảnh tạo từ bản nháp vẫn có thể chỉnh trong Script Studio và duyệt thành ScriptVersion bất biến.

## Ví dụ văn bản đầu vào

```text
《Thành phố cũ》
Outline: An trở lại quê nhà để tìm em gái.
Character Bios: An, 30, bác sĩ, ít nói nhưng quyết đoán.
Episode 1: Trở về
Scene 1-1 Night EXT. Railway Station
Characters: An, Mai
△ An bước xuống tàu và tìm Mai trong đám đông.
An (Lo lắng): Mai đang ở đâu?
Mai (OS): Em ở đây.
```

API tương ứng: `POST /v1/projects/:id/ai/scripts/byteplus` với `{ "text": "...", "idempotencyKey": "..." }`, sau đó dùng endpoint review hiện có `POST /v1/ai/jobs/:id/review`.
