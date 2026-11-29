# Bàn giao cho Codex CLI — 29/11/2026

## Điểm bắt đầu

Repository: `/home/nguyenduy/Documents/Projects/shop-base-ai`, nhánh `new`.
Working tree có nhiều thay đổi có sẵn của chủ dự án và các thay đổi trong phiên desktop. Chưa commit/push. Kiểm tra diff; không reset, checkout đè, stash hoặc xóa file untracked.

Đọc theo thứ tự: `AGENTS.md`, `CODEX.md`, `README.md`, `docs/REQUIREMENTS.md`, `docs/ROADMAP.md`, rồi các tài liệu liên quan. Đây là context bàn giao, không thay thế quy tắc và yêu cầu nghiệp vụ. Lệnh shell dùng tiền tố `rtk` theo `/home/nguyenduy/.codex/RTK.md`.

Tài liệu trạng thái mới nhất:

- [Cách dự án hoạt động](HOW_SHOPBASE_WORKS.md).
- [Nhập đủ 7.803 sản phẩm](SALES_CATALOG_FULL_IMPORT.md).
- [Đợt nhập 100 sản phẩm ban đầu](SALES_CATALOG_IMPORT.md).
- [Triển khai schema hosted](SALES_HOSTED_DEPLOYMENT.md).
- [Quyết định D043–D045](DECISIONS.md).

## DB thật đã sửa

Đúng project Supabase **shopbase**, ref **`rbhqkpjvbnuhhfhwrhdo`**. Dashboard có nhãn PRODUCTION. Database PostgreSQL, trạng thái healthy ở lần kiểm tra; không cần khôi phục hoặc restart.

Connector của phiên desktop không có quyền project này và trả một project khác; đã thao tác bằng Dashboard đăng nhập đúng tài khoản. Khi dùng CLI/MCP mới, phải xác minh project ref và quyền trước khi thao tác, không suy ra trạng thái Shopbase từ project khác.

Đã áp dụng thủ công trong transaction và xác minh hosted:

- 8 bảng nghiệp vụ trong `sales`: categories, products, customers, warehouses, inventory, orders, order_items, stock_movements.
- 3 bảng kỹ thuật: staff, catalog_import_batches, product_catalog_sources. Tổng 11 bảng sales đều bật RLS; không mở đọc anon hoặc direct DML authenticated.
- RPC C1 `public.sales_api(jsonb)` và C2 `public.sales_inventory_api(jsonb)` đã có, kiểm quyền từ staff. Không tự cấp staff từ metadata/shop role.
- 7.803 sản phẩm sales, 5 danh mục, 1 kho `DA-KHO-01`, 7.803 dòng inventory, tổng tồn 0 và 7.803 liên kết nguồn.
- Hai batch: 100 ban đầu + 7.703 bổ sung. Transaction kiểm bản ghi sản phẩm/tồn cũ không thay đổi.
- Catalog gốc giữ 20.000 sản phẩm, 7.803 có giá, 12.197 thiếu giá.
- Khách/đơn/dòng đơn/ledger/staff vẫn 0. Không có hàng nhập thực tế, không tạo khách/đơn giả hoặc cấp quyền nhân viên.
- Giá sales là COURSE_DEMO: giả định 25.000 VND/USD, làm tròn lên 1.000 đồng; không phải tỷ giá hiện hành hoặc giá bán đã duyệt.
- 70 tên dài có tên hiển thị <=200 ký tự và dấu …; nguyên văn giữ trong nguồn/mô tả. Không nới giới hạn tên theo requirements.

## Các file SQL liên quan

Đã áp dụng hosted; không replay nguyên chain:

1. `supabase/migrations/202610290001_sales_foundation.sql`
2. `supabase/migrations/202611150001_sales_erd_alignment.sql`
3. `supabase/migrations/202611160001_sales_inventory_api.sql`
4. `supabase/migrations/20261129102949_sales_catalog_provenance.sql`
5. `supabase/migrations/20261129104212_sales_catalog_full_import_policy.sql`

Seed được khai báo riêng, không tự chạy qua config:

- `supabase/seeds/sales_catalog_course.sql`: đợt 100.
- `supabase/seeds/sales_catalog_all_priced.sql`: mở rộng đủ 7.803.

Seed idempotent không refresh giá/tên/tồn đã thay đổi. Bundle DDL không phải idempotent. DB có lịch sử SQL thủ công; không tự tạo/repair history CLI giả, db push/reset toàn chain hoặc chạy lại CREATE/ALTER đã áp dụng. Đối chiếu receipt/schema trước khi đồng bộ lịch sử. Tạo migration bổ sung thay vì sửa migration đã áp dụng.

`supabase/tests/bootstrap.sql` và `supabase/tests/sales_catalog_expand_fixture.sql` chỉ dùng local test, tuyệt đối không chạy lên hosted. Không tự biến catalog thành tồn dương.

## Ứng dụng hiện tại

React/Vite frontend port 5175, Next.js BFF port 3000. Trang chủ đọc catalog nguồn; `/internal/sales` đọc sales qua Auth và RPC. Nhập sales chưa thay API trang chủ thành luồng bán theo tồn. Giá hiển thị catalog có thể khác giá mẫu sales.

`apps/web/.env.local` đã được tạo cho project đúng bằng URL và publishable key; file được gitignore. Không in nội dung env hoặc key. Không có cấu hình Elastic local đầy đủ trong lần kiểm tra.

API đã kiểm ở phiên desktop:

- Catalog: HTTP 200, total=7.803, engine=supabase.
- Search: HTTP 503 SEARCH_UNAVAILABLE (Elastic local chưa cấu hình).
- Sales không JWT: HTTP 401 UNAUTHENTICATED đúng cổng bảo vệ.

Lúc ghi bàn giao, không thấy port 3000/5175 đang lắng nghe. Nếu cần mở app, chạy hai terminal tại repository:

```bash
rtk proxy pnpm dev
```

```bash
rtk proxy pnpm --dir frontend dev
```

Không chạy `dev:setup` hoặc reset DB để chỉ mở giao diện. `apps/web/next-env.d.ts` có thay đổi đường dẫn `.next/dev` do Next dev sinh; không nhầm với thay đổi nghiệp vụ.

## Kiểm thử đã thực chạy

```bash
rtk proxy pnpm exec vitest run tests/integration/sales-catalog-import.test.ts tests/integration/sales.test.ts tests/integration/sales-inventory.test.ts
rtk proxy pnpm typecheck
```

Kết quả 3 file, **20/20** ca liên quan pass; typecheck pass. PostgreSQL 17 cô lập kiểm full import/replay: 7.803 sản phẩm/liên kết/tồn bằng 0, nguồn fixture 7.808 không đổi. Không dùng fixture trên hosted. Container riêng `shopbase-schema-audit-20261129` đã dừng; không tác động container dự án khác.

20 ca này không phải nghiệm thu đủ KT01–KT28. Chưa kiểm hosted JWT/UI bằng tài khoản staff; C3/C4 đơn hàng và C5 Elasticsearch sales chưa hoàn tất.

## Công việc tiếp theo

Chủ dự án đang chuyển sang Codex CLI để tiếp tục; chưa giao tự động hoàn thành toàn roadmap hoặc push/deploy.

Khi nhận yêu cầu tiếp: xác định tài khoản/quyền staff cần dùng, kiểm C1/C2 bằng UI thật; rồi triển khai C3/C4 theo requirements (nháp/snapshot/xác nhận/hoàn tất/hủy, transaction tồn-ledger, idempotency và concurrency), sau đó C5 ba index sales riêng tư, đồng bộ/retry/reindex, cuối cùng nghiệm thu KT01–KT28. Không tự gán quyền cho tài khoản chưa được chỉ định, phát sinh email/SMS hoặc tạo giao dịch/dữ liệu khách thật để test.

Bằng chứng SQL/hash/ảnh/AX/JSON/CSV nằm ngoài repo tại `/home/nguyenduy/Downloads/csdl-slide/kiem-tra-csdl/`; bản mới nhất `nhap-toan-bo-7803-20261129/`. Folder slide chỉ là tài liệu và evidence, code dự án thực đã sửa trong repository này.
