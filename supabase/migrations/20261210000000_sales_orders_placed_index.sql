-- SALES_DESIGN lists an index on orders (placed_at, id) for the unfiltered order list; it was never created.
-- Rollback: drop index sales.orders_placed_idx;
create index if not exists orders_placed_idx on sales.orders(placed_at, id);
