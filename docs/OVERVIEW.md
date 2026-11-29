# Tổng quan quản lý bán hàng nội bộ

Baseline hiện hành là [REQUIREMENTS](REQUIREMENTS.md), tiếp nhận 29/10/2026 và đồng bộ tài liệu 08/11/2026. Hệ thống phục vụ **một công ty**: nhân viên quản lý danh mục, sản phẩm, khách hàng, nhiều kho, tồn và đơn. Khách không đặt hàng trực tiếp, không cần tài khoản. Tiếng Việt, giá VND nguyên, số lượng nguyên; một đơn xuất từ một kho.

Tám bảng nghiệp vụ: categories, products, customers, warehouses, inventory, orders, order_items, stock_movements. Hai bảng nối tồn và chi tiết đơn dùng khóa ghép. DRAFT chưa giữ/trừ tồn; CONFIRMED trừ kho và SALE; COMPLETED không trừ thêm; hủy xác nhận hoàn kho gốc/CANCEL một lần. Snapshot người nhận/tên/giá không tự đổi theo nguồn. Chuẩn nghiệm thu: KT01–KT28.

Giữ Vite/React, Next.js BFF, TypeScript/Zod, pnpm, Supabase PostgreSQL/Auth và Elasticsearch. Sales tách schema/module khỏi commerce, dùng Auth có sẵn nhưng customers độc lập Auth. PostgreSQL là nguồn nghiệp vụ; transaction bảo đảm đơn/tồn/lịch sử cùng thành công hoặc rollback. Elasticsearch có ba nhóm index nội bộ sản phẩm/khách/đơn, không quyết định giá/tồn; lỗi ES không hủy giao dịch DB.

Có backend C1 cho bốn bảng nền và test cục bộ, chưa có UI nội bộ hoặc bằng chứng sales trên Supabase/PostgreSQL nhiều connection thật. C2–C6 chưa triển khai/nghiệm thu. Chi tiết trạng thái ở [ROADMAP](ROADMAP.md), [TESTING](TESTING.md), không suy ra hoàn thành từ tài liệu.

Caption AI, marketplace mở rộng, chat, thanh toán trực tuyến, thuế/giảm giá, giao từng phần, vận chuyển, trả hàng sau giao và quy trình mua hàng nhà cung cấp ngoài phạm vi. Mã/tài liệu cũ được giữ, không được dùng thay nghiệp vụ sales.

Auth/phân quyền là mở rộng của đề bài nhưng không được bỏ bảo vệ server/RLS hiện có. Index khách/đơn được giới hạn nội bộ theo AGENTS/D041, tách catalog công khai; không tự gửi PII thật sang dịch vụ khác. Nghiệm thu môn học không phải phê duyệt production.
