# Báo cáo tích hợp Elasticsearch nội bộ (C5) và đo đối chứng PostgreSQL – Elasticsearch

Ngày thực hiện: 01/12/2026\
Môi trường kiểm thử & đo đạc cục bộ:
- **PostgreSQL 17.11** (container `shopbase-bench-pg`, `127.0.0.1:55440`, đã áp toàn bộ 14 migration từ `supabase/migrations/*.sql`)
- **Elasticsearch 8.17.4** (container `shopbase-bench-es`, `127.0.0.1:9200`, `discovery.type=single-node`, `xpack.security.enabled=false`)
- **Giao thức đo**: Kết nối TCP bền vững cho cả PostgreSQL (wire protocol v3) và Elasticsearch (HTTP keep-alive), loại bỏ chi phí khởi tạo tiến trình `psql`/container exec.

---

## 1. Tóm tắt tích hợp Elasticsearch nội bộ (C5)

Triển khai theo chuẩn [REQUIREMENTS §6](REQUIREMENTS.md), [INTEGRATIONS](INTEGRATIONS.md) và quyết định [D041](DECISIONS.md):

- **Ba index riêng tư** tách biệt hoàn toàn khỏi catalog công khai (`shopbase-amazon-catalog`):
  - `sales-products`: `id`, `sku`, `name`, `description`, `category_id`, `category_name`, `current_price`, `is_active`, `updated_at`
  - `sales-customers`: `id`, `code`, `full_name`, `phone`, `email`, `address`, `is_active`, `updated_at`
  - `sales-orders`: `id`, `code`, `customer_id`, `customer_name`, `recipient_name`, `recipient_phone`, `status`, `ordered_at`, `total`, `product_names`, `updated_at`
- **Chuẩn hóa & tìm kiếm** ([contracts.ts](../apps/web/src/server/sales/contracts.ts), [elasticsearch.ts](../apps/web/src/server/sales/elasticsearch.ts)):
  - Chuẩn hóa mã/SKU (`normalizeSearchCode`) và số điện thoại Việt Nam `0...` → `+84...` (`normalizeSearchPhone`), ưu tiên khớp chính xác qua trường `keyword` (`boost: 25`).
  - Analyzer `folded` (`standard` + `lowercase` + `asciifolding`) hỗ trợ tìm tiếng Việt có dấu và không dấu.
  - Truy vấn ES đặt `_source: false`, chỉ trả về danh sách `id` đã xếp hạng và `total`.
- **BFF & nguồn dữ liệu chuẩn** ([http.ts](../apps/web/src/server/sales/http.ts), [supabase.ts](../apps/web/src/server/sales/supabase.ts), [route.ts](../apps/web/src/app/api/v1/[...segments]/route.ts)):
  - Endpoint `GET /api/v1/sales/search` kiểm tra xác thực, Origin và schema đầu vào → gọi Elasticsearch lấy danh sách `ids` → đọc giá, tồn kho (`warehouse_id`) và chi tiết chính thức từ PostgreSQL qua `sales_api` / `sales_inventory_api` / `sales_order_api`.
  - Khi Elasticsearch lỗi/ngừng: trả `503 SEARCH_UNAVAILABLE`, không trả `items: []` giả và không làm gián đoạn thao tác CRUD hay xác nhận đơn hàng trên PostgreSQL.

---

## 2. Kết quả kiểm thử (sau chỉnh sửa cuối)

| Kiểm tra | Lệnh thực thi | Kết quả |
|---|---|---|
| Typecheck, unit, PGlite integration, Next build | `pnpm check` | **Pass** — Unit: 21 files (169/169); Integration PGlite: 14 files (114/114); `tsc --noEmit` & `next build` đạt |
| Frontend build | `pnpm --dir frontend build` | **Pass** — Vite build 133 modules thành công |
| Kiểm thử dịch vụ thật C5 (KT23–KT25) | `ELASTIC_URL=http://127.0.0.1:9200 pnpm exec vitest run tests/integration/sales-elasticsearch.test.ts` | **Pass (3/3)** trên PostgreSQL 17 + Elasticsearch 8.17.4 |

