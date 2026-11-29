# Shopbase đang hoạt động thế nào — trạng thái 29/11/2026

Đây là mô tả theo DB hosted và API local đã kiểm, tách rõ phần đang có với quy trình còn phải xây. [Biên bản nhập đủ sản phẩm](SALES_CATALOG_FULL_IMPORT.md) ghi số liệu và bằng chứng chi tiết.

## Mục tiêu của dự án

Đồ án hướng đến hệ thống quản lý bán hàng nội bộ của một công ty: nhân viên quản lý sản phẩm, khách hàng, kho, tồn và đơn. Khách hàng không trực tiếp đặt hàng và không cần tài khoản. UI trang chủ/catalog, giỏ hàng, marketplace/chat/AI là phần phát triển cũ được giữ lại; các màn đó không chứng minh nghiệp vụ đồ án đã hoàn chỉnh.

## Các thành phần

- React/Vite ở localhost:5175 hiển thị giao diện và gọi API.
- Next.js BFF ở localhost:3000 nhận yêu cầu, kiểm đăng nhập/quyền/đầu vào và gọi Supabase RPC. Browser không được ghi trực tiếp tồn/ledger hoặc giữ secret/service key.
- Supabase cung cấp PostgreSQL và Auth. PostgreSQL giữ sản phẩm bán, giá VND, khách, tồn, đơn và lịch sử chính thức.
- Elasticsearch là bản dữ liệu phục vụ tìm kiếm. Code catalog đã có adapter, nhưng local hiện chưa cấu hình dịch vụ tìm kiếm: truy vấn thử trả 503. Ba index sales sản phẩm/khách/đơn và đồng bộ sales còn chưa triển khai.

```mermaid
flowchart LR
  H[Trang chủ/catalog] --> A[API catalog]
  A --> C[catalog_import: 20.000 nguồn, 7.803 có giá]
  I[Quản lý nội bộ] --> U[Supabase Auth + sales.staff]
  U --> R[API/RPC sales]
  R --> S[sales: dữ liệu nghiệp vụ]
  C -. Nhập có kiểm soát, liên kết nguồn .-> S
  A -. Tìm kiếm: local chưa cấu hình .-> E[Elasticsearch]
  S -. Đồng bộ sales: chưa triển khai .-> E
```

## Một PostgreSQL, nhiều schema

Schema là các nhóm bảng trong cùng một database, không phải các database riêng.

`catalog_import` giữ 20.000 sản phẩm Amazon nguyên bản, gồm 7.803 có giá USD và 12.197 thiếu giá. Trang chủ hiện gọi RPC catalog, đọc những bản ghi có giá và lấy ảnh/mô tả nguồn. Giá VND hiển thị trên trang chủ là bước trình bày từ USD qua dịch vụ tỷ giá của code catalog; không đọc giá hoặc tồn sales.

`sales` giữ mô hình theo môn CSDL. Đã nhập toàn bộ 7.803 sản phẩm có giá, tạo SKU DA-<source_id>, UUID riêng, 5 danh mục và phân bổ vào 1 kho đồ án. Giá ở sales là giá mẫu VND cố định theo chính sách import 25.000 VND/USD, làm tròn lên 1.000 đồng. Vì hai màn lấy giá từ hai đường khác nhau, giá trang chủ có thể khác giá sales. Nối UI/catalog với giá/tồn nghiệp vụ cần quyết định và triển khai riêng; import dữ liệu không tự thay API trang chủ.

`auth` quản lý người đăng nhập; `public.profiles` có 2 hồ sơ được kiểm trước đó. `sales.customers` độc lập Auth và hiện trống: hai hồ sơ đăng nhập không phải hai khách hàng nghiệp vụ. Một nhân viên có thể nhập nhiều hồ sơ khách; khách không cần đăng nhập.

## Tám bảng nghiệp vụ

| Bảng | Hiện có | Vai trò |
|---|---:|---|
| categories | 5 | Nhóm sản phẩm |
| products | 7.803 | SKU, tên, mô tả, đơn vị, giá VND, trạng thái |
| customers | 0 | Mã, họ tên, điện thoại, email, địa chỉ khách |
| warehouses | 1 | Kho đồ án DA-KHO-01 |
| inventory | 7.803 | Mỗi cặp kho-sản phẩm một dòng, tất cả quantity=0 |
| orders | 0 | Khách, kho xuất, trạng thái và thông tin người nhận theo đơn |
| order_items | 0 | Sản phẩm, số lượng, tên/đơn giá chụp tại thời điểm lập đơn |
| stock_movements | 0 | Lịch sử tăng/giảm số lượng và lý do |

