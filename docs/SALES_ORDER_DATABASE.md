# CSDL đơn hàng C3/C4 — 30/11/2026

Migration bổ sung: `supabase/migrations/20261129174232_sales_order_transactions.sql`,
tạo bằng Supabase CLI. Không sửa migration đã áp dụng, không thay tám bảng nghiệp vụ,
không cấp staff và không thay đổi dữ liệu sales/catalog có sẵn.

Phạm vi hiện tại là database RPC và kiểm thử. **Đã áp dụng lên Supabase hosted Shopbase ngày 30/11/2026;
chưa có BFF/HTTP/UI đơn hàng, chưa nghiệm thu JWT staff/Auth cho RPC mới.**
Xem [biên bản áp dụng hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md).
Không đánh dấu toàn bộ C3/C4 hoặc KT01–KT28 hoàn thành từ bằng chứng này.

## Hợp đồng RPC

`public.sales_order_api(p_input jsonb)` nhận object strict:

```json
{
  "op": "create",
  "request_key": "<uuid do bên gọi giữ lại khi retry>",
  "data": {
    "code": "DH-001",
    "customer_id": "<uuid khách>",
    "warehouse_id": "<uuid kho>",
    "items": [{ "product_id": "<uuid sản phẩm>", "quantity": 3 }]
  }
}
```

Ví dụ dùng placeholder để mô tả cấu trúc; thay UUID hợp lệ trước khi gọi.

| `op` | Trường nhận và hành vi |
|---|---|
| `create` | Không `id`; data bắt buộc code/customer_id/warehouse_id/items. Tùy chọn recipient/note. Lấy tên/giá sản phẩm và người nhận từ server, tồn không đổi |
| `update` | Bắt buộc id; data nhận một hoặc nhiều customer_id/warehouse_id/items/recipient/note; chỉ DRAFT. Nếu có items thì thay danh sách; dòng còn lại giữ tên/giá snapshot, dòng mới lấy nguồn. Không đổi code |
| `refresh_prices` | id, data rỗng; chỉ DRAFT. Lấy lại giá hiện tại cho mọi dòng, giữ tên snapshot; kiểm active và trần tổng |
| `delete` | id, data rỗng; chỉ DRAFT. Xóa dòng và đơn nguyên tử, vẫn giữ receipt để replay kết quả xóa |
| `confirm` | id, data rỗng; DRAFT → CONFIRMED. Kiểm active khách/kho/sản phẩm/danh mục, đủ mọi dòng, trừ đúng kho và ghi SALE |
| `complete` | id, data rỗng; CONFIRMED → COMPLETED, không đổi tồn |
| `cancel` | id, data rỗng; DRAFT → CANCELLED không đổi tồn. CONFIRMED → CANCELLED hoàn kho gốc, ghi CANCEL khớp SALE, kể cả nguồn inactive |
| `get` | id; data rỗng, không request_key. Trả snapshot, items, line_total và total |
| `list` | Không id/request_key; data tùy chọn page/page_size/customer_id/status/code/from/to. Mã chuẩn hóa và khớp chính xác, khoảng ngày bao gồm hai đầu |

`recipient` nếu gửi phải đủ `{name,phone,address}`; chuẩn hóa NFC/khoảng trắng/+84
trước kiểm độ dài. Đổi customer_id sang khách khác tự sao chép lại người nhận;
recipient gửi rõ trong cùng lần sửa được ưu tiên. Sửa hồ sơ nguồn không tự đổi snapshot.
`note` nhận string hoặc null, trim/NFC; rỗng thành null. Không nhận status, giá,
total, timestamps, owner hoặc role từ payload.

Mỗi đơn có 1–1.000 dòng, không trùng product_id; quantity nguyên 1–1.000.000.
Giá lấy từ products ở DB. Tổng dùng NUMERIC, tối đa 99.999.999.999.999 VND;
`total` và `line_total` trả decimal string, không lưu cột tổng. Phân trang 1–100
dòng/trang, page 1–100.000, thứ tự placed_at giảm dần rồi UUID.

## Quyền và replay

Manager/sales được ghi đơn, warehouse chỉ đọc. Mọi request kiểm `auth.uid()` với
staff đang active; user_metadata/shop không cấp quyền. Chỉ authenticated có EXECUTE
RPC; anon/service_role không được gọi. Không mở direct DML hoặc SELECT orders/items.
Các hàm trợ giúp không có EXECUTE cho browser/service_role.

