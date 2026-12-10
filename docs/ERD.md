# Sơ đồ cơ sở dữ liệu

**Cập nhật CSDL 30/11/2026:** RPC đơn hàng C3/C4 và trigger/receipt đã áp dụng lên hosted Shopbase; xác minh 12/12 bảng RLS, quyền RPC và dữ liệu cũ không đổi. HTTP/UI đơn và JWT staff cho RPC mới chưa nghiệm thu. Xem [CSDL đơn hàng](SALES_ORDER_DATABASE.md) và [biên bản hosted](SALES_ORDERS_HOSTED_DEPLOYMENT.md); các trạng thái theo ngày cũ bên dưới là lịch sử.


Dữ liệu sales mới nhất 29/11/2026: **7.803 sản phẩm** có liên kết nguồn, 5 danh mục, 1 kho, 7.803 tồn bằng 0; giữ nguyên 100 sản phẩm cũ và đầy đủ 70 tên nguồn dài. Giá VND mẫu đồ án. [Biên bản nhập đầy đủ](SALES_CATALOG_FULL_IMPORT.md) · [Cách dự án hoạt động](HOW_SHOPBASE_WORKS.md). Chưa hoàn tất đơn/Elasticsearch sales hoặc cấp staff.

Cập nhật hosted 29/11/2026: project **shopbase** (`rbhqkpjvbnuhhfhwrhdo`) đã có đủ tám bảng nghiệp vụ `sales` + `staff` và hai RPC C1/C2, được SELECT xác minh trực tiếp. Chưa hoàn tất luồng đơn C3/C4, Elasticsearch sales C5 hoặc nghiệm thu hosted. Xem [biên bản triển khai](SALES_HOSTED_DEPLOYMENT.md). Các trạng thái kiểm thử cũ bên dưới giữ bối cảnh theo ngày.

Sơ đồ này được dựng từ SQL migrations trong repository và đối chiếu với `REQUIREMENTS.md`, `DATABASE.md`, `SALES_DESIGN.md`. Toàn bộ migration chain đã được áp dụng lên PostgreSQL 17.11 cô lập để kiểm cấu trúc và C2; Auth/PostgREST đã kiểm trên Supabase local (xem [TESTING](TESTING.md)); trạng thái hosted theo các biên bản triển khai.

## Sales — các migration trong repository

Migration `202610290001_sales_foundation.sql` tạo bốn bảng nghiệp vụ nền và bảng kỹ thuật `sales.staff`:

```mermaid
erDiagram
    AUTH_USERS ||--o| SALES_STAFF : "user_id"
    SALES_CATEGORIES ||--o{ SALES_PRODUCTS : "category_id"

    AUTH_USERS {
        uuid id PK
    }
    SALES_STAFF {
        uuid user_id PK
        text role
        boolean is_active
    }
    SALES_CATEGORIES {
        uuid id PK
        varchar code UK
        varchar name
        boolean is_active
    }
    SALES_PRODUCTS {
        uuid id PK
        varchar sku UK
        uuid category_id FK
        numeric current_price
        boolean is_active
    }
    SALES_CUSTOMERS {
        uuid id PK
        varchar code UK
        varchar phone UK
        boolean is_active
    }
    SALES_WAREHOUSES {
        uuid id PK
        varchar code UK
        boolean is_active
    }
```

`SALES_CUSTOMERS` và `SALES_WAREHOUSES` hiện chưa có FK tới bảng nghiệp vụ sales khác. Khách hàng không liên kết với `auth.users`.

## Sales — mô hình đích theo requirements

Migration `202611150001_sales_erd_alignment.sql` định nghĩa bốn bảng còn lại để hoàn tất tám bảng nghiệp vụ trong schema `sales`. Migration `202611160001_sales_inventory_api.sql` bổ sung RPC vận hành C2 cho inventory/stock_movements và guard ngừng kho. C3/C4 cho đơn hàng chưa triển khai.

