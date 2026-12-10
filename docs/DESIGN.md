# Thiết kế giao diện bán hàng nội bộ

Nguồn nghiệp vụ: [REQUIREMENTS](REQUIREMENTS.md); API thực có: [API](API.md). UI sales đang chạy tại một route `/internal/sales` (cập nhật 05/12/2026): thanh bên tối chia "Dữ liệu nền" và "Vận hành", trạng thái đơn dạng nhãn chữ, tổng đơn cỡ lớn. Bản marketplace cũ: [DESIGN-marketplace-baseline](DESIGN-marketplace-baseline.md). [Tham chiếu gốc](reference/DESIGN-claude.md) chỉ là phong cách, không sao chép logo/brand Claude.

## Nguyên tắc

Ưu tiên bảng dữ liệu/form thao tác cho nhân viên, không hero marketing, giỏ hàng, shop công khai hoặc nút AI. Tiếng Việt, tiền VND không sai số; không đưa thuật ngữ Supabase/Elasticsearch vào nhãn nghiệp vụ. Tái sử dụng component/token của frontend hiện có, không tự thêm framework UI hoặc đổi thiết kế ngoài phần sales.

Giữ phong cách kem/san hô tối giản: canvas #faf9f5, surface #f5f0e8, card #efe9de, ink #141413, body #3d3d3a, muted #6c6a64, border #e6dfd8; primary #cc785c, primary-action #a9583e; error #c64545, success #257044. Không mặc định chữ trắng nhỏ trên primary; kiểm WCAG AA và không chỉ dựa màu cho trạng thái. Giữ hỗ trợ theme sáng/tối hiện có, kiểm tương phản cả hai.

Body Inter/system-ui 16px, label 14px, metadata 12–13px. Heading có thể dùng serif hiện có nhưng bảng/form ưu tiên sans-serif dễ đọc, H1 24–32px, không kích thước landing page. Spacing 4/8/12/16/24/32/48px, container tối đa 1280px, gutter 24px desktop/16px mobile, input/button 8px và card 12px; tái sử dụng component thay tạo bộ style mới.

## Cấu trúc màn hình đề xuất

Tên đường dẫn dưới đây là kế hoạch, không khẳng định route đã chạy.

| Màn | Nội dung/hành động | Mốc |
|---|---|---|
| `/internal/categories` | Bảng mã/tên/trạng thái, form, active/delete có lý do lỗi tham chiếu | C1 |
| `/internal/products` | SKU/tên/danh mục/đơn vị/giá/trạng thái; CRUD, không nhập tồn chung | C1 |
| `/internal/customers` | Mã/tên/phone/email/địa chỉ/trạng thái; không bắt tạo account | C1; lịch sử đơn C3–C4 |
| `/internal/warehouses` | Mã/tên/địa chỉ/trạng thái; ngừng có điều kiện | C1; guard tồn/đơn C2–C3 |
| `/internal/inventory` | Chọn kho/sản phẩm, phân bổ tồn 0; nhập/xuất/điều chỉnh với lý do | C2 |
| `/internal/stock-movements` | Lịch sử lọc kho/sản phẩm/ngày/đơn, không nút sửa/xóa | C2/C4 |
| `/internal/orders` và chi tiết | Danh sách mã/khách/ngày/kho/trạng thái/tổng; nháp và chuyển trạng thái | C3–C4 |
| `/internal/search` | Chọn sản phẩm/khách/đơn, query, kết quả ngắn, phân trang/mở detail | C5 |

Sidebar/top navigation thích ứng mobile; bảng có phân trang, thao tác rõ, thông tin quan trọng trước. Không dựng KPI/chart/report ngoài requirements. Bảng phức tạp được scroll trong vùng có nhãn, không tràn toàn trang.

## Form và trạng thái nghiệp vụ

- Mã/phone chuẩn hóa theo server; giải thích định dạng, lỗi field + summary có focus. Không biến dữ liệu sai thành hợp lệ ở client; không chỉ validate UI.
- Giá sản phẩm VND nguyên, không âm; giá dòng lấy server và read-only. Tổng hiển thị từ dòng server, không input tổng hoặc phí/thuế tự thêm.
- Nháp chọn khách/kho, ít nhất một dòng và không trùng sản phẩm. Cho sửa người nhận riêng, đổi khách lấy snapshot mới và yêu cầu kiểm tra trước lưu. Nút chủ động lấy giá mới; thay giá sản phẩm không tự đổi nháp.
- Khi DRAFT hiển thị rõ chưa giữ/trừ tồn. Xác nhận kiểm lại dữ liệu và tồn trên server; lỗi một dòng không được hiện thành công một phần.
- Sau CONFIRMED khóa khách/người nhận/kho/dòng/giá; chỉ hoàn tất hoặc hủy trước giao. COMPLETED/CANCELLED chỉ xem; không mở lại đơn. Nút xác nhận hủy nhắc hoàn kho nếu đã xác nhận.
- Kho thủ công giữ request_key khi retry cùng thao tác; không sinh key mới chỉ vì timeout. Không sửa quantity trực tiếp hoặc sửa/xóa ledger.
- Loading/skeleton, empty, lỗi/retry, chưa cấu hình và thành công phải khác nhau. ES lỗi không được thông báo “không tìm thấy”; lỗi lưu giữ nguyên input. Không giả dữ liệu/thành công khi thiếu backend.

## Accessibility và nghiệm thu

Label/focus visible, thứ tự bàn phím hợp lý, modal trap/return focus và Escape, control khoảng 44px, thông báo lỗi/thành công qua live region. Kiểm zoom 200%, reduced-motion, viewport 360/768/1280 và theme hiện có. Không tự thêm dữ liệu “đã giao/đã xác minh” hoặc fixture vào luồng thật.

Bảng đường dẫn ở trên là kế hoạch tách route; chưa tách. Screenshot không thay nghiệm thu transaction/quyền/KT ở [TESTING](TESTING.md).
