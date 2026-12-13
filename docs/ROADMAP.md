# Roadmap quản lý bán hàng theo requirements CSDL

**Demo giữa kỳ (05/12/2026):** luồng staff → dữ liệu nền → nhập tồn → tìm sản phẩm → đơn nháp đã chạy qua trình duyệt trên local; seed `scripts/seed-sales-demo-local.mjs`. 06/12/2026: đã deploy bản demo (web, BFF, Supabase dev); Elasticsearch hosted đã nối cho tìm kiếm sales, đồng bộ còn chạy tay. Xem [DEMO_GIUA_KY](DEMO_GIUA_KY.md).

**Cập nhật 05/12/2026:** HTTP `/api/v1/sales/orders` và tab "Đơn hàng" tại `/internal/sales` đã có. Supabase **local** (đã áp 14/14 migration): runner Auth/JWT/BFF/PostgREST 53/53; trình duyệt đi luồng tạo → sửa → xác nhận → hoàn tất. Hosted chưa kiểm. C3/C4 chưa đóng cổng nghiệm thu. C5 (outbox, worker, ba index, UI tìm kiếm) đã có mã; KT23–KT25 đạt trên Supabase + Elasticsearch **local** ([TESTING](TESTING.md)), chưa kiểm hosted. Các ghi chú cũ hơn bên dưới là lịch sử.

**Cập nhật CSDL 30/11/2026:** RPC đơn hàng C3/C4 và trigger/receipt đã áp dụng lên hosted Shopbase; xác minh 12/12 bảng RLS, quyền RPC và dữ liệu cũ không đổi. HTTP/UI đơn và JWT staff cho RPC mới chưa nghiệm thu. Xem [CSDL đơn hàng](SALES_ORDER_DATABASE.md) và [biên bản hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md); các trạng thái theo ngày cũ bên dưới là lịch sử.


Dữ liệu sales mới nhất 29/11/2026: **7.803 sản phẩm** có liên kết nguồn, 5 danh mục, 1 kho, 7.803 tồn bằng 0; giữ nguyên 100 sản phẩm cũ và đầy đủ 70 tên nguồn dài. Giá VND mẫu đồ án. [Biên bản nhập đầy đủ](SALES_CATALOG_FULL_IMPORT.md) · [Cách dự án hoạt động](HOW_SHOPBASE_WORKS.md). Chưa hoàn tất đơn/Elasticsearch sales hoặc cấp staff.

Cập nhật hosted 29/11/2026: project **shopbase** (`rbhqkpjvbnuhhfhwrhdo`) đã có đủ tám bảng nghiệp vụ `sales` + `staff` và hai RPC C1/C2, được SELECT xác minh trực tiếp. Chưa hoàn tất luồng đơn C3/C4, Elasticsearch sales C5 hoặc nghiệm thu hosted. Xem [biên bản triển khai](SALES_HOSTED_DEPLOYMENT.md). Các trạng thái kiểm thử cũ bên dưới giữ bối cảnh theo ngày.

Đồng bộ 16/11/2026. Nguồn nghiệm thu: [REQUIREMENTS](REQUIREMENTS.md), tám bảng và KT01–KT28. Quyết định triển khai: [DECISIONS](DECISIONS.md), [SALES_DESIGN](SALES_DESIGN.md). Không triển khai toàn roadmap trong một nhiệm vụ.

## Phạm vi và trạng thái thực

Một công ty, nhân viên nội bộ, khách độc lập tài khoản; nhiều kho nhưng một kho xuất mỗi đơn. Caption AI, chat, marketplace mở rộng, thanh toán online, vận chuyển, thuế/giảm giá, giao từng phần và trả hàng sau giao ngoài phạm vi. Giữ mã cũ, không đổi nghĩa commerce hoặc chuyển catalog nguồn thành hàng có tồn.

Giữ stack/cấu trúc hiện có. Module `apps/web/src/server/sales`, schema `sales` và API `/api/v1/sales/*` đã chốt. C1 có API/UI nền; C2 có RPC/API/UI tồn kho. Không gọi tên/module là đề xuất chưa chốt nữa.