Mọi mutation yêu cầu UUID request_key. `sales.order_requests` là bảng kỹ thuật thứ
tư sau staff và hai bảng provenance: lưu actor, input chuẩn hóa và response trong
cùng transaction. RLS bật, không grant đọc/ghi cho anon/authenticated/service_role.
Receipt có thể chứa snapshot người nhận, không ghi vào log/index công khai.

Cùng actor/key/input trả response đã lưu; khác input hoặc actor báo
`IDEMPOTENCY_CONFLICT`. Kiểm quyền trước replay nên staff bị thu hồi không đọc được
receipt. Sắp xếp dòng theo UUID và chuẩn hóa mã/recipient/note/UUID trước so sánh.
Lỗi rollback cả receipt nên bên gọi có thể retry cùng key. Key SALE/CANCEL được DB
sinh riêng từng dòng, không dùng key mutation làm key của tất cả dòng.

Confirm lại CONFIRMED/COMPLETED, complete lại COMPLETED và cancel lại CANCELLED
không có side effect. Key cũ trả snapshot response lúc xử lý, không nhất thiết trạng
thái mới nhất; gọi get khi cần dữ liệu hiện tại. Không confirm đơn CANCELLED, hủy
COMPLETED hoặc mở lại đơn đóng.

## Transaction và ràng buộc

- Khóa advisory theo request_key, sau đó khóa đơn; khóa kho SHARE để phối hợp với
  guard ngừng kho. Tạo/sửa nháp cũng khóa kho.
- Confirm khóa khách, toàn bộ sản phẩm theo UUID, danh mục theo UUID, rồi inventory
  theo product_id (một kho/đơn). Cùng khóa inventory với C2 IN/OUT/ADJUSTMENT.
- Bất kỳ dòng thiếu tồn, tổng vượt trần, tồn tràn INTEGER hoặc insert ledger lỗi
  đều rollback toàn bộ trạng thái/tồn/ledger/receipt.
- Trigger chặn sửa/xóa nội dung khi không còn DRAFT, chặn chuyển trạng thái ngược,
  giữ đơn có ít nhất một dòng và kiểm SALE/CANCEL với trạng thái, kho, dòng, lượng
  tại commit. Ledger cũ tiếp tục bất biến và FK RESTRICT.
- Hai trigger kiểm deferred dùng SECURITY DEFINER với search_path rỗng và EXECUTE
  bị thu hồi: lúc commit quyền của RPC đã trả về caller, nên cần quyền nội bộ để
  đọc bảng. Trigger không phải điểm vào công khai.

Một lần gọi mutation xử lý một đơn. Không có RPC bulk. Nếu viết adapter gộp nhiều
đơn vào một transaction, phải khóa trước tất cả order ID theo UUID và retry toàn
transaction khi SQLSTATE 40P01/40001 bằng request_key cũ; không retry từng câu SQL.

## Kiểm tra và triển khai

```bash
pnpm exec vitest run tests/integration/sales-orders.test.ts tests/integration/migration-chain.test.ts
pnpm check
pnpm --dir frontend build
```

Runner PostgreSQL thật dùng container riêng, không mở cổng/network:

```bash
podman run -d --name shopbase-orders-validation-20261130 --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust docker.io/library/postgres:17
python3 scripts/verify-sales-orders-postgres.py --container shopbase-orders-validation-20261130
podman stop shopbase-orders-validation-20261130
```

Container chỉ dành fixture tổng hợp, không dùng cấu hình trust này cho dịch vụ
ứng dụng. Runner mỗi lần tạo DB mới, kiểm DB rỗng và ghi SHA-256 từng migration
trong test_harness; không giả lập lịch sử Supabase. Không reset/drop DB có sẵn.
Auth/Storage/Realtime được stub trong harness raw, không chứng minh Supabase JWT.

Trước áp dụng môi trường đích: xác minh project/nhãn môi trường, backup, rà schema,
lịch sử thủ công và dữ liệu hiện có. Chỉ apply migration bổ sung chưa có, không replay
toàn chain hoặc db push/reset vào hosted hiện hữu. Sau apply, DBA chạy read-only
`supabase/tests/verify_sales_deployment.sql` và kiểm RPC bằng JWT staff trên dev.
Verifier kiểm 12 bảng/RLS, grants/helper, đơn rỗng, trần tổng và lệch ledger.

Khôi phục an toàn: thu hồi EXECUTE `public.sales_order_api(jsonb)`, giữ dữ liệu và
receipt, bổ sung migration forward-fix. Không xóa ledger, history hoặc migration cũ.
Elasticsearch và UI đơn hàng là công việc tiếp theo, không nằm trong lần sửa DB này.
