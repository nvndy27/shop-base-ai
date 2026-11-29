# API bán hàng nội bộ

Nguồn: [REQUIREMENTS](REQUIREMENTS.md), [SALES_DESIGN](SALES_DESIGN.md). C1 và C2 có API implementation; C3–C5 là hợp đồng dự kiến. Bản API marketplace/identity cũ: [API-marketplace-baseline](API-marketplace-baseline.md); không dùng endpoint checkout/COD cho sales.

## API C1 đã có mã

Prefix `/api/v1/sales`, resource `categories`, `products`, `customers`, `warehouses`. Handler `apps/web/src/server/sales/http.ts`, schema `contracts.ts`, adapter `supabase.ts`; route Next dùng catch-all `apps/web/src/app/api/v1/[...segments]/route.ts`.

| Method/path | Input | Output |
|---|---|---|
| GET /{resource} | page 1..100000 mặc định 1; page_size 1..100 mặc định 20 | `{items: Row[], page, page_size}`; thứ tự created_at,id ổn định |
| GET /{resource}/{uuid} | Không body/query | Row |
| POST /{resource} | DTO create | Row, HTTP 201 |
| PUT /{resource}/{uuid} | DTO đầy đủ | Row, HTTP 200 |
| PATCH /{resource}/{uuid}/active | `{is_active:boolean}` | Row |
| DELETE /{resource}/{uuid} | Không body/query | `{id}`, HTTP 200; constraint chặn tham chiếu hiện có |

DTO create/update:

- categories: `{code,name,description?}`.
- products: `{sku,category_id,name,description?,unit,current_price}`.
- customers: `{code,full_name,phone,email?,address}`; code bất biến sau tạo.
- warehouses: `{code,name,address}`.

Field khác bắt buộc; description/email thiếu hoặc trống lưu NULL. Không nhận role/owner/id/timestamp/is_active trong DTO thường. Row gồm field bảng, id/is_active/created_at/updated_at; giá hiện tại là JSON number trong giới hạn safe integer. Chuẩn hóa/độ dài theo REQUIREMENTS §3.3–4. Không có tổng đơn hay tìm kiếm Elastic sales ở C1.

## Xác thực, quyền và lỗi

Bearer Supabase bắt buộc trong implementation hiện tại, server Auth.getUser và RPC `public.sales_api` dùng JWT người dùng. Role lấy từ `sales.staff`, không metadata/shop. Ma trận C1 ở SALES_DESIGN. Auth không bắt buộc theo đề bài không cho phép bỏ bảo vệ đang có.

Mutation JSON tối đa 16 KiB, Content-Type application/json, strict allowlist. Query lặp/trường lạ/UUID sai trả 422. Origin nếu có phải khớp APP_ORIGIN. Response private `Cache-Control: no-store`, `X-Request-Id`; lỗi `{error:{code,message,fields?,request_id}}`, không echo SQL/PII/secret.

| HTTP | Mã/hành vi C1 |
|---|---|
| 401 | UNAUTHENTICATED, thiếu/sai phiên |
| 403 | FORBIDDEN, Origin/quyền không hợp lệ hoặc staff thu hồi |
| 404 | NOT_FOUND, ID/endpoint không tồn tại |
| 409 | DUPLICATE mã/SKU/phone; REFERENCE_CONFLICT FK; CONFLICT category inactive hoặc sửa customer code |
| 422 | VALIDATION_ERROR; khả năng trả field detail phải kiểm khi nghiệm thu UI |
| 503 | SERVICE_UNAVAILABLE, cấu hình/dịch vụ lỗi; không trả dữ liệu giả |

Danh sách rỗng là `items=[]`, không được biến lỗi dịch vụ thành rỗng. C1 hiện chỉ có FK products → categories; FK tồn/đơn chưa tồn tại, không tuyên bố xóa/ngừng đã được bảo vệ cho các phần tương lai.

## API C2 đã có mã