```mermaid
erDiagram
    CATEGORIES ||--o{ PRODUCTS : "category_id"
    CUSTOMERS ||--o{ ORDERS : "customer_id"
    WAREHOUSES ||--o{ ORDERS : "warehouse_id"
    ORDERS ||--|{ ORDER_ITEMS : "order_id"
    PRODUCTS ||--o{ ORDER_ITEMS : "product_id"
    WAREHOUSES ||--o{ INVENTORY : "warehouse_id"
    PRODUCTS ||--o{ INVENTORY : "product_id"
    INVENTORY ||--o{ STOCK_MOVEMENTS : "warehouse_id + product_id"
    ORDERS o|--o{ STOCK_MOVEMENTS : "order_id nullable"

    CATEGORIES {
        uuid id PK
        varchar code UK
        varchar name
        boolean is_active
    }
    PRODUCTS {
        uuid id PK
        varchar sku UK
        uuid category_id FK
        numeric current_price
        boolean is_active
    }
    CUSTOMERS {
        uuid id PK
        varchar code UK
        varchar phone UK
        boolean is_active
    }
    WAREHOUSES {
        uuid id PK
        varchar code UK
        boolean is_active
    }
    INVENTORY {
        uuid warehouse_id PK
        uuid product_id PK
        integer quantity
    }
    ORDERS {
        uuid id PK
        varchar code UK
        uuid customer_id FK
        uuid warehouse_id FK
        varchar status
    }
    ORDER_ITEMS {
        uuid order_id PK
        uuid product_id PK
        integer quantity
        numeric unit_price
    }
    STOCK_MOVEMENTS {
        uuid id PK
        uuid warehouse_id FK
        uuid product_id FK
        uuid order_id FK "nullable"
        uuid request_key UK
        integer quantity_delta
    }
```

`inventory` dùng khóa chính ghép `(warehouse_id, product_id)`. `order_items` dùng khóa chính ghép `(order_id, product_id)`. `stock_movements` tham chiếu cặp kho–sản phẩm trong `inventory`; `order_id` để trống với nhập/xuất/điều chỉnh thủ công. Migration chain và RPC C2 đã được kiểm trong DB PostgreSQL cô lập riêng, không phải bằng chứng schema đã tồn tại trên Supabase đang chạy.

## Các schema khác trong migration tree

Các bảng cũ vẫn nằm trong repository để giữ tương thích. Chúng tách biệt với sales:

| Schema | Số bảng trong migrations | Phạm vi |
|---|---:|---|
| `public` | 5 | profile, quyền, địa chỉ, shop và thành viên shop |
| `private` | 1 | audit log |
| `catalog_import` | 2 | dữ liệu catalog nguồn, không phải hàng sales |
| `commerce` | 13 | marketplace cũ: sản phẩm/variants, tồn, giỏ, đơn và lịch sử |
| `chat` | 3 | hội thoại, tin nhắn, thành viên hội thoại |
| `sales` | 9 | staff và tám bảng nghiệp vụ sales sau khi áp dụng chuỗi ba migration sales |

`commerce.inventory`, `commerce.orders`, `commerce.order_items` là bảng marketplace cũ với cấu trúc và vòng đời khác; không thay cho các bảng cùng tên trong schema `sales`.

## Giới hạn xác minh

Ngày 15/11/2026 đã kiểm Supabase Dashboard của dự án ở nhánh `main` đang gắn nhãn `PRODUCTION`. Schema selector hiển thị `public` và `catalog_import`, không có `sales`, `commerce` hoặc `chat`; trang Database Migrations hiển thị “Run your first migration”. Đây là ảnh chụp lịch sử tại ngày đó, không phải kiểm tra production trực tiếp trong lượt hiện tại.

Kiểm tra PostgreSQL raw chạy trên DB local cô lập và không ghi migration history Supabase. Phiên này không có endpoint Supabase dev, nên JWT/Auth/PostgREST và policy theo vai trò chưa được nghiệm thu. Không chạy `supabase db push` vào project hiện hữu: trước hết phải rà history được quản lý thủ công và chọn DB dev biệt lập. Không migration nào được áp dụng lên project hiện hữu hoặc production.

## Bổ sung C3/C4 trong repository — 30/11/2026

Tám bảng nghiệp vụ giữ nguyên. Schema sales sau toàn bộ migration có **14 bảng** (đối chiếu DB local 10/12/2026):
8 nghiệp vụ, staff, catalog_import_batches, product_catalog_sources, order_requests,
search_outbox và search_state (hai bảng sau phục vụ đồng bộ tìm kiếm C5).
Bảng thống kê 9 bảng ở trên mô tả mốc ba migration cũ.

`order_requests(request_key UUID PK, actor_id UUID FK auth.users RESTRICT, input JSONB,
result JSONB, created_at TIMESTAMPTZ)` là receipt kỹ thuật, có index actor_id, RLS bật
và không grant cho browser/service_role. Không FK tới orders để giữ kết quả replay
sau khi xóa nháp. Quan hệ nghiệp vụ không thay đổi; total vẫn tính từ order_items.

RPC `sales_order_api` và trigger bảo vệ snapshot/trạng thái/SALE/CANCEL được mô tả
tại [CSDL đơn hàng](SALES_ORDER_DATABASE.md). Migration mới đã được SELECT xác minh trên hosted theo
[biên bản 30/11](SALES_ORDERS_HOSTED_DEPLOYMENT.md); sơ đồ không thay bằng chứng
nghiệm thu JWT/UI.
