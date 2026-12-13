# Kiểm thử và nghiệm thu requirements CSDL

**Cập nhật 05/12/2026:** HTTP `/api/v1/sales/orders` và tab "Đơn hàng" tại `/internal/sales` đã có. Supabase **local** (đã áp 14/14 migration): runner Auth/JWT/BFF/PostgREST 53/53; trình duyệt đi luồng tạo → sửa → xác nhận → hoàn tất. Hosted chưa kiểm. C3/C4 chưa đóng cổng nghiệm thu. Các ghi chú cũ hơn bên dưới là lịch sử.

**C5 — thực chạy 05/12/2026, local:** `node scripts/verify-sales-search-local.mjs` (Supabase local đã áp `20261205160000`, Elasticsearch 9.5.4 TLS một node, BFF `next dev`, JWT thật, dữ liệu giả) đạt 20/20. KT23: SKU/mã đơn khớp chính xác đứng đầu, tên có và không dấu, phone `0…` và `+84…`, 12 kết quả qua 3 trang không trùng, từ khóa lạ trả 0; nonstaff 403; khóa search không ghi được, khóa worker không đọc/xóa index được. KT24: dừng Elasticsearch thì search 503, vẫn tạo/xác nhận đơn, lỗi `ES_UNAVAILABLE` được ghi và đồng bộ lại sau khi khôi phục. KT25: reload hai lần khớp số lượng nguồn, đơn nháp đã xóa không còn, đơn cũ giữ tên snapshot, giá/tồn đọc lại từ DB. Trình duyệt: tìm sản phẩm/khách để lập đơn nháp, tìm và mở đơn, thông báo lỗi khi Elasticsearch tắt, không tràn ngang ở 390px. Chưa kiểm: hosted, dữ liệu lớn/độ trễ, nhiều worker đồng thời trên PostgreSQL, mất kết nối giữa lúc reload (chỉ có unit test).

**Cập nhật CSDL 30/11/2026:** RPC đơn hàng C3/C4 và trigger/receipt đã áp dụng lên hosted Shopbase; xác minh 12/12 bảng RLS, quyền RPC và dữ liệu cũ không đổi. HTTP/UI đơn và JWT staff cho RPC mới chưa nghiệm thu. Xem [CSDL đơn hàng](SALES_ORDER_DATABASE.md) và [biên bản hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md); các trạng thái theo ngày cũ bên dưới là lịch sử.


Chuẩn duy nhất: [REQUIREMENTS §8](REQUIREMENTS.md), KT01–KT28. Mốc: [ROADMAP](ROADMAP.md). Bản test marketplace/AI/payment cũ giữ tại [TESTING-marketplace-baseline](TESTING-marketplace-baseline.md), không thay bằng chứng sales.

## Phân biệt bằng chứng

1. **Có mã**: migration/API/UI tồn tại; chưa đồng nghĩa test đạt.
2. **Kiểm cục bộ**: unit/HTTP dependency injection/PGlite, fixture có khai báo. PGlite một connection không thay nhiều connection PostgreSQL, Promise.all không chứng minh race DB.
3. **Nghiệm thu thật**: dev PostgreSQL/Supabase, JWT/Auth/PostgREST và Elasticsearch thực; test độc lập, expected/actual và đối chiếu dữ liệu DB.

Screenshot/build không chứng minh nghiệp vụ/quyền. Không dùng service-role cho mọi test rồi kết luận RLS đúng. Không giả thành công tích hợp, không tạo fixture hoặc chạy test gây lỗi trên production.

## Ma trận bao phủ hiện tại

