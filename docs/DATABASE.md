# Cơ sở dữ liệu bán hàng nội bộ

**Cập nhật CSDL 30/11/2026:** RPC đơn hàng C3/C4 và trigger/receipt đã áp dụng lên hosted Shopbase; xác minh 12/12 bảng RLS, quyền RPC và dữ liệu cũ không đổi. HTTP/UI đơn và JWT staff cho RPC mới chưa nghiệm thu. Xem [CSDL đơn hàng](SALES_ORDER_DATABASE.md) và [biên bản hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md); các trạng thái theo ngày cũ bên dưới là lịch sử.


Dữ liệu sales mới nhất 29/11/2026: **7.803 sản phẩm** có liên kết nguồn, 5 danh mục, 1 kho, 7.803 tồn bằng 0; giữ nguyên 100 sản phẩm cũ và đầy đủ 70 tên nguồn dài. Giá VND mẫu đồ án. [Biên bản nhập đầy đủ](SALES_CATALOG_FULL_IMPORT.md) · [Cách dự án hoạt động](HOW_SHOPBASE_WORKS.md). Chưa hoàn tất đơn/Elasticsearch sales hoặc cấp staff.

Cập nhật hosted 29/11/2026: project **shopbase** (`rbhqkpjvbnuhhfhwrhdo`) đã có đủ tám bảng nghiệp vụ `sales` + `staff` và hai RPC C1/C2, được SELECT xác minh trực tiếp. Chưa hoàn tất luồng đơn C3/C4, Elasticsearch sales C5 hoặc nghiệm thu hosted. Xem [biên bản triển khai](SALES_HOSTED_DEPLOYMENT.md). Các trạng thái kiểm thử cũ bên dưới giữ bối cảnh theo ngày.

Nguồn nghiệp vụ và field/kiểu/độ dài: [REQUIREMENTS §4–5](REQUIREMENTS.md). Thiết kế chi tiết, limits, ma trận quyền và kế hoạch migration: [SALES_DESIGN](SALES_DESIGN.md). Bản marketplace cũ: [DATABASE-marketplace-baseline](DATABASE-marketplace-baseline.md), không phải schema nghiệm thu sales.

## Schema và quan hệ

Module mới dùng schema `sales`, tách khỏi `commerce`, catalog nguồn và chat. Khách hàng không FK Auth. UUID cho sáu bảng đơn khóa; inventory/order_items dùng PK ghép. Timestamps TIMESTAMPTZ do hệ thống cấp, tiền NUMERIC(14,0) nguyên không âm.

| Bảng | Khóa/quan hệ và vai trò | Trạng thái mã |
|---|---|---|
| categories | UUID PK, code UNIQUE; một danh mục nhiều sản phẩm | C1 có migration |
| products | UUID PK, SKU UNIQUE toàn công ty, FK category; không lưu tồn chung | C1 có migration |
| customers | UUID PK, code và phone chuẩn +84 UNIQUE; hồ sơ độc lập tài khoản | C1 có migration |
| warehouses | UUID PK, code UNIQUE; địa điểm chứa hàng | C1 có migration |
| inventory | PK(warehouse_id,product_id), FK kho/sản phẩm, quantity >=0 mặc định 0 | C2 migration/RPC/API có; direct DML bị chặn |
| orders | UUID PK, code UNIQUE, FK customer/warehouse; snapshot người nhận và trạng thái/thời điểm; không cột tổng | C3–C4 có DB/RPC và kiểm cô lập; HTTP/UI chưa nối |
| order_items | PK(order_id,product_id), FK đơn/sản phẩm; snapshot tên/đơn giá, lượng >0 | C3 có DB/RPC snapshot/dòng và kiểm cô lập |
| stock_movements | UUID PK, FK ghép inventory; order_id tùy loại; request_key UNIQUE | C2 thủ công và SALE/CANCEL có DB/RPC; chưa nối HTTP/UI đơn |

Quan hệ sản phẩm–kho N:N qua inventory; sản phẩm–đơn N:N qua order_items. Đơn luôn có ít nhất một dòng. Staff, provenance import và order_requests là bảng kỹ thuật, không thay tám bảng nghiệp vụ; outbox C5 chưa triển khai.

## Constraint và transaction bắt buộc

