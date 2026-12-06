# Quản lý bán hàng nội bộ — đồ án cơ sở dữ liệu

**Cập nhật 05/12/2026:** HTTP `/api/v1/sales/orders` và tab "Đơn hàng" tại `/internal/sales` đã có. Supabase **local** (đã áp 14/14 migration): runner Auth/JWT/BFF/PostgREST 53/53; trình duyệt đi luồng tạo → sửa → xác nhận → hoàn tất. Hosted chưa kiểm. C3/C4 chưa đóng cổng nghiệm thu. Tìm kiếm sales C5 đã có mã và đạt KT23–KT25 trên local; cách nạp index xem [INTEGRATIONS](docs/INTEGRATIONS.md). Các ghi chú cũ hơn bên dưới là lịch sử.

Cập nhật CSDL 30/11/2026: **đã áp dụng RPC đơn hàng C3/C4 lên Supabase hosted**, xác minh 12/12 bảng sales RLS và giữ nguyên dữ liệu cũ. HTTP/UI đơn hàng và JWT staff cho RPC mới còn cần nối/kiểm. [Biên bản áp dụng](docs/SALES_ORDERS_HOSTED_DEPLOYMENT.md).

Dữ liệu sales mới nhất 29/11/2026: **7.803 sản phẩm** có liên kết nguồn, 5 danh mục, 1 kho, 7.803 tồn bằng 0; giữ nguyên 100 sản phẩm cũ và đầy đủ 70 tên nguồn dài. Giá VND mẫu đồ án. [Biên bản nhập đầy đủ](docs/SALES_CATALOG_FULL_IMPORT.md) · [Cách dự án hoạt động](docs/HOW_SHOPBASE_WORKS.md). Chưa hoàn tất đơn/Elasticsearch sales hoặc cấp staff.

Chuẩn nghiệp vụ hiện hành: [REQUIREMENTS](docs/REQUIREMENTS.md), chuyển từ [file nguồn CSDL](docs/reference/csdl-requirements.docx). Hệ thống phục vụ nhân viên của **một công ty**, quản lý sản phẩm, khách hàng, nhiều kho, tồn và đơn. Khách không trực tiếp đặt hàng và không cần tài khoản. Tiếng Việt, VND nguyên; một đơn xuất từ một kho.

## Trạng thái đã kiểm kê — 16/11/2026

- Đã đổi baseline và có thiết kế tám bảng, roadmap **C0–C6**, nghiệm thu **KT01–KT28**.
- C1 có backend và UI nền cho `categories`, `products`, `customers`, `warehouses`; chuẩn hóa, CRUD, phân trang, active/delete và quyền staff.
- C2 có API/UI phân bổ tồn, list tồn/ledger và IN/OUT/ADJUSTMENT; migration dùng RPC để cập nhật tồn và ledger nguyên tử, chống replay/xung đột `request_key`.
- `pnpm check`, frontend build và Supabase local Auth/JWT/PostgREST đạt; runner thật kiểm manager/sales/warehouse, anon/nonstaff/inactive, RLS/DML, C1/C2 và PostgreSQL rollback (**38/38**). Không có hosted Supabase endpoint cấu hình; không chạm production.
- C3/C4 đã có phần DB/RPC đơn hàng và kiểm thử cô lập; HTTP/UI đơn hàng chưa nối. Elasticsearch sales và nghiệm thu đủ KT01–KT28 còn lại. Xem [CSDL đơn hàng](docs/SALES_ORDER_DATABASE.md). Stack Supabase local đã áp 11 migration; xem [TESTING](docs/TESTING.md) để biết fixture bất biến còn lại và phần UI chưa kiểm bằng trình duyệt.

## Điểm vào tài liệu