Chi tiết 3 ca trong [sales-elasticsearch.test.ts](../tests/integration/sales-elasticsearch.test.ts):
- **KT23**: Tìm chính xác SKU, tiếng Việt có dấu và không dấu (`Tai nghe` / `tai nghe`), SĐT dạng `0...` khớp `+84...`, tìm đơn theo tên sản phẩm snapshot, phân trang không trùng lặp, và đọc đúng giá mới cập nhật từ PostgreSQL dù ES chưa reindex.
- **KT24**: Khi ES không kết nối được, endpoint search trả `503 SEARCH_UNAVAILABLE`, trong khi `sales_order_api` (`confirm`) trên PostgreSQL vẫn xác nhận đơn thành công (`CONFIRMED`).
- **KT25**: Xóa sản phẩm trên PostgreSQL rồi chạy `reindexGroup()` 2 lần liên tiếp: lần 1 xóa 1 document thừa, lần 2 xóa 0 (idempotent), tổng số document khớp nguồn PostgreSQL.

---

## 3. Đối chứng với nội dung slide & đo tốc độ thực tế

Trong tài liệu trình bày ([part-a.tex](../course-materials/beamer/redesign/part-a.tex#L28-L55), [part-b.tex](../course-materials/beamer/redesign/part-b.tex#L97-L98)), nhóm đã đề xuất phân vai **Elasticsearch tìm ID và xếp hạng; PostgreSQL đọc giá và tồn kho theo ID**, đồng thời ghi rõ **chưa đo đối chứng hiệu năng với PostgreSQL**.

Phép đo đối chứng được thực hiện ở 2 quy mô dữ liệu: **7.803 sản phẩm** (tương ứng quy mô catalog sales hiện tại) và **50.000 sản phẩm**, mỗi ca chạy **5 lượt làm nóng + 40 lượt đo**, so sánh 4 phương án:
1. **PG `ILIKE`**: `WHERE sku = ... OR name ILIKE '%...%' OR description ILIKE '%...%'` + `LEFT JOIN sales.inventory`.
2. **PG `FTS + GIN`**: `GIN` index trên `to_tsvector('simple', immutable_unaccent(...))` + `websearch_to_tsquery` + `ts_rank_cd` + `LEFT JOIN sales.inventory`.
3. **ES Only**: Truy vấn `sales-products` với `_source: false`, trả tối đa 20 ID xếp hạng theo `_score`.
4. **Song song (kiến trúc slide)**: ES trả tối đa 20 ID xếp hạng → PostgreSQL đọc `current_price` và `quantity` theo `WHERE id = ANY(...)` + `LEFT JOIN sales.inventory`.

### 3.1. Độ trễ ở quy mô 7.803 sản phẩm (ms)

| Ca truy vấn | PG `ILIKE` (`p50`) | PG `FTS + GIN` (`p50` / `p95`) | ES Only (`p50` / `p95`) | Song song `ES -> PG` (`p50` / `p95`) |
|---|---:|---:|---:|---:|
| `Q1_exact_sku` (`BENCH-000000`) | 17,37 | **0,72** / 1,10 | 5,04 / 6,09 | 5,10 / 6,11 |
| `Q2_single_en` (`kitchen`) | 16,23 | **0,98** / 1,33 | 4,60 / 5,51 | 4,46 / 5,40 |
| `Q3_vn_accented` (`Tai nghe không dây`) | 18,85 | **2,34** / 2,98 | 4,86 / 6,24 | 5,29 / 6,61 |
| `Q4_vn_unaccented` (`tai nghe khong day`) | 18,23 *(0 hit)* | **2,39** / 3,03 | 4,39 / 4,90 | 4,68 / 5,40 |
| `Q5_zero_hit` (`xyzabc999khongtontai`) | 17,15 | **0,67** / 0,75 | 2,90 / 3,19 | 1,87 / 2,74 |

### 3.2. Độ trễ ở quy mô 50.000 sản phẩm (ms)

| Ca truy vấn | PG `ILIKE` (`p50` / `p95`) | PG `FTS + GIN` (`p50` / `p95`) | ES Only (`p50` / `p95`) | Song song `ES -> PG` (`p50` / `p95`) |
|---|---:|---:|---:|---:|
| `Q1_exact_sku` (`BENCH-000000`) | 118,67 / 136,56 | **0,77** / 0,95 | 3,36 / 4,11 | 3,43 / 4,51 |
| `Q2_single_en` (`kitchen`, khớp rộng cần xếp hạng) | 75,93 / 95,51 | 59,32 / 73,28 | **4,32** / 5,26 | **4,91** / 6,57 |
| `Q3_vn_accented` (`Tai nghe không dây`) | 141,04 / 154,64 | **2,87** / 3,33 | 3,54 / 4,43 | 4,20 / 5,18 |
| `Q4_vn_unaccented` (`tai nghe khong day`) | 144,49 / 166,01 *(0 hit)* | **2,89** / 4,06 | 3,59 / 4,40 | 4,15 / 5,18 |
| `Q5_zero_hit` (`xyzabc999khongtontai`) | 140,67 / 174,76 | **0,83** / 1,17 | 2,58 / 3,84 | 2,09 / 2,92 |

### 3.3. Tải đồng thời (10 luồng × 20 request = 200 request, `Q4_vn_unaccented`)

| Quy mô | Phương án | Thông lượng (req/s) | `p50` (ms) | `p95` (ms) |
|---|---|---:|---:|---:|
| 7.803 SP | PG `FTS + GIN` | **2.363,4** | 3,43 | 4,47 |
| 7.803 SP | Song song `ES -> PG` | 1.083,9 | 8,02 | 11,25 |
| 50.000 SP | PG `FTS + GIN` | **1.599,6** | 5,13 | 8,54 |
| 50.000 SP | Song song `ES -> PG` | 886,1 | 9,08 | 15,44 |

### 3.4. Kiểm chứng tính nhất quán giá và tồn kho (Freshness)

Sau khi cập nhật giá từ `6.990.000` → `7.040.000` VND và tồn kho thành `88` trực tiếp trên PostgreSQL (trước khi ES đồng bộ):
- **Document trên ES**: vẫn giữ giá cũ `6.990.000` (`stale: true`) và không lưu tồn kho theo từng kho.
- **Mô hình song song (`ES lấy ID + PG đọc giá/tồn`)**: trả về chính xác `price = 7.040.000`, `stock = 88`.

---

## 4. Đánh giá & kết luận về khẳng định trong slide

Khẳng định trong slide (**"Elasticsearch để tìm kiếm và xếp hạng, còn PostgreSQL để trả về giá và tồn kho"**) là **hợp lý và có cơ sở thực nghiệm**:

1. **Tính đúng đắn nghiệp vụ (ACID & Freshness)**: Elasticsearch có độ trễ đồng bộ và không quản lý giao dịch tồn kho theo từng kho. Việc dùng danh sách ID từ ES để đọc lại `current_price` và `quantity` từ PostgreSQL đảm bảo dữ liệu bán hàng luôn chính xác tuyệt đối mà chỉ phát sinh thêm **~0,2–0,7 ms** độ trễ ở bước tra cứu khóa chính (`WHERE id = ANY(...)`).
2. **Hiệu năng tìm kiếm & xếp hạng khi mở rộng dữ liệu**:
   - So với `ILIKE`: ES nhanh hơn **15–35 lần** ở 50.000 sản phẩm và hỗ trợ tìm tiếng Việt không dấu (trong khi `ILIKE` trả 0 kết quả với `tai nghe khong day`).
   - So với `PostgreSQL FTS + GIN + ts_rank_cd`: khi truy vấn khớp nhiều tài liệu cần tính điểm xếp hạng (`kitchen` ở 50.000 sản phẩm), `GIN` không lưu sẵn thông số độ dài trường/tần suất tối ưu như chỉ mục ngược của Lucene nên PostgreSQL phải đọc lại nhiều dòng từ heap để tính `ts_rank_cd` (**59,32 ms** `p50` / **73,28 ms** `p95`), trong khi mô hình song song `ES -> PG` giữ ở **4,91 ms** `p50` / **6,57 ms** `p95` (**nhanh hơn ~12,1 lần**).
3. **Giới hạn cần ghi nhận trung thực**: Ở quy mô nhỏ (7.803 sản phẩm) hoặc truy vấn hẹp ít kết quả, `PostgreSQL FTS + GIN` nhanh hơn (`0,7–2,4 ms` so với `4,5–5,3 ms` của mô hình song song) và đạt thông lượng cao hơn do không tốn thêm 1 vòng gọi mạng sang Elasticsearch. Dù vậy, mô hình song song vẫn đạt `p50 ~ 5 ms` (`p95 < 16 ms` ở 10 luồng đồng thời), tách tải tìm kiếm khỏi DB giao dịch và sẵn sàng cho dữ liệu lớn hơn.

### Phần chưa kiểm chứng trong lượt này
- Chưa chạy end-to-end `GET /api/v1/sales/search` qua Next.js BFF + Supabase GoTrue/PostgREST với JWT staff thật hoặc kiểm tra trên giao diện trình duyệt `/internal/sales`.
- Chưa triển khai worker/outbox tự động đồng bộ realtime từ PostgreSQL sang Elasticsearch khi có mutation (hiện mới có `reindexGroup()` đồng bộ theo lô).
