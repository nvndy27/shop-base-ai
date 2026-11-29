# Tích hợp Supabase và Elasticsearch cho sales

Nguồn: [REQUIREMENTS](REQUIREMENTS.md), [SALES_DESIGN](SALES_DESIGN.md), [AGENTS](../AGENTS.md). Bản cũ về marketplace/AI/payment: [INTEGRATIONS-marketplace-baseline](INTEGRATIONS-marketplace-baseline.md), chỉ tham khảo lịch sử.

## Ranh giới hiện hành

Browser → Next BFF → Supabase bằng JWT người dùng. PostgreSQL là nguồn chính cho giá/tồn/trạng thái/snapshot. BFF/worker → Elasticsearch nội bộ bằng credentials riêng; browser không gọi cluster. C1 có adapter Supabase sales; C5 chưa có adapter/index/worker sales. Không đồng nhất catalog Elastic công khai đang có với ba index sales mới.

## Supabase/Auth

- Giữ SDK Auth hiện có (email/mật khẩu, bearer; cấu hình/lịch sử ở AUTH_INTEGRATION và D037). Server dùng Auth.getUser; không chỉ decode JWT, không tin actor/role client.
- RPC `public.sales_api` dùng userClient/JWT để kiểm staff và quyền ở DB. Không dùng service-role cho mọi request. Khách trong customers không cần Auth user; nhân viên thao tác qua bảo vệ hiện có.
- Server cấu hình SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, APP_ORIGIN theo mẫu env hiện có; chỉ public key/URL phù hợp được vào frontend. Secret/service-role chỉ ở môi trường server/runner được phép, không `VITE_*`/`NEXT_PUBLIC_*`.
- RLS/grants/EXECUTE cần test allow/deny với JWT thật ngoài kiểm PGlite. C1 chưa có bằng chứng này; apply migration không có nghĩa login/API đã nghiệm thu.
- Rà history trước apply trên dev biệt lập. Không replay migration cloud đã apply thủ công, không chạy test bootstrap trên Supabase thật. Runner local cũ xem [LOCAL_DEV](LOCAL_DEV.md), không dùng làm bằng chứng sales.

## Elasticsearch nội bộ — hợp đồng C5 chưa triển khai

Theo REQUIREMENTS §6 và D041, cho phép ba index **riêng tư** theo nhóm; tên vật lý/alias cụ thể chốt khi làm C5, không mặc định dùng tên index công khai:

| Nhóm | Allowlist nghiệp vụ |
|---|---|
| products | ID, SKU, tên, mô tả, danh mục, giá, trạng thái |
| customers | ID, mã khách, họ tên, phone, email, địa chỉ |
| orders | ID, mã đơn, khách, người nhận, trạng thái, ngày đặt, tổng và tên sản phẩm snapshot |

- Các trường khách/đơn là PII nội bộ: chỉ nhân viên được quyền qua BFF, không endpoint public, không cache công khai hoặc gộp vào catalog Amazon/marketplace. Không index token/chat/secret và field ngoài allowlist.
- Index/credentials tách khỏi catalog công khai. Search key chỉ đọc đúng index; worker key ghi đúng scope; quyền tạo/rebuild được cấp qua quy trình quản trị riêng, không cluster admin cho browser/BFF.
- Mã/phone/status keyword, tên/mô tả text, giá numeric, ngày date. ID tài liệu trùng DB; ưu tiên mã chính xác, phone chuẩn cùng lúc lưu; relevance và phân trang theo REQUIREMENTS. Tìm không dấu là tùy chọn; không tự cài plugin hoặc thêm synonym chưa duyệt.
- Backend nhận query/filter/group allowlist với giới hạn, không raw DSL/wildcard/regex tùy ý. Khi mở detail hoặc xử lý đơn luôn đọc DB và kiểm quyền lại. Không để count/aggregation lộ dữ liệu ngoài quyền.
- Transaction DB ghi outbox tối thiểu; worker lease/retry/idempotency/version để event cũ không ghi đè mới. Đơn index lấy tổng/tên từ snapshot dòng, không từ sản phẩm hiện tại. Cơ chế này cần được triển khai và kiểm thực, chưa có ở sales.
- ES lỗi không rollback nghiệp vụ đã commit. Search trả lỗi dịch vụ, không `items=[]` giả không có dữ liệu hoặc fallback âm thầm làm như ES hoạt động. Lưu lỗi đã lọc PII, retry hoặc reindex được hướng dẫn/kiểm chứng.
- Có lệnh initial load và reindex: chạy hai lần sau thêm/sửa/xóa phải khớp nguồn, không trùng/stale. Không xóa index đang dùng trước khi kiểm bản thay thế; quy trình khôi phục phải mô tả quyền và side effect.

Quy tắc cho phép triển khai theo requirements không tự cho phép gửi dữ liệu khách thật sang Elastic hosted hoặc dịch vụ khác. Dùng dev/fixture khai báo riêng; dữ liệu thật và tích hợp bên ngoài cần ủy quyền cụ thể.

## Ngoài phạm vi và bằng chứng

Không cần caption/LLM, payment, SMS, realtime chat, Storage upload hay shipping để hoàn thành sales C1–C6. Giữ tích hợp cũ và bảo vệ cũ, không phát triển thêm ngoài nhiệm vụ.

Cần nghiệm thu C5 bằng KT23–KT25: truy vấn/phân trang/mở đúng detail; dừng ES nhưng tạo/xác nhận đơn vẫn được; khôi phục/nạp lại hai lần không trùng và giữ lịch sử. Build/unit/fixture không thay kiểm tra dịch vụ thật. Trạng thái ở [TESTING](TESTING.md).
