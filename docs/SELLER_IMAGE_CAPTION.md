# Gợi ý tên và mô tả từ ảnh cho người bán

Mở **Quản lý shop** (/seller) → **Thêm/Sửa sản phẩm**. Chọn một ảnh JPEG, PNG hoặc WebP tối đa 5 MB trong mục **Gợi ý nội dung từ ảnh**, hoặc dùng ảnh vừa tải trong cùng form. Bấm **Tạo tiêu đề và mô tả**. Sau khi kiểm tra, bấm **Dùng gợi ý** để điền hai ô rồi sửa nếu cần. Chức năng không tự lưu nháp, không gửi duyệt và không đăng sản phẩm. Chọn ảnh chỉ để tạo gợi ý không đồng nghĩa tải ảnh lên danh sách ảnh sản phẩm. Khi model ngừng, người bán vẫn nhập tay như trước.

## Bật trong môi trường phát triển

Chạy [Ollama](https://docs.ollama.com/) và Next.js BFF trên cùng máy (cùng network namespace, nếu dùng container). Không công khai cổng Ollama trên LAN hoặc internet. Các bước dưới đây dành cho shell POSIX; không chạy thêm instance nếu Ollama đã chạy:

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 ollama serve
# Terminal khác
ollama pull qwen3-vl:2b-instruct
```

Thêm vào môi trường **backend** (`apps/web/.env.local`) và khởi động lại BFF:

```dotenv
SELLER_CAPTION_ENABLED=true
# Tùy chọn, mặc định như dưới:
SELLER_CAPTION_MODEL=qwen3-vl:2b-instruct
```

[Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl%3A2b-instruct) nhận ảnh trực tiếp, sinh JSON bằng tiếng Việt, tải khoảng 1,9 GB, giấy phép Apache 2.0; không cần API key hay bước dịch riêng. Bản 4B Instruct là tuỳ chọn cấu hình cho máy đủ tài nguyên, chưa đối chiếu chất lượng trong vòng nghiệm thu này. Không nạp model cloud hay URL model do browser đưa vào. Bản dev dùng instance Ollama đơn; reverse proxy cho API caption cần timeout tối thiểu 100 giây và giới hạn body 5 MiB. Nếu chạy nhiều replicas cần quota/concurrency dùng chung trước khi mở rộng triển khai.

## Ranh giới

- API `POST /api/v1/seller/shops/:shopId/caption` nhận bytes, bearer và MIME ảnh; xác minh quyền `catalog:write` tại shop hoạt động trước khi đọc ảnh và chạy AI. Không nhận URL ảnh. Không gọi Storage, ghi DB, duyệt sản phẩm hoặc thay đổi quyền.
- Giới hạn stream 5 MiB và 16 MP, bỏ EXIF khi xoay/chuyển WebP, thu gọn cạnh dài tối đa 512 px. Chỉ ảnh đã chuẩn hóa đi vào Ollama loopback; không chuyển bearer hay thông tin shop. Không log bytes hay output mô hình.
- Tối đa một lượt mỗi process và 90 giây mỗi yêu cầu. Đầu ra là dữ liệu không tin cậy: giới hạn độ dài, từ chối HTML/liên kết/tool, chặn ảnh gần như trống trước model và bỏ kết quả khi model báo ảnh không rõ và cần người bán duyệt lại. Model vẫn có thể nhận diện nhầm hoặc bỏ sót chi tiết; không dùng mô tả làm căn cứ về chất liệu, bảo hành hay thông số.
- Đây là tiện ích cho seller hiện có, không sửa baseline hoặc đánh dấu đạt nghiệm thu nghiệp vụ C0–C6.
