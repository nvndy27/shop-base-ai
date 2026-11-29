-- Add the remaining sales ERD tables in the isolated sales schema.
-- This is structural only; sales inventory/order RPCs remain a later milestone.
-- Existing public, commerce, catalog_import, and chat objects are untouched.
-- Recovery: disable sales entry points and forward-fix; do not drop sales history.
begin;

create table sales.inventory (
  warehouse_id uuid not null references sales.warehouses(id) on delete restrict,
  product_id uuid not null references sales.products(id) on delete restrict,
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (warehouse_id, product_id)
);
create index inventory_product_idx on sales.inventory(product_id);

create table sales.orders (
  id uuid primary key default gen_random_uuid(),
  code varchar(30) not null unique
    check (code ~ '^[A-Z0-9][A-Z0-9_-]*$'),
  customer_id uuid not null references sales.customers(id) on delete restrict,
  warehouse_id uuid not null references sales.warehouses(id) on delete restrict,
  status varchar(20) not null default 'DRAFT'
    check (status in ('DRAFT', 'CONFIRMED', 'COMPLETED', 'CANCELLED')),
  placed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  recipient_name varchar(150) not null
    check (char_length(btrim(recipient_name)) between 1 and 150),
  recipient_phone varchar(20) not null check (recipient_phone ~ '^\+84[1-9][0-9]{8}$'),
  shipping_address varchar(300) not null
    check (char_length(btrim(shipping_address)) between 1 and 300),
  note varchar(500),
  constraint orders_status_timestamps check (
    (status = 'DRAFT' and confirmed_at is null and completed_at is null and cancelled_at is null)
    or (status = 'CONFIRMED' and confirmed_at is not null and completed_at is null and cancelled_at is null)
    or (status = 'COMPLETED' and confirmed_at is not null and completed_at is not null and cancelled_at is null)
    or (status = 'CANCELLED' and cancelled_at is not null and completed_at is null)
  ),
  constraint orders_timestamp_order check (
    (confirmed_at is null or confirmed_at >= placed_at)
    and (completed_at is null or completed_at >= coalesce(confirmed_at, placed_at))
    and (cancelled_at is null or cancelled_at >= coalesce(confirmed_at, placed_at))
  )
);
create index orders_customer_idx on sales.orders(customer_id, placed_at desc, id);
create index orders_warehouse_status_idx on sales.orders(warehouse_id, status, placed_at, id);
create index orders_status_placed_idx on sales.orders(status, placed_at, id);

create table sales.order_items (
  order_id uuid not null references sales.orders(id) on delete restrict,
  product_id uuid not null references sales.products(id) on delete restrict,
  product_name_at_order varchar(200) not null
    check (char_length(btrim(product_name_at_order)) between 1 and 200),
  quantity integer not null check (quantity between 1 and 1000000),
  unit_price numeric(14,0) not null check (unit_price between 0 and 99999999999999),
  primary key (order_id, product_id)
);
create index order_items_product_idx on sales.order_items(product_id);

create table sales.stock_movements (
  id uuid primary key default gen_random_uuid(),
  warehouse_id uuid not null,
  product_id uuid not null,
  order_id uuid references sales.orders(id) on delete restrict,
  movement_type varchar(20) not null
    check (movement_type in ('IN', 'OUT', 'ADJUSTMENT', 'SALE', 'CANCEL')),
  quantity_delta integer not null check (quantity_delta <> 0 and quantity_delta > -2147483648),
  reason varchar(300) not null check (char_length(btrim(reason)) between 1 and 300),
  request_key uuid not null unique,
  occurred_at timestamptz not null default now(),
  constraint stock_movements_inventory_fk
    foreign key (warehouse_id, product_id)
    references sales.inventory(warehouse_id, product_id) on delete restrict,
  constraint stock_movements_delta_sign check (
    (movement_type in ('IN', 'CANCEL') and quantity_delta > 0)
    or (movement_type in ('OUT', 'SALE') and quantity_delta < 0)
    or movement_type = 'ADJUSTMENT'
  ),
  constraint stock_movements_order_scope check (
    (movement_type in ('SALE', 'CANCEL') and order_id is not null)
    or (movement_type in ('IN', 'OUT', 'ADJUSTMENT') and order_id is null)
  )
);
create unique index stock_movements_order_product_type_uq
  on sales.stock_movements(order_id, product_id, movement_type)
  where movement_type in ('SALE', 'CANCEL');
create index stock_movements_inventory_time_idx
  on sales.stock_movements(warehouse_id, product_id, occurred_at desc, id);
create index stock_movements_order_idx on sales.stock_movements(order_id);

-- A saved order must retain at least one detail row. Deferral permits inserting
-- an order and its first item in the same transaction.
create function sales.enforce_order_has_item() returns trigger
language plpgsql set search_path = '' as $$
declare
  affected_order_ids uuid[] := '{}';
  affected_order_id uuid;
begin
  if tg_table_name = 'orders' then
    if tg_op <> 'INSERT' then
      affected_order_ids := array_append(affected_order_ids, old.id);
    end if;
    if tg_op <> 'DELETE' then
      affected_order_ids := array_append(affected_order_ids, new.id);
    end if;
  else
    if tg_op <> 'INSERT' then
      affected_order_ids := array_append(affected_order_ids, old.order_id);
    end if;
    if tg_op <> 'DELETE' then
      affected_order_ids := array_append(affected_order_ids, new.order_id);
    end if;
  end if;

  -- Lock parents in a stable order so concurrent deletes of different final
  -- items cannot both pass the deferred non-empty check under READ COMMITTED.
  -- This is per trigger event; multi-order RPCs must pre-lock every affected
  -- order ID in sorted order before changing any order_items rows.
  for affected_order_id in
    select distinct affected.id
    from unnest(affected_order_ids) as affected(id)
    where affected.id is not null
    order by affected.id
  loop
    perform 1
    from sales.orders o
    where o.id = affected_order_id
    for update;

    if exists (select 1 from sales.orders o where o.id = affected_order_id)
      and not exists (select 1 from sales.order_items i where i.order_id = affected_order_id)
    then
      raise exception using
        errcode = '23514',
        constraint = 'orders_require_at_least_one_item',
        message = 'ORDER_REQUIRES_ITEM';
    end if;
  end loop;
  return null;
end
$$;
create constraint trigger orders_require_item
  after insert or update on sales.orders
  deferrable initially deferred
  for each row execute function sales.enforce_order_has_item();
create constraint trigger order_items_keep_order_nonempty
  after insert or update or delete on sales.order_items
  deferrable initially deferred
  for each row execute function sales.enforce_order_has_item();

create function sales.reject_stock_movement_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '42501', message = 'STOCK_MOVEMENTS_IMMUTABLE';
end
$$;
create trigger stock_movements_immutable
  before update or delete on sales.stock_movements
  for each row execute function sales.reject_stock_movement_mutation();

alter table sales.inventory enable row level security;
alter table sales.orders enable row level security;
alter table sales.order_items enable row level security;
alter table sales.stock_movements enable row level security;

-- Keep the new tables inaccessible to browser and service-role clients until
-- the matching server-authorized RPCs are implemented and reviewed.
revoke all on sales.inventory, sales.orders, sales.order_items, sales.stock_movements
  from public, anon, authenticated, service_role;
revoke all on function sales.enforce_order_has_item() from public, anon, authenticated, service_role;
revoke all on function sales.reject_stock_movement_mutation() from public, anon, authenticated, service_role;

commit;
