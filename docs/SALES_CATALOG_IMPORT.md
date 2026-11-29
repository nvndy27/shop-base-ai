# Áp dụng sản phẩm catalog vào sales — 29/11/2026

Đã mở rộng đầy đủ lên 7.803 sản phẩm sau đợt 100 sản phẩm này. Xem [biên bản mới nhất](SALES_CATALOG_FULL_IMPORT.md). Nội dung dưới là lịch sử đợt đầu.

Đã thực hiện trực tiếp trên project **shopbase** (`rbhqkpjvbnuhhfhwrhdo`), tiếp nối [triển khai schema sales](SALES_HOSTED_DEPLOYMENT.md), theo yêu cầu đưa dữ liệu vào trước để CSDL hợp lý hơn. Connector không có quyền project này; dùng SQL Editor của phiên Dashboard đã đăng nhập. Không đổi DB của project khác.

## Dữ liệu đã áp dụng

- **100 sản phẩm**: 20 sản phẩm cho mỗi nhóm mỹ phẩm/chăm sóc, điện tử, điện thoại/phụ kiện, nhà cửa/nhà bếp, thực phẩm/đồ uống.
- **5 danh mục**, **1 kho đồ án** `DA-KHO-01`, **100 cặp tồn kho** với số lượng **0**. Không tạo phiếu nhập hàng hoặc tồn giả; khi có hàng, dùng RPC nhập kho để tăng tồn và ghi ledger trong cùng transaction.
- Mỗi sản phẩm có UUID mới, SKU `DA-<source_id>`, tên NFC/gộp khoảng trắng (không cắt tên dài để ép vừa), đơn vị chung `sản phẩm`, mô tả có nhãn đồ án và giá VND nguyên.
- **100 liên kết nguồn**, kiểm tra khớp tên, dataset và giá quy ước: **0 sai lệch**.
- Catalog gốc giữ **20.000** sản phẩm, **7.803** có giá USD. Khách hàng/đơn/dòng đơn/ledger/staff đều **0**; không tạo người dùng, khách hoặc đơn giả và không cấp quyền mới.

## Giá và lựa chọn nguồn

Đây là dữ liệu **COURSE_DEMO**, không phải giá bán thực tế đã duyệt hoặc tỷ giá hiện tại. Quy ước cố định **25.000 VND/USD**, làm tròn **lên bội số 1.000 VND**: `ceil(price_usd * 25000 / 1000) * 1000`. Quy tắc, giá USD nguồn và giá VND ban đầu được lưu trong DB; nhãn giá mẫu nằm trong mô tả sản phẩm/danh mục.

Nguồn là dataset `amazon-2023-0dac845f97a1`. Chỉ chọn USD dương trong giới hạn, tên sau chuẩn hóa dài 1–200 ký tự; không tự dịch tên thương mại, đoán đơn vị đóng gói hoặc tự đặt giá cho bản ghi thiếu giá. Trong mỗi nhóm chọn 20 theo thứ tự hash dataset/source_id ổn định. Trước nhập, số đủ điều kiện lần lượt: Beauty 733, Phone 1.467, Electronics 1.709, Grocery 1.775, Home 2.049. Không nhập toàn bộ catalog một cách tự động.

## Cấu trúc bổ sung và chạy lại

Tám bảng nghiệp vụ vẫn giữ nguyên. Hai bảng **kỹ thuật** mới trong sales:

- `catalog_import_batches`: batch, mục đích đồ án, dataset, kho, quy ước giá và số lượng dự kiến.
- `product_catalog_sources`: khóa sản phẩm sales, liên kết FK tới bản ghi catalog gốc, batch, giá nguồn và giá VND ban đầu.

Hai bảng bật RLS, không grant cho anon/authenticated/service_role; không thêm endpoint hoặc quyền đọc dữ liệu nội bộ. Metadata dùng cho truy xuất nguồn gốc, không biến catalog nguồn thành bản ghi tồn.

Migration `20261129102949_sales_catalog_provenance.sql` được tạo bằng Supabase CLI 3.4.0; seed khai báo riêng tại `supabase/seeds/sales_catalog_course.sql`, không tự nối vào auto seed/config. Migration và seed được ghép thành một transaction khi áp dụng hosted. Không sửa migration cũ hoặc tự tạo history Supabase CLI cho lần chạy thủ công. Khi đồng bộ CLI phải kiểm schema và receipt trước, không replay/push/reset chain.

**Chỉ seed là idempotent**: cùng batch hoàn chỉnh thì không ghi thêm, không lấy giá lại từ nguồn và không đặt tồn về 0. Batch thiếu hoặc sai quy tắc sẽ dừng; mã/SKU/liên kết xung đột sẽ dừng toàn transaction. Bundle gồm CREATE TABLE không dùng để chạy lại khi bảng đã tồn tại.

## Kiểm chứng

- `pnpm exec vitest run tests/integration/sales-catalog-import.test.ts tests/integration/sales.test.ts tests/integration/sales-inventory.test.ts`: **3 file, 17/17 ca đạt**. Gồm nhập có truy xuất nguồn gốc, zero stock, quyền metadata, replay giữ tên/giá đã chỉnh và hàng nhận qua RPC, nguồn thiếu/collision rollback.
- `pnpm typecheck`: đạt.
- PostgreSQL 17 cô lập: áp migration và seed vào 135 bản ghi nguồn giả lập, nhận 100 sản phẩm/100 liên kết/100 tồn bằng 0; chạy seed lần hai vẫn 100, nguồn vẫn 135. Fixture chỉ local, không chạy trên hosted.
- Hosted: SELECT trực tiếp xác nhận 5 nhóm x 20 sản phẩm, 100 allocations, tổng tồn 0; 100 links/0 mismatches; metadata RLS 2 bảng/0 client grants; catalog 20.000/7.803. Ảnh và AX đầy đủ lưu ngoài repository.

Chưa cấp staff, chưa kiểm hosted JWT/UI và chưa triển khai đơn C3/C4 hoặc Elasticsearch sales C5. Có dữ liệu sales không đồng nghĩa ứng dụng bán hàng hoặc toàn KT01–KT28 đã hoàn tất. Mọi tăng tồn sau này phải qua nghiệp vụ nhập kho; giá hiện tại là mẫu đồ án cần thay/duyệt trước sử dụng bán thực tế.

## Bằng chứng và xử lý sự cố

SQL áp dụng, manifest SHA-256, query SELECT, kết quả JSON/CSV, AX và ảnh tại `/home/nguyenduy/Downloads/csdl-slide/kiem-tra-csdl/ap-dung-san-pham-20261129/`. Nguồn fixture `local-*.sql` chỉ dành kiểm thử cô lập, không đưa vào gói SQL hosted.

Nếu cần ngừng dùng batch, chuyển sản phẩm sang inactive sau kiểm tra, giữ provenance/lịch sử và forward-fix. Không tự xóa source, drop bảng hoặc reset tồn/ledger. Lần này không tự làm thay đổi giá các sản phẩm sales đã có: xung đột sẽ rollback.

Bundle SHA-256: `5fe679d12ca7c5502bb19fd0fd43d9ba2bbc0e3f4ca7de580a9866e677ae8c90`.