| Ca | Phạm vi kiểm | Bằng chứng có / phần chưa kiểm |
|---|---|---|
| KT01 | Chuẩn hóa SKU/mã và trùng | C1 PGlite và PostgreSQL raw unique race; Auth/BFF/PostgREST local thật đã kiểm quyền và tạo danh mục |
| KT02 | Mã sai và trùng đồng thời | Hai connection PostgreSQL đã thử race code/SKU/phone, mỗi cặp chỉ có một row; 10/12/2026 mã sai bị từ chối 422 qua BFF local |
| KT03 | Phone hai dạng và sửa giữ phone | C1 PGlite; PostgreSQL race; 10/12/2026 qua BFF local: số dạng 0xxx trùng bị 409, sửa giữ số cũ đạt |
| KT04 | Phone không hợp lệ | C1 PGlite; 10/12/2026 qua BFF local: chữ cái, thiếu số, mã nước khác đều 422 và không lưu |
| KT05 | Tên/NFC/email/null | C1 PGlite; 10/12/2026 qua BFF local: tên rỗng/email sai 422; tên được chuẩn NFC và gộp khoảng trắng, email trống lưu NULL |
| KT06 | Lượng/giá sai, không lưu một phần | Giá C1 và quantity/total DB đơn đã kiểm PGlite; lỗi đơn không lưu một phần; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT07–KT08 | Nháp không trừ kho, dòng trùng, ít nhất một dòng | DB/RPC và PGlite đã kiểm; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT09–KT15 | Xác nhận đúng kho, thiếu dòng rollback, retry/hủy/hoàn tất/khóa đơn | DB/RPC đã kiểm PGlite và PostgreSQL nhiều connection; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT16–KT17 | Snapshot, chủ động lấy giá, tổng chính xác | DB/RPC snapshot/refresh/tổng có PGlite; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT18–KT19 | Bán đồng thời và lỗi giữa bước | PostgreSQL 17.11 cô lập đã kiểm tranh tồn và fault injection C4; xem bằng chứng 30/11 bên dưới; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT20 | Nhập/xuất/điều chỉnh/retry/ledger bất biến | C2 integration và PostgreSQL concurrency; local Supabase Auth/JWT/PostgREST kiểm IN/OUT, replay, conflict, stock âm, quyền role và ledger |
| KT21 | FK, xóa nháp/inventory/lịch sử | C1 FK category→product; C2 kiểm bỏ phân bổ khi tồn=0/no ledger và chặn khi có history; đơn DRAFT thuộc C3 |
| KT22 | Inactive, ngừng kho có điều kiện | C2 guard/race ngừng kho đã kiểm PostgreSQL; local JWT thật xác nhận staff inactive bị từ chối; confirm/completion thuộc C4 |
| KT23–KT25 | Search/phân trang, ES lỗi, khôi phục hai lần | Đạt local 05/12/2026 (xem đầu file). Hosted 11/12/2026: KT23, KT24 đạt; KT25 đạt phần đồng bộ thêm/sửa/xóa, **chưa chạy reload hai lần trên hosted** (khóa loader hết hạn) |
| KT26 | Snapshot người nhận/đổi khách | DB/RPC và PGlite đã kiểm; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| KT27 | Rollback thao tác kho | PGlite và fault injection PostgreSQL 17.11 thật qua BFF/PostgREST: lỗi insert ledger trả 409, quantity trước/sau bằng 0 |
| KT28 | Xuất thủ công cạnh tranh confirm và key khác nội dung | PostgreSQL cô lập đã kiểm OUT/confirm hai thứ tự và key khác nội dung; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |

Không đánh dấu ca đạt toàn bộ khi mới có phần nền. C6 phải chạy **riêng từng ca KT01–KT28** theo nguồn, không chỉ báo nhóm ở bảng này.

## Bằng chứng lịch sử C1 — 29/10/2026

`tests/integration/sales.test.ts` có 8 ca sales trên PGlite 0.5.8 với bootstrap Auth/role mô phỏng, không Supabase thật. Có kiểm:

- CRUD/detail/phân trang/active/delete bốn nhóm, chuẩn hóa, trùng mã/SKU/phone kể cả inactive, sửa giữ giá trị chính nó, customer code bất biến.
- Giá âm/lẻ/vượt trần/chuỗi bị từ chối trước coercion, không lưu bản ghi lỗi; quantity schema chặn 0/-1/1.5 (chưa có đơn).
- Manager CRUD, sales ghi customers, sales/warehouse đọc nền; mutation ngoài quyền/anon/inactive/không staff/direct DML/tự cấp staff bị chặn. HTTP list/validation/401/503 bằng dependency injection, không thay JWT thật.
- Migration-chain áp migration mới cùng chuỗi cũ trên DB nhúng trống. FK thực C1 chỉ products→categories, không chứng minh FK đơn/tồn/ledger.

Kết quả được ghi ở D040: `pnpm typecheck` đạt, `pnpm test` 154/154, `pnpm test:integration` 84/84 (11 file, 8 ca sales), `pnpm build` đạt. Đây là kết quả lịch sử, **không chạy lại trong lượt tài liệu 08/11/2026**. Ở thời điểm D040, chưa có bằng chứng apply sales lên Supabase hoặc local Supabase stack. Raw PostgreSQL Podman harness riêng được chạy ngày 16/11; xem các mục tiếp theo. Harness đó không có Auth/PostgREST.

## Kiểm tra migration-chain — 16/11/2026

Lệnh `pnpm exec vitest run tests/integration/migration-chain.test.ts`: **đạt, 1 test file/1 test**. Ca này áp toàn bộ migration lên PGlite rỗng và chạy verifier deployment; xác nhận migration mới chạy được trong harness nhúng. Riêng ca PGlite này không kiểm nhiều connection, race xóa đồng thời dòng cuối đơn, Auth/JWT thật hoặc trạng thái DB Supabase. Kiểm PostgreSQL raw riêng trong cùng ngày được ghi ngay dưới đây; vẫn chưa có nghiệm thu Supabase/Auth/PostgREST.