| Mốc | Trạng thái hiện tại | Cổng hoàn thành và kiểm thử |
|---|---|---|
| C0 — Baseline và thiết kế | Thiết kế tám bảng, quyền, limits/retry đã ghi; chính sách index nội bộ theo D041/D049. Tám bảng đã đối chiếu schema DB local 10/12/2026. Chưa đóng toàn bộ cổng C0 | Rà đủ KT01–KT28 và hợp đồng API cho từng ca |
| C1 — Dữ liệu nền | Có migration, RPC/API CRUD/detail/phân trang/active/delete và UI bốn nhóm; local Auth/JWT/PostgREST qua BFF 65/65 (10/12/2026, gồm KT02–KT05). Chưa kiểm hosted | KT01–KT05 có bằng chứng local. Direct base-table DML bị chặn; còn spot-check UI bằng trình duyệt và hosted. KT06 phần đơn/FK lịch sử ở mốc sau |
| C2 — Tồn theo kho và lịch sử | Có migration/RPC/API/UI cho phân bổ, list tồn/ledger, IN/OUT/ADJUSTMENT; Supabase local Auth/JWT/PostgREST 38/38 pass; PostgreSQL 17 kiểm concurrency, idempotency, grants, race ngừng kho và fault-injected rollback | KT20/KT27 có bằng chứng local Supabase/PostgreSQL; roles thật qua JWT và rollback qua BFF/PostgREST đã kiểm. Guard kho KT21–KT22 đã kiểm raw PostgreSQL; UI browser flow và KT28 (C4) còn mở |
| C3 — Đơn nháp và snapshot | Có DB/RPC, HTTP và tab "Đơn hàng"; 11/12/2026 runner local qua BFF/JWT đạt KT06–KT08, KT16–KT17, KT26. 12/12/2026 sửa lỗi UI và kiểm trình duyệt local 30/30; bản sửa đã lên hosted 13/12/2026 | Đơn luôn có ít nhất một dòng, không trùng sản phẩm; không giữ/trừ tồn; snapshot, đổi khách/lấy giá mới, tổng chính xác từ dòng. KT07–KT08, KT16–KT17, KT26, xóa nháp KT21. UI nháp tối thiểu |
| C4 — Xác nhận, hoàn tất, hủy | Có DB/RPC transaction SALE/CANCEL, HTTP và UI chuyển trạng thái; race/rollback đã kiểm PostgreSQL; 11/12/2026 runner local qua BFF/JWT đạt KT09–KT15, KT18–KT19, KT28. 12/12/2026 sửa lỗi UI và kiểm trình duyệt local 30/30; bản sửa đã lên hosted 13/12/2026 | Transaction trạng thái/tồn/SALE/CANCEL, khóa sau xác nhận, retry không trừ/hoàn lần hai, cạnh tranh và lỗi giữa bước trên PostgreSQL thật. KT09–KT15, KT18–KT19, KT28; hoàn tất KT16/21/22. UI chuyển trạng thái |
| C5 — Elasticsearch nội bộ | Có outbox/worker/reload/UI (D049); KT23–KT25 đạt local 05/12/2026. Hosted 11/12/2026: KT23, KT24 và phần đồng bộ KT25 đạt 20/20; reload hai lần trên hosted chưa chạy (khóa loader hết hạn); worker hosted còn chạy tay | Ba index sản phẩm/khách/đơn riêng tư, quyền đọc/ghi riêng, mã chính xác ưu tiên, chuẩn phone, phân trang/detail DB; ES lỗi không hủy nghiệp vụ; retry/reindex hai lần không trùng/stale. KT23–KT25, UI tìm kiếm |
| C6 — Giao diện và nghiệm thu tổng | Các màn nội bộ, seed và hướng dẫn index đã có; 13/12/2026 đủ KT01–KT28 đạt trên local ([TESTING](TESTING.md)). Chưa chạy đủ 28 ca trên hosted | Nối đầy đủ màn nội bộ, loading/error/empty, seed sales có khai báo, hướng dẫn khởi tạo/khôi phục index; chạy độc lập đủ KT01–KT28, lưu actual/expected và bằng chứng dịch vụ thật |

Thứ tự: **C0 → C1 → C2 → C3 → C4 → C5 → C6**. Pha 1 chốt phần C0 cần cho C1/C2 rồi làm C1–C2; Pha 2 gồm C3–C4; Pha 3 gồm C5–C6. C0 tổng thể còn các quyết định phụ thuộc C5 và tiếp tục được rà trước phần liên quan. Không cần làm AI/chat/onboarding shop trước sales. C1–C5 có UI tối thiểu theo từng phần, không dồn toàn bộ UI đến C6. Không quy đổi test/mốc marketplace M0–M7 thành hoàn thành C0–C6.

