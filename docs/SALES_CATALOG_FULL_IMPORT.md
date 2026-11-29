# Nhập đầy đủ 7.803 sản phẩm sales — 29/11/2026

Theo yêu cầu trực tiếp của chủ dự án, đã mở rộng từ 100 lên **7.803 sản phẩm có giá** trên project Shopbase `rbhqkpjvbnuhhfhwrhdo`. Thao tác qua SQL Editor đúng project đã đăng nhập vì connector không có quyền project này.

## Kết quả đã xác minh trên hosted

| Nhóm | Sản phẩm sales | Phân bổ kho | Tồn | Tên nguồn dài >200 |
|---|---:|---:|---:|---:|
| Mỹ phẩm/chăm sóc | 743 | 743 | 0 | 10 |
| Điện tử | 1.717 | 1.717 | 0 | 8 |
| Thực phẩm/đồ uống | 1.802 | 1.802 | 0 | 27 |
| Nhà cửa/nhà bếp | 2.056 | 2.056 | 0 | 7 |
| Điện thoại/phụ kiện | 1.485 | 1.485 | 0 | 18 |
| **Tổng** | **7.803** | **7.803** | **0** | **70** |

Nguồn vẫn 20.000 bản ghi, 7.803 có giá. Tổng source links 7.803. Batch cũ giữ 100 sản phẩm; batch mới thêm 7.703. Transaction chụp bản ghi sản phẩm/tồn có sẵn trước khi chạy, so sánh JSON toàn bộ sau nhập và sẽ rollback nếu có bất kỳ thay đổi/xóa bản ghi cũ nào. Transaction đã COMMIT thành công.

Khách/đơn/dòng đơn/biến động kho/staff vẫn 0. Sales có 8 bảng nghiệp vụ và 3 bảng kỹ thuật, tổng 11 bảng đều bật RLS; anon không SELECT bảng sales, authenticated không direct DML. Không thêm quyền, account, đơn hoặc tồn giả.

## Giá và tên dài

Giữ chính sách COURSE_DEMO cũ: 25.000 VND/USD, ceil lên bội số 1.000 VND. Đây là giá mẫu đồ án, không phải tỷ giá hiện tại hoặc giá bán đã duyệt. Kiểm tất cả sản phẩm có 0 sai lệch so với snapshot giá nhập/quy ước. Không refresh giá hay tên 100 sản phẩm cũ.

70 tên dài được biên tập thành tên hiển thị tối đa 200 ký tự, ưu tiên ngắt ở ranh giới từ và thêm dấu …; tên nguồn đầy đủ giữ trong catalog và mô tả sales. Mô hình requirements VARCHAR(200) không thay đổi. Không dùng cách rút gọn này để bỏ kiểm tra đầu vào người dùng ở API. Kiểm hosted: 0 tên sales vượt 200, 70 tên nguồn dài có nguyên văn trong mô tả.

## Thay đổi và khả năng chạy lại

Migration mới `20261129104212_sales_catalog_full_import_policy.sql` được tạo bằng Supabase CLI: thêm selection_mode/name_policy vào metadata batch, cho products_per_category NULL khi ALL_PRICED, thêm helper tên riêng cho import và thu hồi EXECUTE của client. Không sửa migration cũ hoặc bảng nghiệp vụ.

Seed riêng `supabase/seeds/sales_catalog_all_priced.sql`: dùng dataset/source ID và SKU để tránh trùng; khóa import cùng advisory key với batch cũ; kiểm snapshot nguồn đúng 7.803, category/kho hợp lệ và collision trước khi ghi. Chỉ thêm sản phẩm chưa liên kết; inventory ON CONFLICT DO NOTHING, không reset tồn. Cùng batch đã đủ thì no-op; batch sai/thiếu báo lỗi. Lịch sử giá ban đầu lưu trong product_catalog_sources; không có tự đồng bộ nguồn sang giá/tồn.

Hosted chạy migration + seed + kiểm giữ dữ liệu trong một transaction. Snapshot dùng TEMP tables chỉ tồn tại trong phiên và tự xóa khi COMMIT; không mở schema tạm cho Data API hoặc tắt RLS bảng sales. Dashboard cảnh báo TEMP table thiếu RLS là phát hiện tĩnh; kiểm sau nhập xác nhận 11/11 bảng sales có RLS.

Triển khai SQL Editor không tự tạo history Supabase CLI. Không replay bundle CREATE/ALTER sau khi đã áp dụng; khi đồng bộ CLI cần đối chiếu schema/receipt, không db push/reset toàn chain. Seed idempotent không đồng nghĩa bundle DDL có thể chạy lại.

## Kiểm chứng và giới hạn

- 3 file integration sales: **20/20 pass**. Ca mới kiểm đủ 7.803, giữ tên/giá đã sửa và số lượng đã nhập qua RPC, giữ nguyên tên dài, chạy lại không trùng/reset, collision và snapshot thay đổi rollback.
- `pnpm typecheck`: pass.
- PostgreSQL 17 cô lập: fixture 7.808 bản ghi (7.803 có giá), nhập bổ sung 7.703; chạy lại no-op; tổng 7.803 sản phẩm/liên kết/tồn bằng 0, nguồn 7.808 không đổi. Không chạy fixture lên hosted.
- Hosted SELECT: các số ở bảng trên; 0 mismatch giá, giữ 70 tên đầy đủ, 11/11 RLS, 0 grants đọc anon/DML authenticated.
- Local app đang chạy: danh sách sản phẩm HTTP 200, engine Supabase, total 7.803; Elasticsearch search HTTP 503 SEARCH_UNAVAILABLE; sales không JWT HTTP 401 UNAUTHENTICATED. Không dùng API key đặc quyền để vượt cổng staff.

Chưa cấp staff hoặc nghiệm thu hosted JWT/UI; C3/C4 đơn hàng và C5 Elasticsearch sales chưa hoàn thiện. 20 ca test liên quan không phải nghiệm thu KT01–KT28 đầy đủ. Trang chủ vẫn đọc catalog nguồn; sales nội bộ là module riêng, chưa thay luồng trang chủ thành bán hàng theo tồn.

## Bằng chứng và khôi phục

SQL áp dụng, hash, truy vấn SELECT, AX đầy đủ, JSON/CSV và ảnh: `/home/nguyenduy/Downloads/csdl-slide/kiem-tra-csdl/nhap-toan-bo-7803-20261129/`. Nếu cần ngừng sử dụng, quản lý active theo nghiệp vụ và forward-fix, giữ nguồn/provenance/lịch sử; không drop/reset/xóa ledger. Không tự thay giá hoặc giảm tồn để khôi phục.

Bundle SHA-256: `07e8b04fcd4eea9e0361d8cf7a2cf837f72a8811765e485d4ca5922a55b64a42`.