| Method/path | Input | Output |
|---|---|---|
| GET `/inventory` | `page`, `page_size`, `warehouse_id?`, `product_id?` | `{items, page, page_size, total}`; item gồm kho, sản phẩm, quantity, updated_at |
| POST `/inventory` | `{warehouse_id,product_id}` | `{inventory,created}`; HTTP 201 khi mới phân bổ, 200 nếu cặp đã có |
| DELETE `/inventory` | `{warehouse_id,product_id}` | `{deleted:true}`; chỉ khi tồn 0 và chưa có ledger |
| GET `/inventory/movements` | `page`, `page_size`, `warehouse_id?`, `product_id?`, `from?`, `to?` | `{items, page, page_size, total}`; thứ tự occurred_at/id giảm dần |
| POST `/inventory/movements` | `{warehouse_id,product_id,movement_type,quantity_delta,reason,request_key}` | `{movement,replayed}`; loại `IN`, `OUT`, `ADJUSTMENT` |

Reason được NFC, trim và gộp khoảng trắng ở server/DB. IN phải delta dương, OUT phải âm, ADJUSTMENT khác 0; không nhận số lẻ, 0 hoặc vượt INTEGER. Gửi lại cùng `request_key` và cùng nội dung chuẩn hóa trả lại movement cũ với `replayed:true`; khác kho/sản phẩm/loại/delta/reason trả 409. Quantity và ledger thay đổi trong cùng transaction; client không được ghi quantity trực tiếp. Manager có toàn quyền, warehouse được đọc và thao tác inventory/ledger qua RPC; sales chỉ đọc. Direct table DML bị thu hồi.

Lỗi nghiệp vụ C2 trả HTTP 409: `IDEMPOTENCY_CONFLICT`, `WAREHOUSE_INACTIVE`, `WAREHOUSE_IN_USE`, `PRODUCT_INACTIVE`, `INVENTORY_NOT_ALLOCATED`, `INSUFFICIENT_STOCK`, `INVENTORY_OVERFLOW`, `INVENTORY_NOT_EMPTY`, `INVENTORY_HAS_HISTORY`. ID không tồn tại trả 404; input sai trả 422.

## Hợp đồng C3–C5 cần triển khai, chưa phải endpoint đã có

| Mốc | Thao tác | Bất biến bắt buộc |
|---|---|---|
| C3 | CRUD nháp/dòng, đổi khách/người nhận, chủ động refresh-prices | Chỉ nhận sản phẩm/lượng, không nhận giá/tổng; snapshot nguồn, ít nhất một dòng; không giữ/trừ tồn |
| C4 | Confirm, complete, cancel | Transaction toàn bộ, khóa nội dung từ CONFIRMED, trừ/hoàn một lần; kiểm active và đủ mọi dòng; không nhận trạng thái tùy ý qua update |
| C5 | Search sản phẩm/khách/đơn, phân trang/mở detail | Group/query allowlist, phone chuẩn hóa, ưu tiên mã chính xác; detail DB; lỗi ES báo dịch vụ, không ảnh hưởng nghiệp vụ |

Chốt method/path, DTO, response, mã lỗi và quyền trong milestone tương ứng trước khi làm UI; không ghi các tên đề xuất thành API đang chạy. Tổng tiền dự kiến decimal string, tính NUMERIC/BigInt từ snapshot dòng. SALE/CANCEL request_key server cấp riêng từng biến động; thao tác kho thủ công client giữ key khi retry. Cùng key khác nội dung chuẩn hóa (gồm reason theo SALES_DESIGN) trả 409.

## Bằng chứng

C1/C2 handler/SQL có kiểm PGlite và PostgreSQL 17.11; Supabase local Auth/JWT/PostgREST runner đã kiểm BFF, RPC, role allow/deny, direct DML và rollback (38/38). Hosted endpoint và UI bằng trình duyệt chưa kiểm. Xem [TESTING](TESTING.md). Không coi API marketplace là bằng chứng API sales hoàn thành.