## Kế hoạch giao hàng 3 tuần (16/11–06/12/2026)

Đây là mục tiêu nén ba tuần (16/11–06/12/2026), không phải cam kết lịch cứng. C1/C2 code, UI, Auth/JWT/PostgREST trên Supabase local và PostgreSQL thật đã có bằng chứng; còn spot-check UI bằng trình duyệt. Hosted Supabase dev endpoint chưa cấu hình và không được dùng production. Stack local đã áp 11 migration, kiểm JWT theo role và fault injection. Elasticsearch dev cần chuẩn bị song song Pha 2/3. Dành ngày cuối mỗi tuần cho tích hợp và buffer. Nếu cổng trễ, dời pha sau nhưng giữ nguyên yêu cầu và bằng chứng; không thay PostgreSQL thật bằng PGlite.

| Pha / tuần | Kết quả cuối tuần | Phụ thuộc | Cổng nghiệm thu |
|---|---|---|---|
| **Pha 1 — 16–22/11: C0 nền, C1, C2** | Chốt phần C0 cần cho C1/C2: requirements, ERD, bảng/quyền/constraint và migration review; C1/C2 API/BFF, Auth/JWT/PostgREST local và rollback đã có expected/actual. Còn spot-check UI bằng trình duyệt. Các quyết định C0 phụ thuộc C5 vẫn mở tới Pha 3. | Supabase local stack đã khởi động; migration history đã rà; không cần hosted credentials hoặc Elasticsearch cho Pha 1. Không dùng production. | KT01–KT05, KT20, KT27 và phần C1/C2 của KT21–KT22. JWT role allow/deny, direct DML, PostgREST và rollback đã kiểm trên local stack; UI browser spot-check còn mở. KT02 race code/SKU/phone, cạnh tranh tồn, retry key và hai thứ tự race ngừng kho/biến động đã có raw PostgreSQL evidence. KT06 phần đơn, KT07–KT19, KT23–KT26, KT28 thuộc pha sau. |
| **Pha 2 — 23–29/11: C3, C4** | Làm đơn DRAFT/dòng/snapshot/giá/tổng, sau đó xác nhận/hoàn tất/hủy cùng UI tối thiểu. | Pha 1 và Auth/JWT gate đạt; migration history dev đã rà. Mỗi mutation tồn và ledger cùng transaction; RPC chỉ mở sau khi rà quyền/idempotency. Mặc định mỗi transaction sửa một đơn; nếu thao tác nhiều đơn phải khóa tất cả order ID theo thứ tự UUID trước mutation và retry deadlock. | KT06–KT19, KT26, KT28 và phần C3/C4 KT21–KT22: xóa DRAFT nguyên tử; đủ tồn mới xác nhận; SALE/CANCEL đúng một lần; inactive dữ liệu chặn đơn mới nhưng không chặn hoàn tất/hủy đã xác nhận. Cạnh tranh/rollback phải kiểm trên PostgreSQL thật. |
| **Pha 3 — 30/11–06/12: C5, C6 và nghiệm thu** | Tạo ba index Elasticsearch riêng tư, đồng bộ/retry/reindex; hoàn thiện UI, seed được khai báo và hướng dẫn; chạy lại đủ 28 ca, sửa lỗi còn lại. | Pha 2 đạt; PostgreSQL/Auth dev và Elasticsearch dev hoạt động, quyền index riêng cùng kịch bản lỗi/khôi phục sẵn sàng. | KT23–KT25; KT01–KT28 chạy lại độc lập với expected/actual, lệnh, môi trường và bằng chứng. Race/rollback cần PostgreSQL thật; allow/deny cần JWT qua Auth/PostgREST; tìm kiếm phải thử lúc Elasticsearch ngừng và khi khôi phục. |