| Tài liệu | Mục đích |
|---|---|
| [REQUIREMENTS](docs/REQUIREMENTS.md) | Nguồn nghiệp vụ, tám bảng, 28 ca nghiệm thu; không tự sửa baseline |
| [ROADMAP](docs/ROADMAP.md) | Thứ tự triển khai, trạng thái và bước tiếp theo |
| [DEMO_GIUA_KY](docs/DEMO_GIUA_KY.md) | Tiến độ giữa kỳ, ràng buộc tám bảng, chạy demo, dàn ý slide, việc còn thiếu để deploy |
| [OVERVIEW](docs/OVERVIEW.md), [FEATURES](docs/FEATURES.md) | Phạm vi và các luồng bắt buộc |
| [DATABASE](docs/DATABASE.md), [SALES_DESIGN](docs/SALES_DESIGN.md) | Quan hệ, ràng buộc, thiết kế triển khai và quyền |
| [ERD](docs/ERD.md) | Sơ đồ tham chiếu từ migrations, kèm bằng chứng PostgreSQL cô lập; không chứng minh schema đã áp dụng lên Supabase |
| [API](docs/API.md), [INTEGRATIONS](docs/INTEGRATIONS.md) | API thực có, hợp đồng dự kiến và ranh giới dịch vụ |
| [DESIGN](docs/DESIGN.md), [CODEBASE](docs/CODEBASE.md) | UI nội bộ và cấu trúc code hiện có |
| [SECURITY](docs/SECURITY.md), [TESTING](docs/TESTING.md) | Bất biến, quyền và bằng chứng nghiệm thu |
| [DECISIONS](docs/DECISIONS.md) | Quyết định nghiệp vụ/kỹ thuật, lịch sử thay đổi |
| [AGENTS](AGENTS.md), [CLAUDE](CLAUDE.md), [CODEX](CODEX.md) | Quy tắc coding agent; AGENTS là nguồn chung |
| [GIT_WORKFLOW](docs/GIT_WORKFLOW.md) | Thao tác Git theo quy tắc AGENTS |

## Stack và kiểm tra cục bộ

Giữ pnpm workspace, TypeScript/Zod, Next.js BFF tại `apps/web`, Vite/React tại `frontend`, Supabase PostgreSQL/Auth và Elasticsearch. Không tạo app mới, đổi lockfile hoặc tái dùng state machine marketplace cho sales.

Yêu cầu Node.js >=22.12 và pnpm 12.8.1 theo `package.json`. Không dùng `npm install`.

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm --dir frontend build
```

Nếu thiếu pnpm, dùng `npx --yes pnpm@12.8.1 <lệnh>`. `pnpm check` chạy typecheck, unit, integration PGlite và backend build; **không** chạy nghiệm thu sales với dịch vụ thật.

Chạy hai tiến trình riêng:

```bash
pnpm dev
pnpm --dir frontend dev
```

BFF tại port 3000 là API; frontend tại port 5175 có màn nội bộ tại `/internal/sales` sau đăng nhập. Cấu hình backend theo `.env.example` vào `apps/web/.env.local`, frontend theo [frontend/README](frontend/README.md). Không đưa secret vào chat hoặc biến public.

## Môi trường và bước tiếp theo

1. Spot-check `/internal/sales` bằng trình duyệt trên Supabase local; hosted dev endpoint chưa cấu hình và không dùng production.
2. Tiếp tục C3 nháp/snapshot → C4 xác nhận/hủy → C5 tìm kiếm → C6 nghiệm thu đủ 28 ca. Xem [ROADMAP](docs/ROADMAP.md).

`pnpm dev:setup` có side effect khởi động dịch vụ, ghi cấu hình và apply migration local; chỉ chạy khi được phép sau rà script/history. `pnpm dev:verify` hiện kiểm marketplace/chat, **không phải** runner nghiệm thu sales. [LOCAL_DEV](docs/LOCAL_DEV.md) giữ hướng dẫn này với cảnh báo phạm vi.

Project Supabase cũ có lịch sử apply thủ công; không replay migration hoặc dùng `db push/reset` để sửa history. Không chạy `supabase/tests/bootstrap.sql` lên Supabase thật. Chưa đủ điều kiện kết luận production-ready; deploy và dữ liệu thật cần ủy quyền riêng.

## Phạm vi cũ được giữ lại

Marketplace nhiều shop, catalog Amazon, chat, Storage và Auth cũ tiếp tục tồn tại, không bị xóa hay đổi nghĩa. Caption AI, thanh toán trực tuyến, vận chuyển, thuế/giảm giá và trả hàng sau giao không thuộc nghiệm thu này. Catalog nguồn không tự trở thành hàng có tồn.

Các bản `docs/*-marketplace-baseline.md`, [roadmap marketplace lưu trữ](docs/reference/ROADMAP-marketplace-20261012.md), [COURSE_COMMERCE](docs/COURSE_COMMERCE.md), [CATALOG_API](docs/CATALOG_API.md), [AUTH_INTEGRATION](docs/AUTH_INTEGRATION.md) và [CHAT_DEV_ACCEPTANCE](docs/CHAT_DEV_ACCEPTANCE.md) chỉ phục vụ bảo trì hoặc tra cứu bằng chứng cũ, không bổ sung yêu cầu vào đồ án CSDL.
