# Hồ sơ demo giữa kỳ — phạm vi, kiểm chứng và cách chạy

Ngày chốt: 05/12/2026. Bằng chứng ở mục 1–3 là trên **Supabase local + Elasticsearch local**. Cập nhật 06/12/2026: đã deploy bản demo (mục 6).

## 1. Tiến độ năm khối

| Khối | Đã có và đã kiểm trên local | Còn thiếu |
|---|---|---|
| 1. CSDL, dữ liệu nền | Tám bảng, ràng buộc ở mục 2; màn Danh mục, Sản phẩm, Khách hàng, Kho | Hosted chưa nghiệm thu lại |
| 2. Tồn kho | Phân bổ, nhập/xuất/điều chỉnh, tồn và lịch sử; ledger cùng transaction, không âm | Chưa nghiệm thu hosted |
| 3. Đơn nháp | Tạo/sửa/xóa nháp, chọn khách/kho, snapshot giá/người nhận, tổng; màn đơn hiện tồn tại kho | Chưa nghiệm thu hosted |
| 4. Tìm kiếm | Sản phẩm/khách/đơn theo mã/tên, phân trang, mở chi tiết đọc lại từ PostgreSQL; nạp/đồng bộ index | Chưa kiểm hosted; chưa tìm không dấu |
| 5. Demo và hồ sơ | Seed demo riêng, staff local, hướng dẫn chạy, dàn ý slide | Đã deploy web + BFF + Supabase dev; Elasticsearch hosted đã nối; đồng bộ index còn chạy tay (mục 6) |

Luồng demo (đăng nhập staff → tạo danh mục/sản phẩm/khách/kho → nhập 10 → tìm sản phẩm → mở chi tiết → lập nháp 3 cái → tổng 750.000 ₫, tồn vẫn 10) đã chạy tự động qua trình duyệt trên local ngày 05/12/2026: đạt, không lỗi trang, không tràn ngang ở 1280px và 360px.

## 2. Tám bảng và ràng buộc (đọc từ database local)

| Bảng | PK | FK (đều `ON DELETE RESTRICT`) | UNIQUE | CHECK chính |
|---|---|---|---|---|
| categories | id | — | code | — |
| products | id | category_id → categories | sku | current_price ≥ 0 (kiểu NUMERIC(14,0) chặn trần) |
| customers | id | — | code, phone | phone dạng `+84` và 9 chữ số |
| warehouses | id | — | code | — |
| inventory | (warehouse_id, product_id) | → warehouses, → products | — | quantity ≥ 0 |
| orders | id | customer_id → customers, warehouse_id → warehouses | code | 4 trạng thái; mốc thời gian khớp trạng thái và đúng thứ tự; mã, tên, phone, địa chỉ người nhận hợp lệ |
| order_items | (order_id, product_id) | → orders, → products | — | quantity 1..1.000.000; unit_price 0..99999999999999; tên snapshot 1..200 |
| stock_movements | id | (warehouse_id, product_id) → inventory; order_id → orders | request_key; (order_id, product_id, movement_type) cho SALE/CANCEL | delta ≠ 0 và đúng dấu theo loại; SALE/CANCEL phải có đơn, loại thủ công không có đơn; lý do 1..300 |

Cách giải thích khi bảo vệ:

- **PK ghép** ở `inventory` và `order_items`: một sản phẩm chỉ có một dòng tồn trong một kho và không lặp trong một đơn.
- **FK RESTRICT** giữ lịch sử: không xóa được bản ghi đang được tham chiếu; dùng "Ngừng" thay cho xóa.
- **UNIQUE** áp cả cho bản ghi đã ngừng; `request_key` làm cho thao tác gửi lại không ghi tồn hai lần.
- **CHECK** chặn ở database; chuẩn hóa dữ liệu và khóa hàng khi đổi tồn nằm ở trigger/RPC trong migration.

Sơ đồ: [ERD](ERD.md). Quy tắc nghiệp vụ: [REQUIREMENTS](REQUIREMENTS.md).

## 3. Chạy demo trên máy

```bash
pnpm dlx supabase@3.1.0 start                     # database và Auth local
docker compose -f compose.search.yml up -d --wait # Elasticsearch
APP_ORIGIN=http://localhost:5175 pnpm dev         # BFF cổng 3000
pnpm --dir frontend dev                           # giao diện cổng 5175
node scripts/seed-sales-demo-local.mjs            # staff và dữ liệu DEMO-*, chạy lại không cộng tồn
pnpm sales:search watch                           # đồng bộ index liên tục
```

Lần đầu cần cấu hình Elasticsearch (`pnpm sales:search setup`, rồi `reload`): xem [INTEGRATIONS](INTEGRATIONS.md). Tài khoản demo nằm ở `data/local-dev/demo-staff.json` (git bỏ qua). Mở `http://localhost:5175/internal/sales`.

Nạp/cập nhật index: `watch` (liên tục), `sync` (một lượt), `reload` (dựng lại rồi đổi alias), `status` (hàng đợi và lỗi).

Tìm kiếm ngoài phần nội bộ (đã nối trên local 05/12/2026, `/api/v1/search` trả `engine: elasticsearch`):