## Kiểm tra PostgreSQL 17 cô lập — 16/11/2026

Đã dùng container Podman `se2026-w3-smoke-postgres` (PostgreSQL 17.11) để tạo DB rỗng riêng `sales_validation_20261116`; bootstrap role/Auth và stub Storage/Realtime chỉ trong DB này, rồi áp các file `supabase/migrations/*.sql` theo thứ tự tên với `psql -v ON_ERROR_STOP=1`. Kết quả: toàn chuỗi migration đạt; có tám bảng nghiệp vụ cùng `sales.staff`; RLS bật trên cả chín bảng; spot check direct privilege cho `anon` SELECT inventory, `authenticated` INSERT orders và `service_role` INSERT stock_movements đều bị từ chối. DB sẵn có `test_w3_smoke` không bị thay đổi.

Kiểm tra ràng buộc đơn: tạo đơn hai dòng, chạy hai transaction PostgreSQL độc lập đồng thời xóa mỗi transaction một dòng. **Expected:** không giao dịch nào được để đơn rỗng. **Actual:** một transaction commit, transaction còn lại bị `ORDER_REQUIRES_ITEM`; còn đúng một dòng. Lần kiểm này chỉ xác nhận trigger giữ đơn có dòng, chưa xác nhận Auth/JWT/PostgREST, C2 API, idempotency hay concurrency trên các cặp tồn. Container được dừng sau lượt đó; sau đó được khởi động lại để chạy kiểm tra C1/C2 bên dưới rồi đã dừng lại. DB validation riêng vẫn nằm trong volume local.

## Kiểm tra C1/C2 PostgreSQL — 16/11/2026

Trên DB cô lập `sales_phase12_validation_20261116` (PostgreSQL 17.11; fixture tổng hợp), áp migration chain rồi thử bằng hai tiến trình `psql` độc lập:

| Ca | Expected | Actual |
|---|---|---|
| Cùng code danh mục hoặc SKU trong hai transaction | Một insert thành công, một UNIQUE conflict | Mỗi cặp có đúng một row; transaction còn lại nhận unique violation |
| Customer code khác nhau, phone `0912345678` và `+84 912-345-678` | Chuẩn hóa về cùng phone, một customer | Một row cho `+84912345678`; insert còn lại unique violation |
| Tồn 5, hai OUT `-4` đồng thời với key khác | Một thành công, một `INSUFFICIENT_STOCK` | Một bút toán thành công; tồn cuối 1, không âm |
| Cùng IN `+2`, cùng request_key và payload | Một insert; request còn lại replay | Một ledger row; một `replayed:false`, một `replayed:true`; tồn cuối 3 |
| Direct privileges | Không cho anon đọc inventory, authenticated sửa inventory, service_role ghi ledger | Cả ba quyền bị từ chối trong raw PostgreSQL harness |

PostgreSQL raw xác minh transaction/constraint/grant, không mô phỏng Supabase Auth. Tại thời điểm audit này Auth/JWT/PostgREST chưa được kiểm; kết quả Supabase local chạy sau đó nằm ở mục kế tiếp.

## Rà soát quyền và cạnh tranh C1/C2 — PostgreSQL 17.11, 16/11/2026

Để đối chiếu review DB, clone DB fixture tổng hợp sang `sales_phase12_audit_20261116` rồi chạy trên hai kết nối PostgreSQL độc lập; DB validation ban đầu không bị sửa:

| Ca | Expected | Actual |
|---|---|---|
| Authenticated actor không có dòng `sales.staff` gọi RPC list inventory | Bị từ chối | `insufficient_privilege`; điều kiện user và `is_active` nằm trong cùng `EXISTS` của `sales.allowed` |
| Biến động kho lấy khóa trước, sau đó mới ngừng kho | Mutation giữ khóa kho; ngừng kho thấy tồn mới và thất bại | IN commit; deactivation nhận `WAREHOUSE_IN_USE`; trạng thái cuối active, quantity 1, một ledger row |
| Ngừng kho lấy khóa trước, sau đó mới biến động | Kho ngừng thành công; mutation đọc trạng thái mới và thất bại | Deactivation commit; movement nhận `WAREHOUSE_INACTIVE`; trạng thái cuối inactive, quantity 0, không ledger row |
| Deferred order trigger khi tạo order + item | Commit thành công khi đơn có dòng | Insert/commit thành công; `SELECT ... FOR UPDATE` trong constraint trigger không gây SQLSTATE 0A000 |
| Hai transaction xóa mỗi bên một dòng cuối | Không transaction nào để đơn rỗng | Một commit; transaction kia nhận `ORDER_REQUIRES_ITEM`; còn một dòng |

Các fixture nằm trong DB clone local đã dừng cùng container; lượt rà soát này không dùng Supabase Auth/PostgREST. Nó xác nhận khóa hàng kho serialize thao tác C2 với ngừng kho; kết quả JWT/Auth/PostgREST local chạy riêng được ghi ngay dưới đây.