**Ranh giới bằng chứng:** `pnpm check` (gồm integration PGlite) và frontend build là kiểm tra cục bộ, không chứng minh PostgreSQL nhiều connection, quyền Auth hay giao dịch thật. Các ca race/rollback KT02, KT11, KT18–KT19, KT27–KT28 cần PostgreSQL dev thật; allow/deny cần JWT thật qua Auth/PostgREST; KT23–KT25 cần Elasticsearch dev thật. KT21–KT22 được chia theo phần dữ liệu có ở từng pha, nhưng chỉ kết luận toàn bộ sau khi đã chạy lại đủ KT01–KT28 độc lập ở Pha 3. Không chuyển trạng thái C1–C6 sang đạt nếu thiếu bằng chứng của cổng tương ứng.

## Những quy tắc xuyên suốt

- Giá VND nguyên 0..99999999999999 (NUMERIC(14,0)); quantity/delta và tràn tổng kiểm ở server/DB. Trần triển khai riêng ở SALES_DESIGN; không áp giá/quantity marketplace cũ.
- Tám bảng: categories, products, customers, warehouses, inventory, orders, order_items, stock_movements. Staff/outbox là kỹ thuật, không thay bảng nghiệp vụ. Hai PK ghép: inventory(kho,sản phẩm) và order_items(đơn,sản phẩm).
- DRAFT không giữ kho; CONFIRMED kiểm active và đủ mọi dòng rồi trừ một lần; COMPLETED không trừ thêm; hủy xác nhận hoàn kho gốc một lần. Không sửa nội dung từ CONFIRMED, không hủy COMPLETED hoặc mở lại CANCELLED.
- Tồn và ledger cùng transaction, khóa theo thứ tự ổn định giữa mọi mutation; request_key và UNIQUE ngăn lặp. SALE/CANCEL đúng kho/sản phẩm/lượng của đơn. Gây lỗi giữa bước để kiểm rollback.
- Snapshot không đổi theo hồ sơ nguồn, tổng tính từ dòng không lưu cột tổng; Elasticsearch không quyết định giá/tồn/trạng thái. FK lịch sử RESTRICT/NO ACTION, không xóa dây chuyền.
- Auth không bắt buộc theo đề bài không có nghĩa tắt RLS/mở API riêng tư. Staff do nguồn quyền tin cậy cấp, không metadata/shop role. Không tự sửa cloud/history/production.

## Trạng thái bàn giao sau Pha 1

1. Core C1/C2, API/BFF và UI đã có; 38/38 kiểm tra Auth/JWT/PostgREST thật trên Supabase local cùng unit/integration/build pass. Bằng chứng tại [TESTING](TESTING.md).
2. Chưa kiểm màn `/internal/sales` bằng trình duyệt; hosted dev endpoint chưa cấu hình. Không dùng production hoặc fixture bootstrap làm bằng chứng Auth.
3. Tiếp theo spot-check UI, rồi làm C3/C4 theo Pha 2; không đổi requirements hoặc làm lấn marketplace/chat.

Prompt gợi ý:

> Đọc AGENTS, README, ROADMAP, REQUIREMENTS, SALES_DESIGN, API và TESTING. Tiếp tục từ code C1/C2; không viết lại requirements. Supabase local Auth/JWT/PostgREST đã đạt 38/38; kiểm UI `/internal/sales` bằng trình duyệt, ghi actual và lỗi tìm được. Sau đó bắt đầu C3/C4 theo KT06–KT19, KT26, KT28; mọi mutation tồn cùng ledger trong transaction, có kiểm PostgreSQL thật. Không dùng production; cập nhật roadmap theo bằng chứng.

## Bằng chứng và giới hạn

Ngày 16/11, C1/C2 có kiểm PGlite, raw PostgreSQL 17.11 và Supabase local thật: migration chain, unique race, concurrency, Auth/JWT/PostgREST theo role, DML/RLS, idempotency và fault-injected rollback; xem [TESTING](TESTING.md). Chưa kiểm hosted endpoint hoặc UI bằng trình duyệt. C5 được phép thiết kế theo requirements và D041 nhưng chưa có index hay credential sales, không tự xuất PII thật. Các runner marketplace/chat không chứng minh sales.

Mỗi milestone cần ghi mã đã có, lệnh thực chạy, môi trường, expected/actual và phần chưa kiểm. Nghiệm thu đồ án khác production: vận hành còn cần quyền, rate limit, giám sát, backup/restore và ủy quyền deploy riêng. [Roadmap cũ](reference/ROADMAP-marketplace-20261012.md) chỉ lưu lịch sử.
