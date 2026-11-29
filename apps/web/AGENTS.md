<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Backend bán hàng nội bộ

Tuân thủ `../../AGENTS.md` là nguồn quy tắc chung. Đọc `../../docs/REQUIREMENTS.md`, `../../docs/API.md` và `../../docs/SALES_DESIGN.md` khi làm sales. Module hiện có ở `src/server/sales`; route dùng catch-all `src/app/api/v1/[...segments]/route.ts`. Không tạo app mới hoặc dùng RPC commerce để thay nghiệp vụ sales. Next.js ở đây là BFF/API, frontend Vite riêng; UI nội bộ `/internal/*` là kế hoạch, chưa triển khai.

Khi bàn giao ghi rõ mã KT, kiểm tra cục bộ và phần Auth/PostgREST/PostgreSQL đồng thời chưa kiểm chứng. Không sửa block Next.js được sinh tự động ở trên.
