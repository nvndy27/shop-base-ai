-- Read-only verification. Run as a trusted DBA on the selected database.
-- Does not apply migrations, grant permissions, repair history or create staff.
do $$
declare table_name text; helper regprocedure;
begin
  foreach table_name in array array['categories','products','customers','warehouses',
    'inventory','orders','order_items','stock_movements','staff','catalog_import_batches',
    'product_catalog_sources','order_requests'] loop
    if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='sales' and c.relname=table_name and c.relkind='r' and c.relrowsecurity) then
      raise exception 'Missing sales table or RLS: %', table_name;
    end if;
    if has_table_privilege('anon','sales.'||table_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      or has_table_privilege('authenticated','sales.'||table_name,'INSERT,UPDATE,DELETE,TRUNCATE') then
      raise exception 'Unexpected direct sales table privilege: %', table_name;
    end if;
  end loop;
  if has_table_privilege('authenticated','sales.order_requests','SELECT') then
    raise exception 'Order receipts exposed';
  end if;
  if has_function_privilege('anon','public.sales_order_api(jsonb)','EXECUTE')
    or has_function_privilege('service_role','public.sales_order_api(jsonb)','EXECUTE')
    or not has_function_privilege('authenticated','public.sales_order_api(jsonb)','EXECUTE') then
    raise exception 'Incorrect order RPC grants';
  end if;
  foreach helper in array array['sales.order_text(text,text,integer)'::regprocedure,
    'sales.order_detail(uuid)'::regprocedure,'sales.guard_order_content()'::regprocedure,
    'sales.check_order_ledger()'::regprocedure,'sales.enforce_order_has_item()'::regprocedure] loop
    if has_function_privilege('anon',helper,'EXECUTE') or has_function_privilege('authenticated',helper,'EXECUTE')
      or has_function_privilege('service_role',helper,'EXECUTE') then
      raise exception 'Internal order helper exposed: %', helper;
    end if;
  end loop;
  if exists(select 1 from sales.orders o where not exists(select 1 from sales.order_items i where i.order_id=o.id)) then
    raise exception 'Order without items';
  end if;
  if exists(select 1 from sales.orders o join sales.order_items i on i.order_id=o.id
    group by o.id having count(*)>1000 or sum(i.quantity::numeric*i.unit_price)>99999999999999) then
    raise exception 'Order amount or line count exceeds limit';
  end if;
  if exists(select 1 from sales.stock_movements m left join sales.orders o on o.id=m.order_id
    left join sales.order_items i on i.order_id=m.order_id and i.product_id=m.product_id
    where m.order_id is not null and (o.id is null or i.product_id is null or m.warehouse_id<>o.warehouse_id
      or (m.movement_type='SALE' and (o.confirmed_at is null or m.quantity_delta<>-i.quantity))
      or (m.movement_type='CANCEL' and (o.status<>'CANCELLED' or o.confirmed_at is null or m.quantity_delta<>i.quantity)))) then
    raise exception 'Ledger does not match order snapshots';
  end if;
  if exists(select 1 from sales.orders o join sales.order_items i on i.order_id=o.id where
    (o.confirmed_at is not null) <> exists(select 1 from sales.stock_movements m where m.order_id=o.id
      and m.product_id=i.product_id and m.movement_type='SALE')
    or (o.status='CANCELLED' and o.confirmed_at is not null) <> exists(select 1 from sales.stock_movements m
      where m.order_id=o.id and m.product_id=i.product_id and m.movement_type='CANCEL')) then
    raise exception 'Missing or unexpected SALE/CANCEL';
  end if;
end $$;
select 'sales schema, RLS, grants and order ledger verified' as result;
