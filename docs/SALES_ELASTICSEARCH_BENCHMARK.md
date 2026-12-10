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


---

## 6. Đo lại trên dữ liệu thật (06/12/2026) — thay cho số ở mục 3 khi trình bày

Script `scripts/benchmark-search.py` (lưu trong repo, chạy lại được). Môi trường: PostgreSQL 17.11 và Elasticsearch 9.5.4 (1 node, tắt bảo mật) trong Docker trên cùng một máy 12 luồng, gọi qua localhost, kết nối giữ sẵn. Dữ liệu: **7.803 tên sản phẩm Amazon thật** kèm bản dịch tiếng Việt máy; quy mô 50.000 là **nhân bản** cùng dữ liệu đó (id mới), nên phân bố từ khóa giống dữ liệu thật nhưng không phải 50.000 sản phẩm khác nhau. Mỗi ô: 10 lượt làm nóng + 60 lượt đo, lặp 3 vòng, ghi trung vị (p50) của 3 vòng. Cả ba phương án cùng trả 20 dòng đầu và tổng số kết quả. `ILIKE` không có xếp hạng.

Phương án: **PG thường** = `ILIKE`; **PG chỉ mục** = `to_tsvector('simple', unaccent(...))` + GIN + `ts_rank_cd`; **ES + PG** = Elasticsearch lấy 20 ID rồi PostgreSQL đọc dòng theo ID (kiến trúc của dự án); **ES** = chỉ Elasticsearch.

### 7.803 sản phẩm — p50 (ms) [khoảng p50 giữa 3 vòng]

| Kiểu tìm | Số kết quả (ILIKE / PG chỉ mục / ES) | PG thường | PG chỉ mục | ES | ES + PG |
|---|---|---:|---:|---:|---:|
| Đúng mã sản phẩm (`B07G9GWFSM`) | 1 / 1 / 1 | 31,09 [30,16–31,29] | 0,60 [0,56–0,63] | 3,15 [2,76–5,09] | 3,83 [3,76–5,77] |
| `tai nghe` (khớp rộng) | 122 / 129 / 130 | 30,82 [30,54–31,06] | 6,10 [5,82–6,30] | 3,31 [2,86–5,52] | 4,58 [4,31–6,28] |
| `nồi cơm` (có dấu) | 1 / 1 / 1 | 30,63 [30,44–31,20] | 0,56 [0,56–0,62] | 2,63 [2,17–3,51] | 3,40 [2,60–4,69] |
| `noi com` (không dấu) | 0 / 1 / 1 | 30,41 [30,06–32,08] | 0,61 [0,59–0,62] | 2,79 [2,19–3,84] | 3,52 [3,06–5,53] |
| `kitchen` (khớp rộng) | 174 / 168 / 171 | 29,97 [29,25–30,15] | 7,60 [7,19–7,86] | 2,87 [2,84–3,95] | 3,94 [3,64–4,85] |
| `xyzabc999` (không có) | 0 / 0 / 0 | 29,46 [29,42–29,69] | 0,51 [0,48–0,52] | 2,08 [1,96–3,05] | 1,83 [1,63–2,74] |

### 50.000 sản phẩm (nhân bản) — p50 (ms) [khoảng p50 giữa 3 vòng]

| Kiểu tìm | Số kết quả (ILIKE / PG chỉ mục / ES) | PG thường | PG chỉ mục | ES | ES + PG |
|---|---|---:|---:|---:|---:|
| Đúng mã sản phẩm (`B07G9GWFSM`) | 1 / 1 / 1 | 191,12 [187,27–192,91] | 0,52 [0,50–0,54] | 1,31 [1,20–1,77] | 1,96 [1,71–2,35] |
| `tai nghe` (khớp rộng) | 850 / 893 / 900 | 192,52 [192,06–193,16] | 33,86 [33,77–34,70] | 2,53 [1,82–2,89] | 3,57 [2,61–3,66] |
| `nồi cơm` (có dấu) | 6 / 6 / 6 | 195,80 [195,52–196,97] | 0,74 [0,72–0,77] | 1,52 [1,42–2,09] | 2,72 [2,00–3,47] |
| `noi com` (không dấu) | 0 / 6 / 6 | 192,78 [191,66–193,00] | 0,75 [0,75–0,78] | 1,57 [1,43–1,94] | 2,62 [2,12–3,18] |
| `kitchen` (khớp rộng) | 1045 / 1009 / 1027 | 187,13 [186,31–187,32] | 38,94 [38,87–39,44] | 2,01 [1,97–2,34] | 3,04 [2,86–3,17] |
| `xyzabc999` (không có) | 0 / 0 / 0 | 186,96 [186,79–187,37] | 0,45 [0,43–0,48] | 1,15 [1,07–1,38] | 1,33 [1,30–1,44] |

Kết luận trung thực:
- `ILIKE` chậm nhất (~30 ms ở 7.803, ~190 ms ở 50.000) và **không tìm được tiếng Việt không dấu** (`noi com` → 0 kết quả, trong khi các phương án còn lại tìm ra).
- Khớp rộng cần xếp hạng (`tai nghe`, `kitchen`): ES + PG ~3–4,6 ms; PG chỉ mục 6,1–7,6 ms ở 7.803 (hơn 1,3–1,9 lần) và 33,9–38,9 ms ở 50.000 (hơn ~9,5–13 lần).
- Mã hoặc cụm hẹp: PG chỉ mục nhanh hơn (0,5–0,8 ms so với 1,3–3,8 ms) vì không phải gọi thêm Elasticsearch.
- Số kết quả lệch nhau nhẹ giữa các phương án (ví dụ `tai nghe`: 122 / 129 / 130) do cách tách từ khác nhau, không phải lỗi.

Giới hạn: một máy, localhost, không qua mạng nên **không áp dụng cho Elastic Cloud trên web demo**; 50.000 là nhân bản; chưa đo tải đồng thời (mục 3.3 cũ chưa đo lại); tên tiếng Việt là dịch máy. Cách chạy: tạo database `bench` và Elasticsearch không bảo mật, cài `psycopg[binary]` trong venv tạm, rồi `python scripts/benchmark-search.py > result.json`.
