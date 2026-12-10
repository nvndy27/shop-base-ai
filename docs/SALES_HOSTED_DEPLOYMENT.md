# Triển khai sales lên Shopbase — 29/11/2026

**Cập nhật 30/11/2026:** đã áp dụng CSDL đơn hàng C3/C4, schema sales có 12 bảng RLS. Xem [biên bản đơn hàng hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md). Các số lượng và trạng thái bên dưới mô tả lần áp dụng 29/11.

Cập nhật dữ liệu 29/11/2026: đã nhập 100 sản phẩm catalog vào sales (5 danh mục), liên kết nguồn, giá VND mẫu đồ án, 1 kho và 100 tồn bằng 0. Xem [biên bản áp dụng sản phẩm](SALES_CATALOG_IMPORT.md). Chưa cấp staff hoặc hoàn tất đơn/Elasticsearch sales.

Project: **shopbase**, ref `rbhqkpjvbnuhhfhwrhdo`, nhánh `main` (Dashboard gắn nhãn PRODUCTION). Chủ dự án yêu cầu sửa đúng CSDL này theo đồ án môn CSDL. Supabase connector hiện không có quyền project này; thực hiện bằng SQL Editor trong phiên Dashboard đã đăng nhập, rồi xác minh trực tiếp bằng SELECT. Không sử dụng project khác của connector.

## Trước và sau

Trước: không có schema `sales`, `public.sales_api` hoặc `public.sales_inventory_api`; có catalog/tài khoản/shop cũ. Sau: **8 bảng nghiệp vụ trong `sales` và 1 bảng kỹ thuật `sales.staff`**, cùng hai RPC trên, đã tồn tại trên DB thật.

Tám bảng: `categories`, `products`, `customers`, `warehouses`, `inventory`, `orders`, `order_items`, `stock_movements`. `customers` độc lập Auth; `staff` liên kết `auth.users`. PK ghép: inventory(kho, sản phẩm), order_items(đơn, sản phẩm). FK lịch sử RESTRICT; tiền NUMERIC(14,0), tồn không âm, dòng đơn số lượng dương, snapshot người nhận/tên/giá; UNIQUE mã/SKU/phone/request_key và SALE/CANCEL theo dòng. Trigger giữ đơn có ít nhất một dòng, khóa sửa/xóa ledger và chặn ngừng kho chưa đủ điều kiện.

**Các ràng buộc cấu trúc đã có không đồng nghĩa luồng đơn đã hoàn tất.** Chuyển trạng thái đơn nguyên tử với SALE/CANCEL, khóa snapshot sau xác nhận, kiểm khớp ledger với dòng đơn và các nghiệp vụ C3/C4 vẫn cần RPC/backend tương ứng và kiểm thử theo requirements. Hiện bảng đơn/chi tiết bị chặn truy cập trực tiếp từ client.

## SQL đã áp dụng

Ba migration nguồn được giữ nguyên, ghép trong **một transaction**, bỏ BEGIN/COMMIT bên trong, thêm preflight dừng nếu sales đã tồn tại và timeout khóa. Không replay migration marketplace/catalog/Auth, không dùng bootstrap test hoặc reset DB.

- `202610290001_sales_foundation.sql` — SHA-256 `1374be33e07b4bd8b25a6080ac198e35d5607d390a50e2e6fc7faa104b4facd7`
- `202611150001_sales_erd_alignment.sql` — SHA-256 `7e436cc3f15c4a28d460538b33ae7467bf7d583f822a5e0dbabe194993b7c00b`
- `202611160001_sales_inventory_api.sql` — SHA-256 `660ec01b13268dc008bcc8ff19589b5e78a7e87141af27ba61ef913d9afe94cc`

Wrapper thu hồi quyền service_role có thể được kế thừa ở schema sales và đặt default privileges sales theo hướng đóng. Không thay default privileges schema public. Hai RPC chỉ được authenticated gọi và vẫn kiểm `auth.uid()` với staff hoạt động/đúng vai trò; anon bị chặn. Mọi function sales đặt search_path rỗng. Chín bảng bật RLS; anon không SELECT; authenticated/service_role không direct INSERT/UPDATE/DELETE/TRUNCATE. Không thêm tài khoản hoặc cấp staff cho ai.

NOTIFY PostgREST reload schema đã gửi sau DDL. Lần áp dụng này bằng SQL Editor, **không tự tạo hoặc giả mạo lịch sử Supabase CLI**. Khi đồng bộ CLI sau này phải đối chiếu receipt này và schema thật, không chạy lại các CREATE hiện có hoặc push/reset toàn bộ chain.

## Xác minh

- `pnpm exec vitest run tests/integration/sales.test.ts tests/integration/sales-inventory.test.ts`: **2 file, 13/13 ca đạt** (PGlite/fixture, không phải hosted Auth).
- PostgreSQL 17 cô lập, container riêng không mở port: áp dụng đúng bundle thành công; kiểm chuẩn hóa/UNIQUE/giá lẻ, tồn ban đầu 0, IN/replay/conflict/tồn âm, guard ngừng kho, ledger bất biến, RLS nonstaff và anon/direct DML deny. Fixture chỉ local và đã ROLLBACK.
- DB hosted: SELECT xác nhận 8 bảng nghiệp vụ + staff, PK ghép, FK/CHECK/RLS/grants, hai RPC, 0 function sales có search_path thiếu an toàn, 0 quyền gọi RPC của anon.
- Trước/sau: catalog **20.000**, có giá **7.803**; profiles **2**, datasets **1**; addresses/shops/shop_members/user_roles/audit_logs **0**. Số lượng không đổi. Bundle chỉ tạo sales và hai RPC mới; không có thao tác sửa dữ liệu các bảng cũ.
- Các bảng nghiệp vụ sales hiện **0 dòng**, staff **0 dòng**. Không chuyển 20.000 catalog Amazon thành hàng có giá VND/tồn kho và không giả lập dữ liệu kinh doanh.

Chưa kiểm hosted JWT/PostgREST/UI; chưa cấp staff; chưa triển khai C3/C4 hoặc Elasticsearch sales C5; chưa nghiệm thu toàn KT01–KT28. Các kết quả local ngày 16/11 trong ROADMAP là bằng chứng lịch sử, không thay nghiệm thu hosted lần này.

## Bằng chứng và khôi phục

Bundle, manifest, truy vấn kiểm tra, log local và ảnh Dashboard lưu tại `/home/nguyenduy/Downloads/csdl-slide/kiem-tra-csdl/trien-khai-20261129/`. `02-kiem-thu-local.sql` chỉ dùng trong container kiểm thử, tuyệt đối không chạy lên hosted. Hồ sơ kiểm tra trước sửa nằm ở thư mục cha và được giữ nguyên.

Khôi phục bằng chặn điểm vào sales/thu hồi EXECUTE hai RPC nếu cần, sau đó forward-fix migration; không drop sales, không xóa ledger hoặc reset dữ liệu cũ. Không tự chạy lại bundle vì preflight sẽ dừng khi sales đã có.

SHA-256 bundle: `50a8507b0856f0c250106908aeae7589f121fe997f0ee2a3d7c44b03a99bbfc2`.