- UNIQUE mã/SKU/phone cả bản ghi inactive; backend và DB chuẩn hóa cùng quy tắc §3.3. Không tự cắt/làm tròn dữ liệu sai. Giá phải kiểm số/nguyên/range **trước** ép NUMERIC(14,0).
- FK lịch sử RESTRICT/NO ACTION; không cascade từ khách/sản phẩm/kho sang lịch sử. Xóa DRAFT hợp lệ xóa dòng rồi đơn cùng transaction. Inventory chỉ xóa khi quantity=0 và chưa có ledger.
- DRAFT không giữ/trừ tồn. Xác nhận kiểm active khách/kho/sản phẩm/category và tất cả dòng đủ tồn; cập nhật tồn, SALE và trạng thái cùng transaction. Khóa nội dung sau CONFIRMED. COMPLETED không đổi tồn; hủy xác nhận hoàn kho gốc/CANCEL đúng một lần. Không hủy COMPLETED/mở lại CANCELLED.
- Ledger không UPDATE/DELETE. IN/CANCEL dương, OUT/SALE âm, ADJUSTMENT khác 0; chỉ SALE/CANCEL gắn đơn. Partial UNIQUE(order_id,product_id,movement_type) cho SALE/CANCEL; kiểm khớp kho/sản phẩm/lượng và SALE trước CANCEL, không chỉ FK order.
- Mọi mutation kho dùng cùng chiến lược khóa theo thứ tự ổn định. C2 đã có guard ngừng kho khi tồn dương hoặc còn đơn DRAFT/CONFIRMED; phân bổ và biến động khóa kho cùng inventory. C3/C4 phải giữ cùng khóa kho khi tạo nháp/xác nhận để tránh race điều kiện.
- Dữ liệu inactive chặn xác nhận mới; đơn đã xác nhận vẫn được hoàn tất/hủy. Snapshot giá/tên/người nhận không cập nhật từ nguồn; tổng tính chính xác từ dòng. Thời điểm/trạng thái nhất quán theo REQUIREMENTS §4.6.

## Quyền hiện có C1/C2

`sales.staff` do quản trị tin cậy cấp, role manager/sales/warehouse, không tự đăng ký hoặc từ metadata/shop membership. RLS bật; bảng nghiệp vụ không cho direct DML. `public.sales_api` quản lý C1; `public.sales_inventory_api` quản lý thao tác C2 với SECURITY DEFINER, search_path an toàn và kiểm actor/role/op/field ở DB. Manager có toàn quyền; sales ghi customers; warehouse đọc nền và thao tác inventory/stock_movements qua RPC. Chỉ authenticated được EXECUTE. Anon/không staff/inactive bị chặn theo code; JWT/Auth/PostgREST thật vẫn chờ môi trường dev. C3/C4: manager/sales ghi đơn, warehouse đọc qua RPC mới; bảng order_requests riêng tư. C5 chưa triển khai.

## Migration và môi trường

`202610290001_sales_foundation.sql` tạo `sales.staff` và bốn bảng nền; `202611150001_sales_erd_alignment.sql` bổ sung `inventory`, `orders`, `order_items`, `stock_movements`, các khóa/ràng buộc cấu trúc, RLS và thu hồi quyền truy cập trực tiếp. `202611160001_sales_inventory_api.sql` thêm RPC C2 cho phân bổ/xóa cặp inventory, list tồn/ledger, IN/OUT/ADJUSTMENT nguyên tử, replay/xung đột `request_key` và guard ngừng kho khi còn tồn hoặc đơn DRAFT/CONFIRMED. Migration `20261129174232_sales_order_transactions.sql` bổ sung RPC vòng đời đơn, receipt và trigger deferred kiểm SALE/CANCEL khớp chi tiết. Constraint trigger giữ đơn có dòng khóa các order bị ảnh hưởng theo thứ tự trong từng trigger event, không phải một lần cho toàn transaction; RPC hiện tại nên sửa một order mỗi transaction, còn RPC chạm nhiều order phải khóa tất cả order ID theo thứ tự UUID trước mutation và retry deadlock. Cạnh tranh xóa dòng cuối đã được kiểm trên PostgreSQL 17.11 raw harness; cần kiểm lại qua RPC xóa DRAFT khi C3 được triển khai.

Trong phiên này, toàn bộ migration chain đã chạy trên database kiểm thử riêng `sales_phase12_validation_20261116` của PostgreSQL 17.11 local; đã kiểm cấu trúc bảng/RLS, trigger giữ dòng, C1 unique race, C2 cạnh tranh tồn và idempotency dưới hai connection. Fault-injected rollback ledger được kiểm riêng trong integration PGlite. Raw PostgreSQL harness không có Supabase Auth/PostgREST và không ghi vào migration history của Supabase. Database `test_w3_smoke` có sẵn trong container được giữ nguyên. [ERD](ERD.md) lưu lần kiểm Dashboard production ngày 15/11/2026: chưa thấy schema `sales`, lịch sử migration do Supabase CLI trống. Đó là hồ sơ trước đó, không phải kết nối production trực tiếp hiện tại. Không đổi schema `commerce`, không chuyển dữ liệu marketplace.

Chỉ apply migration bổ sung sau review và rà history trên dev được phép; không sửa migration cũ, reset DB hoặc replay schema đã áp dụng thủ công. `supabase/tests/bootstrap.sql` dành riêng test nhúng, tuyệt đối không apply Supabase thật. Rollback vận hành bằng tắt điểm vào/thu hồi EXECUTE theo quy trình và forward-fix, không drop lịch sử. Trước khi đóng C1/C2 cần xác minh Auth/JWT/PostgREST thật trên Supabase dev.
