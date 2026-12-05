# Áp dụng CSDL đơn hàng lên Shopbase — 30/11/2026

Đã áp dụng migration `20261129174232_sales_order_transactions.sql` lên đúng project
**shopbase**, ref **`rbhqkpjvbnuhhfhwrhdo`**, nhánh `main` gắn nhãn PRODUCTION,
theo ủy quyền áp dụng hosted của chủ dự án. SQL Editor Dashboard dùng phiên đăng
nhập của chủ dự án; connector Supabase không có quyền project này. Không thao tác
project khác do connector liệt kê.

## Kiểm tra trước áp dụng

SELECT trực tiếp: PostgreSQL 17.11, 11 bảng sales đều RLS; chưa có order_requests
hoặc sales_order_api. Không có bảng lịch sử CLI `supabase_migrations.schema_migrations`.
Đã lưu định nghĩa cũ của sales.allowed và sales.enforce_order_has_item trước thay đổi.

| Dữ liệu | Trước | Sau commit |
|---|---:|---:|
| Catalog nguồn | 20.000 | 20.000 |
| Sản phẩm sales | 7.803 | 7.803 |
| Danh mục / kho | 5 / 1 | 5 / 1 |
| Phân bổ inventory | 7.803 | 7.803 |
| Khách / đơn / dòng đơn | 0 / 0 / 0 | 0 / 0 / 0 |
| Stock movements / staff | 0 / 0 | 0 / 0 |
| Receipt đơn mới | Chưa có bảng | 0 |

## Cách áp dụng và kết quả

Chạy duy nhất migration bổ sung trong một transaction, lock_timeout 5s và
statement_timeout 60s. Guard dừng nếu đối tượng mới đã tồn tại, thiếu baseline hoặc
đã có đơn cần rà riêng. Không replay migration cũ, chạy seed, bootstrap test hay
repair/fabricate lịch sử CLI.

Wrapper chụp count và fingerprint toàn bộ row của **13 bảng hiện có** (11 bảng sales
và hai bảng catalog_import) trong bảng tạm riêng của session; kiểm lại trước commit,
khác biệt sẽ raise exception và rollback. Bảng tạm tự xóa khi commit. Không tắt RLS
hoặc mở quyền browser để vượt cảnh báo SQL Editor. Bảng mới order_requests được
ENABLE RLS và REVOKE đầy đủ trong chính migration.

Transaction trả `sales schema, RLS, grants and order ledger verified`. SELECT độc lập
sau commit xác nhận:

- 12/12 bảng sales bật RLS; RPC public.sales_order_api(jsonb) và các helper/trigger đã có.
- sales.allowed cho manager/sales ghi đơn, warehouse đọc; nguồn quyền vẫn là staff.
- Trigger deferred có quyền nội bộ và search_path rỗng, helper không EXECUTE công khai.
- `supabase/tests/verify_sales_deployment.sql` đạt: schema/RLS/grants, đơn có dòng,
  tổng đúng giới hạn, SALE/CANCEL khớp snapshot và trạng thái.
- Các số lượng ở bảng trên không đổi; assertion fingerprint trước commit đạt.
- Đã NOTIFY PostgREST reload schema. Gọi RPC qua HTTPS bằng publishable key, không
  JWT, nhận HTTP **401**, SQLSTATE **42501**, `permission denied for function sales_order_api`.
- SQL role smoke trong transaction ROLLBACK: anon RPC, nonstaff RPC, direct SELECT
  orders và order_requests đều bị từ chối như dự kiến. Claims tổng hợp chỉ trong
  transaction, không tạo Auth user/staff, không phải nghiệm thu JWT/Auth thật.

Không tạo đơn/khách/tồn/ledger thử trên hosted, không cấp quyền cho tài khoản nào.
Chưa có staff để nghiệm thu mutation bằng JWT/PostgREST hợp lệ; HTTP/BFF/UI đơn và
Elasticsearch vẫn cần triển khai/kiểm riêng. Kết quả 280 test và 27/27 raw PostgreSQL
cô lập được ghi ở [TESTING](TESTING.md), không chuyển thành kiểm thử hosted giao dịch.

## Advisor và khôi phục

Đã đọc Advisor Center sau áp dụng. RPC sales_order_api được gắn cảnh báo
[authenticated SECURITY DEFINER](https://supabase.com/docs/guides/observability/advisors?queryGroups=lint&lint=0029_authenticated_security_definer_function_executable):
đây là điểm vào cố ý cho authenticated, có kiểm staff trong DB và kiểm deny như trên.
order_requests được gắn [RLS enabled no policy](https://supabase.com/docs/guides/database/postgres/row-level-security):
bảng riêng tư chỉ dùng trong RPC, không direct grants/policy cho browser. Index actor_id
mới còn unused là bình thường khi receipt chưa có dữ liệu; giữ index FK.

Advisor còn các cảnh báo Auth, RPC catalog và index cũ ngoài phạm vi. Không tuyên bố
toàn project sạch advisor hoặc tự thay chính sách các phần cũ.

Không replay migration mới lên Shopbase nữa. Nếu cần chặn điểm vào, DBA thu hồi
EXECUTE của public.sales_order_api(jsonb), giữ orders/ledger/receipt rồi forward-fix;
không drop bảng hoặc xóa migration/history.

## Receipt

- Migration SHA-256: `610731775b56082dc29dafcd485f06f194cfe681c0c8aeb66dabf6c95c1edae6`.
- Bundle guarded SHA-256: `52f0687d396ab2b0c0d875b2be1a7ce6463eec3496f3456ca703f7f10d8a56e9`.
- Bundle/SQL trước-sau, function backup và kết quả kiểm quyền lưu ngoài Git tại
  `/home/nguyenduy/Downloads/shopbase-db-20261130/`; không chứa token/password/key.
- History CLI vẫn giữ nguyên trạng thái thủ công. Receipt và schema thật là căn cứ
  đối chiếu trước một nhiệm vụ đồng bộ history riêng.