## Supabase local Auth/JWT/PostgREST — 16/11/2026

Khởi chạy Supabase CLI 3.1.0 trên Podman local; Auth (GoTrue 2.197.0), PostgREST 16.5 và PostgreSQL 17.11 đều là dịch vụ thật trong stack cục bộ. `supabase migration list --local` xác nhận đủ 11 migration hiện hành đã áp dụng vào DB local. Không link hoặc gọi hosted project.

Lệnh `node scripts/verify-sales-supabase-local.mjs`: **38/38 kiểm tra đạt**. Runner dùng signup/password grant và `/auth/v1/user` để tạo JWT cho manager, sales, warehouse, user không staff (có user_metadata giả role manager) và staff inactive; sau đó gọi Next BFF thật nối tới Supabase Auth/PostgREST local. Đã kiểm allow/deny, Origin, C1 create/list/customer, C2 allocate/IN/OUT/list, idempotency replay/conflict, tồn không âm, ledger history, anon, direct RPC, RLS với claims theo từng role và từ chối direct DML. PostgREST không expose schema `sales` (`PGRST106`); direct SQL INSERT/UPDATE với role authenticated bị từ chối `42501`.

Fault injection PostgreSQL: trigger tạm làm lỗi insert ledger sau khi RPC cập nhật tồn; PostgREST trả lỗi, inventory trước/sau không đổi. Trigger đã được gỡ. Runner đã xóa năm Auth user, profile và staff fixture; do ledger bất biến, hai bút toán tổng hợp vẫn còn trong DB local, tồn bằng 0, danh mục/sản phẩm/kho liên quan được đánh inactive. Không dùng dữ liệu người thật. Trình duyệt chưa được dùng để kiểm tra thao tác màn `/internal/sales`.

Lệnh runner không ghi JWT, password hoặc key ra log/file; chỉ chấp nhận endpoint loopback. Để chạy lại, Supabase local phải đang hoạt động với migration chain hiện tại. Kết quả này nghiệm thu dịch vụ local thật, không phải endpoint hosted và không đóng các ca KT chưa triển khai C3–C6.

## Đăng ký và đăng nhập trên Supabase local — 29/11/2026

Kỳ vọng và kết quả trùng khớp khi chạy `tests/e2e/password-local.mjs` bằng Chrome trên stack Podman riêng có đủ 13 migration, GoTrue 2.197.0, PostgREST 16.5 và PostgreSQL 17.11. Email sai định dạng bị từ chối trong cả hai biểu mẫu. Đăng ký hợp lệ trả ngay phiên Supabase, giữ phiên sau khi tải lại trang và yêu cầu đăng nhập lại sau khi đăng xuất. Mật khẩu sai và lỗi mạng đều giữ người dùng tại `/auth`; mật khẩu đúng mở `/profile`.

