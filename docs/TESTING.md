# Kiểm thử và nghiệm thu requirements CSDL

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
| KT02 | Mã sai và trùng đồng thời | Validation cục bộ; hai connection PostgreSQL đã thử race code/SKU/phone, mỗi cặp chỉ có một row; runner local kiểm BFF/PostgREST với JWT thật |
| KT03 | Phone hai dạng và sửa giữ phone | C1 PGlite; PostgreSQL race xác nhận hai phone tương đương chuẩn hóa chỉ tạo một row; runner Auth thật tạo khách hợp lệ, chưa lặp riêng ca sửa phone |
| KT04 | Phone không hợp lệ | C1 PGlite có; chưa gọi riêng DTO phone sai qua local BFF |
| KT05 | Tên/NFC/email/null | C1 PGlite có; runner local tạo DTO khách qua Auth/BFF/PostgREST thật nhưng không lặp toàn bộ ca NFC/email |
| KT06 | Lượng/giá sai, không lưu một phần | Giá DB/RPC và quantity schema có; lưu đơn/rollback nhiều dòng C3–C4 chưa có |
| KT07–KT08 | Nháp không trừ kho, dòng trùng, ít nhất một dòng | C3 chưa triển khai/nghiệm thu |
| KT09–KT15 | Xác nhận đúng kho, thiếu dòng rollback, retry/hủy/hoàn tất/khóa đơn | C4 chưa triển khai/nghiệm thu |
| KT16–KT17 | Snapshot, chủ động lấy giá, tổng chính xác | C3–C4 chưa triển khai/nghiệm thu |
| KT18–KT19 | Bán đồng thời và lỗi giữa bước | C4 chưa triển khai; cần PostgreSQL nhiều connection và fault injection |
| KT20 | Nhập/xuất/điều chỉnh/retry/ledger bất biến | C2 integration và PostgreSQL concurrency; local Supabase Auth/JWT/PostgREST kiểm IN/OUT, replay, conflict, stock âm, quyền role và ledger |
| KT21 | FK, xóa nháp/inventory/lịch sử | C1 FK category→product; C2 kiểm bỏ phân bổ khi tồn=0/no ledger và chặn khi có history; đơn DRAFT thuộc C3 |
| KT22 | Inactive, ngừng kho có điều kiện | C2 guard/race ngừng kho đã kiểm PostgreSQL; local JWT thật xác nhận staff inactive bị từ chối; confirm/completion thuộc C4 |
| KT23–KT25 | Search/phân trang, ES lỗi, khôi phục hai lần | C5 chưa triển khai/nghiệm thu |
| KT26 | Snapshot người nhận/đổi khách | C3 chưa triển khai/nghiệm thu |
| KT27 | Rollback thao tác kho | PGlite và fault injection PostgreSQL 17.11 thật qua BFF/PostgREST: lỗi insert ledger trả 409, quantity trước/sau bằng 0 |
| KT28 | Xuất thủ công cạnh tranh confirm và key khác nội dung | C4 chưa triển khai; C2 key replay/conflict có integration test, nhưng chưa có đua với confirm |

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
