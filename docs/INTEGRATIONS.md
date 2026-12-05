# Tích hợp Supabase và Elasticsearch cho sales

Nguồn: [REQUIREMENTS](REQUIREMENTS.md), [SALES_DESIGN](SALES_DESIGN.md), [AGENTS](../AGENTS.md). Bản cũ về marketplace/AI/payment: [INTEGRATIONS-marketplace-baseline](INTEGRATIONS-marketplace-baseline.md), chỉ tham khảo lịch sử.

## Ranh giới hiện hành

Browser → Next BFF → Supabase bằng JWT người dùng. PostgreSQL là nguồn chính cho giá/tồn/trạng thái/snapshot. BFF/worker → Elasticsearch nội bộ bằng credentials riêng; browser không gọi cluster. C1 có adapter Supabase sales; C5 có adapter tìm kiếm trong BFF và worker `scripts/sales-search.mjs`. Không đồng nhất catalog Elastic công khai đang có với ba index sales mới.

## Supabase/Auth

- Giữ SDK Auth hiện có (email/mật khẩu, bearer; cấu hình/lịch sử ở AUTH_INTEGRATION và D037). Server dùng Auth.getUser; không chỉ decode JWT, không tin actor/role client.
- RPC `public.sales_api` dùng userClient/JWT để kiểm staff và quyền ở DB. Không dùng service-role cho mọi request. Khách trong customers không cần Auth user; nhân viên thao tác qua bảo vệ hiện có.
- Server cấu hình SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, APP_ORIGIN theo mẫu env hiện có; chỉ public key/URL phù hợp được vào frontend. Secret/service-role chỉ ở môi trường server/runner được phép, không `VITE_*`/`NEXT_PUBLIC_*`.
- RLS/grants/EXECUTE cần test allow/deny với JWT thật ngoài kiểm PGlite. C1 chưa có bằng chứng này; apply migration không có nghĩa login/API đã nghiệm thu.
- Rà history trước apply trên dev biệt lập. Không replay migration cloud đã apply thủ công, không chạy test bootstrap trên Supabase thật. Runner local cũ xem [LOCAL_DEV](LOCAL_DEV.md), không dùng làm bằng chứng sales.

## Elasticsearch nội bộ — C5 (có mã, kiểm trên local 05/12/2026)

Ba alias **riêng tư** `sales-products`, `sales-customers`, `sales-orders` (D049), mapping ở `apps/web/src/server/sales/indices.json`. Chạy local sau khi Supabase local đã bật và Elasticsearch đã chạy (`docker compose -f compose.search.yml up -d --wait`), CA đã chép ra (`docker cp shopbase-search-elasticsearch-1:/usr/share/elasticsearch/config/certs/ca/ca.crt - | tar -xO > data/amazon-2023/elasticsearch-ca.crt`):

1. Tạo `data/sales-search/worker.env` (thư mục bị git bỏ qua) với `SUPABASE_URL`, `SALES_WORKER_SERVICE_KEY_FILE` (tệp chứa service key local, quyền 0600), `ELASTIC_SALES_URL`, `ELASTIC_CA_FILE`, `ELASTIC_SALES_WORKER_KEY_FILE=data/sales-search/.worker.key`, `ELASTIC_ADMIN_PASSWORD_FILE`.
2. `pnpm sales:search setup` (một lần: tạo khóa chỉ đọc cho BFF và khóa chỉ ghi cho worker, cập nhật `apps/web/.env.local`).
3. `pnpm sales:search reload` (nạp lần đầu hoặc dựng lại: tạo index mới, đối chiếu số lượng rồi đổi alias nguyên tử; index cũ bị xóa sau khi bản mới đạt).
4. `pnpm sales:search watch` để đồng bộ liên tục (`sync` chạy một lượt, `status` xem hàng đợi/lỗi).

Kiểm lại: `node scripts/verify-sales-search-local.mjs` (chỉ nhận Supabase local; dừng rồi bật lại container Elasticsearch). Không chạy hai lệnh `reload` đồng thời.

Allowlist theo REQUIREMENTS §6:

| Nhóm | Allowlist nghiệp vụ |
|---|---|
| products | ID, SKU, tên, mô tả, danh mục, giá, trạng thái |
| customers | ID, mã khách, họ tên, phone, email, địa chỉ |
| orders | ID, mã đơn, khách, người nhận, trạng thái, ngày đặt, tổng và tên sản phẩm snapshot |

- Các trường khách/đơn là PII nội bộ: chỉ nhân viên được quyền qua BFF, không endpoint public, không cache công khai hoặc gộp vào catalog Amazon/marketplace. Không index token/chat/secret và field ngoài allowlist.
- Index/credentials tách khỏi catalog công khai. Search key chỉ đọc đúng index; worker key ghi đúng scope; quyền tạo/rebuild được cấp qua quy trình quản trị riêng, không cluster admin cho browser/BFF.
- Mã/phone/status keyword, tên/mô tả text, giá numeric, ngày date. ID tài liệu trùng DB; ưu tiên mã chính xác, phone chuẩn cùng lúc lưu; relevance và phân trang theo REQUIREMENTS. Tìm không dấu là tùy chọn; không tự cài plugin hoặc thêm synonym chưa duyệt.
- Backend nhận query/filter/group allowlist với giới hạn, không raw DSL/wildcard/regex tùy ý. Khi mở detail hoặc xử lý đơn luôn đọc DB và kiểm quyền lại. Không để count/aggregation lộ dữ liệu ngoài quyền.
- Transaction DB ghi outbox tối thiểu; worker lease/retry/idempotency/version để event cũ không ghi đè mới. Đơn index lấy tổng/tên từ snapshot dòng, không từ sản phẩm hiện tại. Cơ chế ở migration `20261205160000_sales_search_outbox.sql`, chỉ `service_role` gọi được `sales_search_worker`.
- ES lỗi không rollback nghiệp vụ đã commit. Search trả lỗi dịch vụ, không `items=[]` giả không có dữ liệu hoặc fallback âm thầm làm như ES hoạt động. Lưu lỗi đã lọc PII, retry hoặc reindex được hướng dẫn/kiểm chứng.
- Có lệnh initial load và reindex: chạy hai lần sau thêm/sửa/xóa phải khớp nguồn, không trùng/stale. Không xóa index đang dùng trước khi kiểm bản thay thế; quy trình khôi phục phải mô tả quyền và side effect.

Quy tắc cho phép triển khai theo requirements không tự cho phép gửi dữ liệu khách thật sang Elastic hosted hoặc dịch vụ khác. Dùng dev/fixture khai báo riêng; dữ liệu thật và tích hợp bên ngoài cần ủy quyền cụ thể.

## Ngoài phạm vi và bằng chứng

Không cần caption/LLM, payment, SMS, realtime chat, Storage upload hay shipping để hoàn thành sales C1–C6. Giữ tích hợp cũ và bảo vệ cũ, không phát triển thêm ngoài nhiệm vụ.

Cần nghiệm thu C5 bằng KT23–KT25: truy vấn/phân trang/mở đúng detail; dừng ES nhưng tạo/xác nhận đơn vẫn được; khôi phục/nạp lại hai lần không trùng và giữ lịch sử. Build/unit/fixture không thay kiểm tra dịch vụ thật. Trạng thái ở [TESTING](TESTING.md).