Với JWT thực của tài khoản mới, `GET /api/v1/me` trả `200` và đúng ID người dùng, còn `GET /api/v1/sales/categories` trả `403` vì chưa có quyền staff. Khi gọi `/api/v1/me` với tư cách khách, BFF trả `401`. Với truy vấn PostgREST nhắm tới hồ sơ của cả hai tài khoản thử nghiệm, mỗi JWT chỉ đọc được hồ sơ chính chủ. [Lệnh chạy kiểm thử](LOCAL_DEV.md#đăng-ký-và-đăng-nhập-cho-đồ-án).

## Kiểm tra workspace — 16/11/2026

| Lệnh | Expected | Actual |
|---|---|---|
| `pnpm check` | TypeScript, unit, integration và backend build đạt | Exit 0 ngày 16/11/2026; typecheck đạt, unit 158/158 (20 files), integration 89/89 (12 files), Next backend build đạt |
| `pnpm --dir frontend build` | Vite frontend build đạt | Exit 0 ngày 16/11/2026; 132 modules, production bundle tạo thành công |
| `node scripts/verify-sales-supabase-local.mjs` | Auth/JWT/BFF/PostgREST/RLS/rollback thật trên local | Exit 0; 38/38 kiểm tra; GoTrue 2.197.0, PostgREST 16.5, PostgreSQL 17.11; xem mục Supabase local ở trên |

`pnpm check` và frontend build là kiểm tra workspace. Runner Supabase kiểm Auth/JWT/PostgREST và BFF thật trên loopback; chưa kiểm endpoint hosted hoặc UI bằng trình duyệt.

## Chạy lại Supabase local — 10/12/2026

Lệnh `node scripts/verify-sales-supabase-local.mjs`, Supabase local trên Podman, dữ liệu giả. **Expected:** mọi ca đạt. **Actual:** lượt đầu 50 ca đạt rồi `503` ở đơn hàng vì volume local mới có 11/15 migration; sau `supabase migration up --local` (áp 4 migration còn thiếu) đạt, gồm các ca mới KT02–KT05 qua BFF.

Cùng ngày, một phiên kiểm tra độc lập chạy lại runner và bấm thử `/internal/sales` (CRUD bốn nhóm, kho, lịch sử). Phát hiện và đã sửa: lỗi nhập không nêu trường, lọc ngày kho theo UTC, nút trang sau ở đúng 20 dòng, lỗi mạng tiếng Anh, script seed trên Podman, thiếu index `orders(placed_at,id)`, danh sách bốn nhóm không trả `total`. Sau sửa, runner đạt **71/71**. Chưa kiểm hosted.

## Ca đơn hàng qua BFF — 11/12/2026

Lệnh `node scripts/verify-sales-supabase-local.mjs` (Supabase local, 17 migration, JWT thật, dữ liệu giả). Thêm `verifyOrderCases`: KT06–KT19, KT26, KT28 qua BFF; tồn và sổ kho đọc thẳng PostgreSQL. **Expected:** mọi ca đạt. **Actual:** **113/113** đạt. Ghi chú: KT11/KT18/KT28 gửi song song qua BFF; bằng chứng cạnh tranh hai backend PostgreSQL vẫn là mục 30/11. KT19 gây lỗi bằng trigger tạm theo `order_id`, đã gỡ sau ca. KT26 "kiểm tra trước khi lưu" là bước UI, chưa kiểm. Chưa chạy trên hosted.

## Bổ sung KT02, KT11, KT13, KT15 — 12/12/2026

Phần kiểm giao diện do Huyền làm để lại các ý phải gửi thẳng API. Lệnh `node scripts/verify-sales-supabase-local.mjs`, Supabase local + BFF + JWT thật. **Expected:** mọi ca đạt. **Actual:** **121/121**.

- KT02: hai yêu cầu tạo cùng mã cùng lúc cho danh mục, sản phẩm, kho, khách đều trả 201 và 409 `DUPLICATE`, database có đúng một dòng. SKU 40 ký tự được nhận, 41 ký tự bị 422.
- KT11: hai xác nhận đồng thời rồi gửi lại, tồn 10 → 7, đúng một `SALE`.
- KT13: hai yêu cầu hủy đồng thời rồi gửi lại, tồn về 10, đúng một `CANCEL`.
- KT15: đơn đã xác nhận từ chối sửa sản phẩm/lượng, kho, khách, người nhận, giá; đơn hoàn tất không hủy được; gửi lại hoàn tất không đổi tồn hay sổ kho; `completed_at` không trước `confirmed_at`.

Chưa chạy các ca này trên hosted.

## Sửa lỗi màn Bán hàng — 12/12/2026

Nguồn: danh sách lỗi 12/12 (L1–L9, V1–V14). **Môi trường:** Supabase local 18 migration, BFF và Vite chạy trên máy. **Expected:** mọi ca đạt.

- `pnpm check`: unit 183, integration 119 đạt (3 bỏ qua), build đạt.
- `node scripts/verify-sales-supabase-local.mjs`: **135/135** (chạy lại 13/12/2026, thêm KT21 xóa sản phẩm/kho đang được tham chiếu và KT22 ngừng kho tồn 0 còn đơn CONFIRMED), thêm lọc đơn theo khách/mã/ngày, lọc sổ kho theo mã đơn, thông báo nêu sản phẩm thiếu, vai trò của người gọi, mã 20 ký tự có khoảng trắng hai đầu.
- Trình duyệt Chrome với ba vai trò manager/sales/warehouse: **30/30** (kịch bản chạy một lần, không lưu trong repo).
- 13/12/2026, trình duyệt local thêm 6/6: V7 (khóa mã khách, báo sổ kho lệch), V11, KT21 (xóa khách/sản phẩm/kho đang được tham chiếu). V8, V9 chưa chạy với Elasticsearch thật.
- 13/12/2026, lô lỗi B1–B8 từ lần test toàn dự án: thêm liên kết Bán hàng nội bộ cho nhân viên, thông báo luôn trong tầm nhìn, cuộn tới form khi sửa, xóa lỗi cũ khi đổi bộ lọc đơn, phiếu kho sau khi mất phản hồi, ký tự NUL trả 422, màn từ chối cho tài khoản không phải nhân viên, tổng số dòng. Trình duyệt local 21/21 (1366px và 390px), B6 qua API đạt, `pnpm check` và build đạt.
- V8/B9, đã sửa 13/12/2026: BFF lấy các id đã xóa nhưng chưa đồng bộ (`sales_search_deleted`, migration `20261213000000`) và loại ngay trong truy vấn Elasticsearch. Local: xóa một khách ở trang 2 khi chưa đồng bộ, cả hai trang báo tổng 11. V9 đạt với Elasticsearch local.
- L1 trên hosted: đồng bộ tay 21 thay đổi, hàng đợi về 0; `QA-KH-02` và `QA-DH-02` tìm thấy qua web demo. Worker hosted vẫn phải chạy tay.
- V5 giữ nguyên: "Lấy giá mới" chỉ đổi giá, không đổi tên đã lưu trên đơn (REQUIREMENTS §2.3, KT16).

13/12/2026 đã áp migration `20261212000000_sales_screen_fields.sql` và `20261213000000_sales_search_pending_deletes.sql` lên `shopbase-demo`, rồi deploy API và web từ `main` (`ed5a9af`).

- Hosted, chỉ đọc, qua Chrome với tài khoản manager demo: đăng nhập, liên kết "Bán hàng nội bộ", danh sách đơn có tên khách và kho, tìm theo tiền tố `QA-DH` và `QA-KH` đạt; 0 lỗi trang. ACL hàm: chỉ `authenticated` gọi được `sales_whoami` và `sales_search_deleted`.
- Runner local sau khi gộp PR #5, #6, #7: **147/147**.
- **Chưa chạy trên hosted:** các thao tác ghi của bản mới (tạo, xác nhận, hủy đơn), vai trò sales và warehouse.

## Tìm kiếm trên hosted — 11/12/2026

Lệnh `node --env-file=data/local-dev/demo-hosted.env scripts/verify-sales-search-hosted.mjs`: Supabase `shopbase-demo`, Elastic Cloud Serverless, BFF đã deploy `shop-base-demo.vercel.app`, tài khoản staff demo. **Expected:** mọi ca đạt. **Actual:** **20/20**.

- KT23 qua BFF đã deploy: SKU chính xác lên đầu; tên có dấu và không dấu tìm cùng sản phẩm; 3 trang × 1 kết quả không trùng; điện thoại dạng `0…` và `+84…` ra cùng khách; mã đơn chính xác lên đầu và mở được chi tiết; từ khóa không tồn tại trả rỗng rõ ràng; không đăng nhập bị 401.
- KT24: Serverless không tắt được, nên BFF chạy trên máy và worker được trỏ tới địa chỉ ES không tồn tại, **database vẫn là hosted**. Tìm kiếm trả `503 SEARCH_UNAVAILABLE`; đơn vẫn tạo và xác nhận được; lần đồng bộ lỗi được ghi `ES_UNAVAILABLE`, sự kiện giữ trong hàng đợi; khi ES dùng lại được thì gửi lại và đơn tìm thấy.
- KT25 (phần đồng bộ): thêm, sửa, xóa khách và xóa đơn nháp, sau đồng bộ thì index khớp số bản ghi database (3/1/2), không còn bản đã xóa, đơn đã xác nhận giữ lịch sử. **Chưa chạy `reload` hai lần trên hosted**: khóa loader (hạn 1 ngày) đã hết, cần tạo khóa mới trên Elastic Cloud.
- Serverless cần vài giây sau đồng bộ mới tìm thấy tài liệu mới; script chờ 5 giây.
- Dữ liệu để lại: một đơn `KTH…-B` đã hủy (sổ kho không xóa được); tồn demo trở về như trước (AM17=12).

## Cổng nghiệm thu tích hợp C1/C2 còn lại

- Auth/JWT/PostgREST allow/deny, role và DML đã chạy trên Supabase local thật; chưa cấu hình hosted dev endpoint và không dùng production.
- Còn kiểm UI `/internal/sales` bằng trình duyệt qua BFF: phân trang/loading/error/empty và giữ input khi lỗi; quyền vẫn được enforce server/DB.
- KT06 phần đơn và KT07–KT19/KT23–KT26/KT28 còn deferred C3–C6, không gọi đạt toàn bộ.

## Lệnh kiểm tra thực có

```bash
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm --dir frontend build
pnpm exec vitest run tests/integration/sales-inventory.test.ts tests/integration/sales.test.ts tests/integration/migration-chain.test.ts
node scripts/verify-sales-supabase-local.mjs
```

Hoặc `pnpm check` cho bốn lệnh backend đầu. Script Supabase sales chạy riêng trên stack local đang hoạt động; `pnpm dev:verify` vẫn chỉ chạy verifier marketplace/chat. [LOCAL_DEV](LOCAL_DEV.md) mô tả side effect setup.

## Mẫu bằng chứng phải ghi mỗi ca

`Mã KT | ngày/commit | môi trường và phiên bản | fixture riêng | lệnh/thao tác | expected | actual | đối chiếu DB/index | pass/fail/chưa kiểm | blocker`.

Không đưa JWT, mật khẩu, phone/address thật vào báo cáo/log. Với race/rollback, đối chiếu orders, inventory, stock_movements trước/sau; test key retry cùng/khác nội dung và lỗi giữa bước. Search phải thử ngừng ES, khôi phục/nạp lại hai lần. UI kiểm bàn phím/focus, zoom 200%, 360/768/1280px và lỗi dịch vụ. Đạt đồ án không thay điều kiện vận hành/backup/restore/ủy quyền production.


## CSDL đơn hàng C3/C4 — thực chạy 30/11/2026

Migration mới `20261129174232_sales_order_transactions.sql`; hợp đồng và giới hạn
tại [SALES_ORDER_DATABASE](SALES_ORDER_DATABASE.md). Đây là phần database, chưa có
HTTP/UI hoặc nghiệm thu Supabase JWT/PostgREST cho RPC mới, chưa apply hosted.

| Lệnh / môi trường | Expected | Actual |
|---|---|---|
| `pnpm check` | Typecheck, unit, integration và BFF build đạt | Exit 0; 166 unit + 114 integration = **280 test**, build đạt |
| `pnpm --dir frontend build` | Build UI hiện có | Exit 0; cảnh báo chunk >500 kB, không phải lỗi build |
| `pnpm exec vitest run tests/integration/sales-orders.test.ts tests/integration/migration-chain.test.ts` | Snapshot, state, replay, quyền và chain hợp lệ | 18 ca đơn + 1 ca chain; đã chạy trong lượt pnpm check cuối |
| `python3 scripts/verify-sales-orders-postgres.py --container shopbase-orders-validation-20261130` | Chain/transaction/grants/race trên PostgreSQL nhiều connection | **27/27** đạt; PostgreSQL 17.11, DB mới `sales_orders_dee7db8eae09`, network none, dữ liệu tổng hợp |
| `supabase/tests/verify_sales_deployment.sql` qua harness | 12 bảng sales/RLS, grants/helper, đơn không rỗng, tổng/ledger hợp lệ | Đạt trên PGlite chain và PostgreSQL cô lập; chưa chạy hosted |

Runner kiểm DB rỗng trước apply, ghi filename/SHA-256 toàn bộ migration vào
`test_harness.migration_history`. Đây không phải history Supabase thật; Auth/Storage/
Realtime stub chỉ trong harness. Không sửa các container/database sẵn có của dự án.
Container validation riêng được dừng sau kiểm thử; không xóa dữ liệu kiểm tra.

| Mã KT / phần kiểm | Expected | Actual |
|---|---|---|
| KT06–KT08 | Reject lượng/dòng/giá client/tổng sai, nháp không trừ kho, không đơn rỗng | PGlite đạt, không lưu đơn hoặc phần sửa lỗi; PG xác nhận nháp không đổi tồn |
| KT09–KT11 | Đúng kho, một dòng thiếu rollback toàn đơn, confirm lặp trừ một lần | PGlite kiểm kho thứ hai không đổi; PG kiểm rollback dòng sau và hai connection/key chỉ một SALE |
| KT12–KT15 | Hủy nháp không đổi tồn; hủy xác nhận đúng một lần/từng dòng; khóa đơn, hoàn tất không trừ thêm | PGlite đạt; PG kiểm cancel lặp, đa dòng với key riêng, cancel tranh complete; ledger khớp |
| KT16–KT17, KT26 | Snapshot giữ nguyên tới thao tác rõ ràng, đổi khách lấy lại người nhận, tổng NUMERIC | PGlite đạt, gồm trần tổng và sửa nháp lỗi không thay bản gốc |
| KT18 | Hai đơn A=4 tranh tồn A=5 chỉ một thành công | PG hai backend thật, quan sát pg_blocking_pids; tồn cuối 1, đơn thua giữ DRAFT/không SALE |
| KT19 | Ghi SALE/CANCEL lỗi không lưu một phần | PG fault injection: tồn/trạng thái/ledger/receipt rollback; retry cùng key thành công một lần |
| KT21–KT22 | Không xóa dữ liệu tham chiếu; xóa nháp nguyên tử; inactive và ngừng kho được kiểm | PGlite FK/xóa/active đạt; PG hai thứ tự create-draft/deactivate-warehouse, không tạo nháp tại kho ngừng |
| KT28 | OUT=4 và confirm A=4 tranh tồn A=5, cùng key khác lượng xung đột | PG kiểm cả hai thứ tự với lock wait thật; chỉ một giảm tồn, cuối 1; key khác nội dung bị từ chối; 11/12/2026: runner local đạt các ca qua BFF/JWT thật (chưa kiểm UI/hosted) |
| Quyền/RLS | Chỉ manager/sales ghi đơn; warehouse đọc; outsider/inactive/anon không ghi; private helpers/receipts không lộ | PGlite và PG đạt; thử cấp SELECT tạm trong transaction vẫn đọc 0 dòng nhờ RLS, sau đó rollback grants |

Các nhóm trên ghi phần DB đã kiểm, **không đóng toàn bộ ca nghiệm thu ứng dụng**.
KT23–KT25 Elasticsearch, HTTP/BFF/UI đơn, JWT thật cho RPC mới và nghiệm thu độc lập
đầy đủ KT01–KT28 vẫn còn. Bằng chứng hosted 29/11 là lịch sử C1/C2/catalog, không
chứng minh migration đơn mới đã có trên hosted.


## Áp dụng và xác minh hosted C3/C4 — 30/11/2026

Sau lượt kiểm cô lập phía trên, đã áp dụng migration mới lên đúng Shopbase theo
ủy quyền; [biên bản, hash và dữ liệu trước/sau](SALES_ORDERS_HOSTED_DEPLOYMENT.md).
Verifier chạy trong transaction apply và độc lập sau commit đều đạt. Có 12/12 bảng
sales RLS, sales_order_api/trigger/receipt đúng cấu hình; fingerprint 13 bảng cũ
không đổi, source giữ 20.000 và sales giữ 7.803 sản phẩm/phân bổ tồn.

SQL role smoke (ROLLBACK) kiểm anon/nonstaff RPC và direct orders/receipt đều deny.
PostgREST HTTPS không JWT trả 401/42501 đúng quyền EXECUTE, xác nhận schema cache
đã nhận RPC mới. Đây chưa phải kiểm thử mutation bằng JWT staff: staff vẫn 0; không
tạo user/staff/khách/đơn/ledger thử trên hosted. HTTP/UI đơn, positive staff JWT
flow và toàn bộ KT01–KT28 vẫn chưa nghiệm thu. Advisor Center đã đọc, còn cảnh báo
intentional/ngoài phạm vi được ghi trong receipt, không tuyên bố toàn project sạch.

## Người bán đăng 20 sản phẩm — 13/12/2026

Nguồn: `ShopBase_20_san_pham_gia_dung_test.xlsx`. **Môi trường:** Supabase local, BFF và Vite trên máy, hai tài khoản người bán và hai shop thử; kịch bản chạy một lần, không lưu trong repo. **Expected:** đủ 20 sản phẩm, từng trường khớp file.

- **Actual:** 20/20 khớp tên, mô tả, SKU, giá; `price_vnd` là bigint, `image_urls` là mảng JSON chuỗi, tồn khớp sổ kho, ảnh WebP mở được. Giá dạng chữ, giá dưới 1.000, danh mục lạ, trường thừa đều 422. Shop 2 đọc, ẩn, tải ảnh vào shop 1 đều 404.
- Lỗi đã sửa: tải ảnh trên local luôn 503 vì `asset_ready` không nhận URL Storage local (migration `20261213100000`).
- Giới hạn: file không có tồn kho (đặt 20), danh mục đưa về `Home_and_Kitchen`, đơn vị không có chỗ lưu. Hosted cần chủ dự án đặt `MARKETPLACE_SERVICE_KEY` trên Vercel trước khi tải ảnh được.
- Người mua (local, qua giao diện): tìm, thêm giỏ và đặt một đơn COD hai shop đạt. Tìm marketplace khi Elasticsearch tắt chuyển sang đọc PostgreSQL; bảy từ khóa thử cho cùng tập kết quả với Elasticsearch. Trang chủ hiện thêm mục sản phẩm từ các shop khi có từ khóa.
- Web demo (13/12/2026): hai shop thử nghiệm, 20 sản phẩm đăng qua giao diện thật và được duyệt bằng tài khoản kiểm duyệt có MFA; tên, mô tả, giá, tồn và ảnh WebP khớp file nguồn; shop khác bị từ chối 404. Chưa thử đặt đơn marketplace trên web demo.

## Nghiệm thu KT01–KT28 trên local — 13/12/2026

Supabase local (PostgreSQL 17.11, 20 migration), Elasticsearch 9.5.4, BFF `next dev`, JWT thật, dữ liệu giả. **Expected:** mọi ca đạt. **Actual:**

- `node scripts/verify-sales-supabase-local.mjs`: **169/169**, gồm KT01–KT22 và KT26–KT28. Bổ sung bước còn thiếu của KT01, KT20, KT21 (xóa phân bổ có lịch sử, xóa nháp), KT22 (khách/sản phẩm/danh mục ngừng, kho còn hàng hoặc còn nháp, kho đã ngừng) và KT27.
- `node scripts/verify-sales-search-local.mjs`: **20/20**, KT23–KT25, có tắt container Elasticsearch và `reload` hai lần. Lượt đầu dừng ở bước chờ khởi động lại vì container không có healthcheck; đã đổi sang chờ một lượt tìm kiếm trả 200.

Các ca chạy qua API, dùng sản phẩm và đơn riêng nhưng chung một lượt chạy. Chưa chạy trên hosted: KT01–KT22, KT26–KT28 và phần `reload` hai lần của KT25.
