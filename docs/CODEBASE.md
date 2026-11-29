# Codebase hiện có và ranh giới sales

Đồng bộ 08/11/2026. Không còn là đề xuất bootstrap repository mới. Chuẩn nghiệp vụ [REQUIREMENTS](REQUIREMENTS.md), kế hoạch [ROADMAP](ROADMAP.md), thiết kế [SALES_DESIGN](SALES_DESIGN.md). [Bản marketplace cũ](CODEBASE-marketplace-baseline.md) chỉ tham khảo.

## Stack đang giữ

pnpm workspace, Node >=22.12, pnpm 12.8.1 theo package.json; TypeScript strict, Next.js BFF, Zod, Supabase JS/PostgreSQL/Auth; frontend Vite/React riêng; Vitest/PGlite. Elasticsearch đã có tích hợp catalog cũ, chưa có ba index sales. Không tự đổi stack/lockfile, thêm Tailwind/shadcn/Playwright dependency hoặc tạo app/worker rỗng để khớp sơ đồ đề xuất.

## Bản đồ mã đã kiểm kê

```text
AGENTS.md / CLAUDE.md / CODEX.md     # nguồn chung và hướng dẫn từng công cụ
apps/web/src/app/api/v1/[...segments]/route.ts  # catch-all BFF
apps/web/src/server/sales/
  contracts.ts                    # chuẩn hóa/DTO C1 và phân trang
  http.ts                         # handler bốn resource C1
  supabase.ts                     # adapter RPC sales
frontend/                         # Vite/React hiện có, chưa UI internal
packages/contracts/               # contracts dùng chung hiện có
packages/domain/                  # domain/errors dùng chung
supabase/migrations/202610290001_sales_foundation.sql
supabase/tests/                   # bootstrap nhúng/verifier, không seed production
tests/integration/sales.test.ts   # PGlite C1
tests/integration/migration-chain.test.ts
scripts/                          # runner và công cụ cũ, xem side effect trước dùng
docs/                             # requirements/thiết kế/bằng chứng
```

Sales dùng schema `sales` và `/api/v1/sales/*`, không đặt lại tên trạng thái/bảng commerce để giả đạt đề bài. C1 có bốn bảng nền + staff, chưa có tồn/đơn/ledger/UI nội bộ. Tên UI `/internal/*` là thiết kế, không route đã có. Không migrate catalog Amazon/commerce thành dữ liệu sales tự động.

## Trách nhiệm các lớp

- Route/handler: xác thực, Origin, bounded JSON, schema allowlist, gọi adapter và trả lỗi an toàn.
- Adapter/RPC: JWT người dùng; quyền staff, state machine, constraints và transaction tại DB. Không ghép nhiều request DB rồi coi là transaction.
- Domain/contracts: quy tắc và kiểu rõ, không `any` né validation; tái sử dụng AppError/Zod/parseBody/Auth hiện có.
- UI: form/table/loading/error, không nguồn quyết định giá/tồn/role; không import secret/server adapter.
- C5 worker tương lai: outbox/retry/version/index riêng tư, scope key tối thiểu; không tự chạy nền hay dùng worker marketplace để nghiệm thu sales.

## Quy ước

Identifier/comment tiếng Anh, UI/bàn giao tiếng Việt. Timestamps TIMESTAMPTZ/UTC, hiển thị Asia/Ho_Chi_Minh. Tiền tính NUMERIC/BigInt hoặc integer có kiểm tràn, không float; tổng từ snapshot dòng, dự kiến decimal string theo SALES_DESIGN. UUID không thay authz. DTO strict, trạng thái/giá/role server quyết định. Log request ID và lỗi đã lọc, không body chứa PII/token.

Next.js có hướng dẫn riêng tại `apps/web/AGENTS.md`; đọc guide đúng phiên bản trước sửa code. Không chuyển frontend sang Next chỉ vì package Next đang có.

## Scripts đã có và giới hạn

`pnpm dev`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`, `pnpm check`; frontend chạy/build bằng `pnpm --dir frontend dev` / `pnpm --dir frontend build`.

`dev:setup`, `dev:local`, `dev:verify`, `dev:realtime` là quy trình local cũ có side effect; xem [LOCAL_DEV](LOCAL_DEV.md). `dev:verify` không kiểm sales, `dev:realtime` ngoài phạm vi CSDL. Chưa có runner sales PostgreSQL/JWT thật được xác nhận; bổ sung có kiểm chứng ở C1, không đưa lệnh tưởng tượng vào docs.

Môi trường dev/seed tách dữ liệu thật, không tự reset/deploy. CI/build không thay nghiệm thu dịch vụ thật; [TESTING](TESTING.md) phân biệt rõ từng loại bằng chứng.