products thuộc categories; một sản phẩm có thể ở nhiều kho qua inventory; orders thuộc một khách và một kho; order_items nối đơn với sản phẩm. Hai PK ghép là inventory(kho,sản phẩm) và order_items(đơn,sản phẩm). UNIQUE ngăn mã/SKU/điện thoại khách bị trùng. FK ngăn tham chiếu sai và xóa lịch sử đang dùng. Tiền là NUMERIC(14,0), không dùng float cho nghiệp vụ.

Ba bảng kỹ thuật không tính vào tám bảng nghiệp vụ: staff (hiện 0, quyền nhân viên), catalog_import_batches (2 đợt nhập: 100 rồi 7.703) và product_catalog_sources (7.803 liên kết và snapshot giá nguồn). Tổng schema sales có 11 bảng, tất cả bật RLS. Hai bảng metadata không cấp quyền cho client; anon không đọc bảng sales, authenticated không direct DML.

## Nhập sản phẩm khác nhập hàng

Nhập 7.803 sản phẩm là tạo hồ sơ hàng hóa và phân bổ kho. Số lượng hàng thực tế chưa được khai báo nên tồn bằng 0. Không tự đặt mỗi sản phẩm 10/100 cái chỉ để có dữ liệu demo, cũng không tự tạo đơn hoặc biến động kho.

RPC tồn kho C2 đã có: nhân viên có quyền nhập +20 thì inventory tăng 20 và stock_movements thêm IN +20 trong cùng transaction; xuất thủ công -3 hoặc điều chỉnh -1 cũng phải qua RPC. Tồn âm bị chặn. Gửi lại cùng request_key/nội dung không tăng/giảm lần hai; khác nội dung báo xung đột. Lịch sử không sửa/xóa, sai thì ghi điều chỉnh bù.

Đây là mã/API đã kiểm local; chưa kiểm thao tác hosted bằng tài khoản nhân viên trong lần này vì staff còn trống. Đăng nhập thành công chưa tự có quyền sales. API sales không JWT hiện trả 401 đúng cổng bảo vệ.

## Quy trình đơn cần hoàn thiện

Theo thiết kế: DRAFT chưa trừ tồn; CONFIRMED kiểm khách/kho/sản phẩm/danh mục active và đủ mọi dòng, rồi trừ tồn + SALE + trạng thái nguyên tử; COMPLETED không trừ thêm; hủy CONFIRMED hoàn kho gốc + CANCEL đúng một lần. COMPLETED không được hủy. Thiếu một dòng thì rollback cả đơn. Snapshot tên/giá/người nhận giữ lịch sử, tổng tính từ dòng.

Ví dụ thiết kế: nhập 20 A → nháp mua 3 vẫn còn 20 → xác nhận còn 17 → hủy trước giao trở lại 20; gửi lại hủy không tăng thêm. Ví dụ này mô tả đích nghiệp vụ, không phải giao dịch đã chạy trên DB thật. Hiện orders/order_items có cấu trúc nhưng RPC/UI luồng đơn C3/C4 và kiểm giao dịch/cạnh tranh của chúng chưa hoàn tất.

## Tìm kiếm và đồng bộ

Luồng catalog khi Elasticsearch hoạt động: API gửi từ khóa tới Elastic lấy ID/xếp hạng, sau đó đọc thông tin từ PostgreSQL để trả chi tiết. Elasticsearch không quyết định giá/tồn/trạng thái. Mở danh sách mặc định hiện vẫn hoạt động trực tiếp bằng Supabase, không cần Elastic.

Với sales, đích là ba index nội bộ cho products/customers/orders. Cần worker/outbox hoặc retry/reindex có kiểm chứng, bảo vệ dữ liệu khách/đơn và đọc lại DB khi xác nhận đơn. Phần này chưa có; việc nhập toàn bộ sản phẩm không tự tạo index hoặc chạy đồng bộ. Khi tìm kiếm lỗi, API hiện báo lỗi dịch vụ thay vì giả không có kết quả.

## Phần đang chạy và phần còn lại

Đã kiểm: local giao diện/API hoạt động, catalog HTTP 200 trả total=7.803; DB sales đủ sản phẩm/liên kết/tồn bằng 0; C1/C2 có code/API/UI và 20 test liên quan đạt. Chưa cấp staff, chưa kiểm hosted JWT/UI cho thao tác sales. Đơn hàng C3/C4, ba index sales/đồng bộ C5 và nghiệm thu KT01–KT28 đầy đủ còn thiếu. Không nên mô tả toàn bộ hệ thống đã bán hàng hoàn chỉnh.

Thứ tự hợp lý tiếp theo: xác định tài khoản nhân viên được quyền → kiểm C1/C2 qua UI thật và nhập tồn mẫu được khai báo → hoàn thiện nháp/xác nhận/hoàn tất/hủy → đồng bộ Elasticsearch nội bộ → chạy đủ KT01–KT28. Khách/đơn mẫu và số lượng nhập phải có khai báo riêng, không suy ra từ catalog Amazon.