```bash
python3 scripts/import-amazon-elasticsearch.py        # 20.000 sản phẩm catalog
python3 scripts/configure-elasticsearch-search.py     # khóa chỉ đọc, ghi apps/web/.env.local
python3 scripts/configure-marketplace-elasticsearch.py
node --env-file=apps/web/.env.local scripts/marketplace-worker.mjs --reindex
```

Marketplace cần chạy worker định kỳ (`node scripts/run-local-dev.mjs` chạy kèm mỗi phút).

## 4. Kịch bản trình bày

1. Đăng nhập staff, mở `/internal/sales`.
2. Tạo danh mục, sản phẩm (giá 250.000), khách hàng, kho.
3. "Tồn kho": phân bổ sản phẩm vào kho (tồn 0), nhập 10; chỉ dòng lịch sử vừa ghi.
4. "Sản phẩm": tìm theo SKU, "Mở chi tiết".
5. "Đơn hàng": chọn khách, kho, thêm sản phẩm, số lượng 3, lưu nháp.
6. Chỉ tổng 750.000 ₫ và cột "Tồn tại kho" vẫn 10; quay lại "Tồn kho" xác nhận không có dòng bán.

Không trình bày như đã nghiệm thu: môi trường hosted, tải lớn, và các ca KT chưa có bằng chứng trong [TESTING](TESTING.md).

## 5. Dàn ý slide đúng phạm vi đã kiểm

1. Bài toán và phạm vi giữa kỳ (một công ty, nhiều kho, một kho mỗi đơn).
2. ERD tám bảng.
3. PK/FK/UNIQUE/CHECK (bảng mục 2).
4. Tồn kho và lịch sử: cùng transaction, không âm, chống ghi lặp.
5. Đơn nháp và snapshot: không giữ/trừ tồn.
6. Elasticsearch: outbox → worker → ba index; PostgreSQL là nguồn đúng; ES lỗi không hủy nghiệp vụ.
7. Demo (mục 4).
8. Giới hạn và việc tiếp theo: deploy, nghiệm thu hosted, chạy lại đủ KT01–KT28.

## 6. Deploy demo (06/12/2026)

| Thành phần | Nơi chạy |
|---|---|
| Giao diện | https://shop-base-demo.vercel.app (Vercel `shop-base-demo`, rewrite `/api` sang BFF) |
| BFF | Vercel `shop-base-api`, root `apps/web` |
| Database/Auth | Supabase `shopbase-demo` (gói free), đã áp 15 migration |
| Catalog công khai | Đọc từ project `shopbase` bằng khóa publishable; không ghi |
| Elasticsearch | Elastic Cloud Serverless (dùng thử), ba index sales; BFF dùng khóa chỉ đọc `ELASTIC_SALES_SEARCH_KEY` (hạn 90 ngày) |
| Worker | **Chưa có tiến trình hosted**; đồng bộ từ máy bằng lệnh bên dưới |
| Tìm kiếm catalog trang chủ | Vẫn dùng database |
| Tên sản phẩm tiếng Việt | 7.803 tên dịch máy (06/12/2026, `translate-catalog-titles.py`); bản deploy BFF gói sẵn `titles-vi.json` vào code (chỉ trong bản sao deploy). Cài đặt chọn English thì hiện tên gốc. Tìm bằng từ khóa tiếng Việt ("tai nghe", "bóng rổ") chạy trong bộ nhớ trên tên đã dịch khi chọn tiếng Việt |

Dữ liệu: chỉ `DEMO-*` (3 sản phẩm, 1 khách, 1 kho, tổng tồn 42). Staff `demo-staff@example.invalid` cấp quyền manager bằng SQL; mật khẩu ở `data/local-dev/demo-hosted.env` (git bỏ qua).

Deploy thủ công bằng Vercel CLI từ bản sao mã nguồn (không nối Git); `vercel.json` của giao diện chỉ nằm trong bản sao đó.

Đã kiểm trên mạng: đăng nhập staff; màn Sản phẩm, Tồn kho, Đơn hàng hiện đúng dữ liệu; API sales trả 401 khi chưa đăng nhập. Chưa kiểm: lập/xác nhận đơn, quyền sales/warehouse, mobile, KT trên hosted.

Đồng bộ sau khi sửa dữ liệu (cấu hình và khóa ở `data/local-dev/es-hosted/`, git bỏ qua):

```bash
node --env-file=data/local-dev/es-hosted/worker.env scripts/sales-search.mjs sync   # hoặc watch khi đang demo
```

`reload` cần khóa loader (hạn 1 ngày, quyền chỉ trên `sales-*`); hết hạn thì tạo khóa mới. Đã kiểm 06/12/2026: `reload` nạp 3 sản phẩm, 1 khách, 0 đơn; `/api/v1/sales/search` trên mạng trả kết quả từ Elasticsearch; không đăng nhập trả 401; khóa đọc bị từ chối ghi (403).

Khôi phục: deploy lại bản trước; không drop dữ liệu sales. Project free có thể tự tạm dừng khi lâu không dùng.
