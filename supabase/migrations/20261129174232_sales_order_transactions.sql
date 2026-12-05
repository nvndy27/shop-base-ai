-- C3/C4 database contract. Additive; no changes to existing data or staff grants.
-- Recovery: revoke EXECUTE on public.sales_order_api(jsonb), then forward-fix.
-- Never drop orders, immutable ledger, or idempotency receipts to recover.
begin;

-- Deferred events run after the SECURITY DEFINER RPC has restored its caller.
-- These internal, non-executable trigger functions need owner visibility at
-- commit; authenticated callers still have no direct table writes.
alter function sales.enforce_order_has_item() security definer;

create table sales.order_requests (
  request_key uuid primary key,
  actor_id uuid not null references auth.users(id) on delete restrict,
  input jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index order_requests_actor_idx on sales.order_requests(actor_id);
alter table sales.order_requests enable row level security;
revoke all on sales.order_requests from public, anon, authenticated, service_role;
comment on table sales.order_requests is 'Private atomic mutation receipts; may contain recipient snapshots. No browser access or logging.';

create or replace function sales.allowed(t text, writing boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from sales.staff s where s.user_id = auth.uid() and s.is_active
    and (s.role = 'manager' or not writing
      or (s.role = 'sales' and t in ('customers', 'orders'))
      or (s.role = 'warehouse' and t in ('inventory', 'stock_movements'))))
$$;

-- Shared normalization validates text before assignment to bounded SQL types.
create function sales.order_text(value text, field_name text, max_length integer) returns text
language plpgsql immutable set search_path = '' as $$
declare cleaned text;
begin
  if field_name = 'code' then
    cleaned := upper(btrim(value));
    if cleaned !~ '^[A-Z0-9][A-Z0-9_-]*$' then raise check_violation using message='INVALID_CODE'; end if;
  elsif field_name = 'phone' then
    if value !~ '^[+0-9 .-]+$' then raise check_violation using message='INVALID_PHONE'; end if;
    cleaned := regexp_replace(value, '[ .-]', '', 'g');
    if left(cleaned,1) = '0' then cleaned := '+84' || substr(cleaned,2); end if;
    if cleaned !~ '^\+84[1-9][0-9]{8}$' then raise check_violation using message='INVALID_PHONE'; end if;
  elsif field_name = 'note' then
    cleaned := nullif(btrim(normalize(value,NFC)), '');
  else
    cleaned := btrim(regexp_replace(normalize(value,NFC), '[[:space:]]+', ' ', 'g'));
  end if;
  if (field_name <> 'note' and (cleaned is null or cleaned = '')) or char_length(cleaned)>max_length then
    raise check_violation using message='INVALID_ORDER_TEXT';
  end if;
  return cleaned;
end $$;

create function sales.guard_order_content() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'order_items' then
    if tg_op = 'UPDATE' and (new.order_id,new.product_id) is distinct from (old.order_id,old.product_id) then
      raise check_violation using message='IMMUTABLE_ITEM_KEY';
    end if;
    perform 1 from sales.orders o where o.id = case when tg_op='DELETE' then old.order_id else new.order_id end
      and o.status='DRAFT' for update;
    if not found then raise check_violation using message='ORDER_LOCKED'; end if;
    if tg_op <> 'DELETE' then
      new.product_name_at_order := sales.order_text(new.product_name_at_order,'text',200);
      return new;
    end if;
    return old;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then raise check_violation using message='ORDER_LOCKED'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' and new.status <> 'DRAFT' then
    raise check_violation using message='INVALID_ORDER_TRANSITION';
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.code <> old.code or new.placed_at <> old.placed_at then
      raise check_violation using message='IMMUTABLE_ORDER_IDENTITY';
    end if;
    if old.status <> 'DRAFT' and
      (to_jsonb(new) - array['status','updated_at','completed_at','cancelled_at']) is distinct from
      (to_jsonb(old) - array['status','updated_at','completed_at','cancelled_at']) then
      raise check_violation using message='ORDER_LOCKED';
    end if;
    if new.status <> old.status and not (
      (old.status='DRAFT' and new.status in ('CONFIRMED','CANCELLED')) or
      (old.status='CONFIRMED' and new.status in ('COMPLETED','CANCELLED'))
    ) then raise check_violation using message='INVALID_ORDER_TRANSITION'; end if;
    if old.status in ('COMPLETED','CANCELLED') and new is distinct from old then
      raise check_violation using message='ORDER_LOCKED';
    end if;
  end if;
  new.code := sales.order_text(new.code,'code',30);
  new.recipient_name := sales.order_text(new.recipient_name,'text',150);
  new.recipient_phone := sales.order_text(new.recipient_phone,'phone',20);
  new.shipping_address := sales.order_text(new.shipping_address,'text',300);
  new.note := sales.order_text(new.note,'note',500);
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger orders_guard_content before insert or update or delete on sales.orders
  for each row execute function sales.guard_order_content();
create trigger order_items_guard_content before insert or update or delete on sales.order_items
  for each row execute function sales.guard_order_content();

-- Verify ledger against FINAL transaction state, including trusted SQL writes.
create function sales.check_order_ledger() returns trigger
language plpgsql security definer set search_path = '' as $$
declare oid uuid; o sales.orders%rowtype; expected_sale boolean; expected_cancel boolean;
begin
  if tg_table_name='orders' then oid := new.id; else oid := new.order_id; end if;
  if oid is null then return null; end if;
  select * into o from sales.orders where id=oid;
  if not found then return null; end if;
  expected_sale := o.confirmed_at is not null;
  expected_cancel := o.status='CANCELLED' and expected_sale;
  if exists (
    select 1 from sales.stock_movements m left join sales.order_items i
      on i.order_id=m.order_id and i.product_id=m.product_id
    where m.order_id=oid and (i.product_id is null or m.warehouse_id<>o.warehouse_id
      or (m.movement_type='SALE' and (not expected_sale or m.quantity_delta<>-i.quantity))
      or (m.movement_type='CANCEL' and (not expected_cancel or m.quantity_delta<>i.quantity)))
  ) or exists (
    select 1 from sales.order_items i where i.order_id=oid and (
      expected_sale <> exists(select 1 from sales.stock_movements m
        where m.order_id=oid and m.product_id=i.product_id and m.movement_type='SALE')
      or expected_cancel <> exists(select 1 from sales.stock_movements m
        where m.order_id=oid and m.product_id=i.product_id and m.movement_type='CANCEL'))
  ) then raise check_violation using message='ORDER_LEDGER_MISMATCH'; end if;
  if (select count(*) from sales.order_items where order_id=oid)>1000 or
    (select sum(quantity::numeric*unit_price) from sales.order_items where order_id=oid)>99999999999999 then
    raise check_violation using message='ORDER_LIMIT_EXCEEDED';
  end if;
  return null;
end $$;
create constraint trigger orders_check_ledger after insert or update on sales.orders
  deferrable initially deferred for each row execute function sales.check_order_ledger();
create constraint trigger stock_movements_check_order after insert on sales.stock_movements
  deferrable initially deferred for each row execute function sales.check_order_ledger();
create constraint trigger order_items_check_ledger after insert or update on sales.order_items
  deferrable initially deferred for each row execute function sales.check_order_ledger();

create function sales.order_detail(oid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(o) || jsonb_build_object(
    'total',coalesce((select sum(i.quantity::numeric*i.unit_price) from sales.order_items i where i.order_id=o.id),0)::text,
    'items',coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('line_total',(i.quantity::numeric*i.unit_price)::text)
      order by i.product_id) from sales.order_items i where i.order_id=o.id),'[]'::jsonb))
  from sales.orders o where o.id=oid
$$;

create function public.sales_order_api(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := p_input->>'op'; d jsonb := coalesce(p_input->'data','{}'::jsonb);
  oid uuid; request_id uuid; receipt sales.order_requests%rowtype;
  o sales.orders%rowtype; c sales.customers%rowtype; p sales.products%rowtype;
  line jsonb; normalized_items jsonb; pid uuid; wid uuid; cid uuid;
  recipient jsonb; field_name text; field_value text; amount numeric; total numeric;
  active boolean; quantity_now integer; delta integer; response jsonb;
  page_number integer; page_size integer; from_time timestamptz; to_time timestamptz;
  filter_customer uuid; filter_status text; filter_code text; item_count integer;
begin
  if jsonb_typeof(p_input) is distinct from 'object'
    or p_input - array['op','id','data','request_key'] <> '{}'::jsonb
    or op is null or op not in ('list','get','create','update','refresh_prices','delete','confirm','complete','cancel')
    or jsonb_typeof(d) is distinct from 'object' then raise invalid_parameter_value; end if;
  if not sales.allowed('orders',op not in ('list','get')) then raise insufficient_privilege; end if;
  if p_input ? 'id' then
    if jsonb_typeof(p_input->'id') <> 'string' then raise invalid_parameter_value; end if;
    oid := (p_input->>'id')::uuid;
  end if;
  if (op in ('list','create') and oid is not null) or (op not in ('list','create') and oid is null) then
    raise invalid_parameter_value;
  end if;

  if op='list' then
    if p_input ? 'request_key' or d - array['page','page_size','customer_id','status','code','from','to'] <> '{}'::jsonb then
      raise invalid_parameter_value;
    end if;
    if (d ? 'page' and (jsonb_typeof(d->'page')<>'number' or (d->>'page')::numeric<>trunc((d->>'page')::numeric)))
      or (d ? 'page_size' and (jsonb_typeof(d->'page_size')<>'number' or (d->>'page_size')::numeric<>trunc((d->>'page_size')::numeric))) then
      raise invalid_parameter_value;
    end if;
    page_number := coalesce((d->>'page')::integer,1); page_size := coalesce((d->>'page_size')::integer,20);
    if page_number not between 1 and 100000 or page_size not between 1 and 100 then raise invalid_parameter_value; end if;
    foreach field_name in array array['customer_id','status','code','from','to'] loop
      if d ? field_name and jsonb_typeof(d->field_name)<>'string' then raise invalid_parameter_value; end if;
    end loop;
    filter_customer := (d->>'customer_id')::uuid; filter_status := d->>'status';
    if filter_status is not null and filter_status not in ('DRAFT','CONFIRMED','COMPLETED','CANCELLED') then raise invalid_parameter_value; end if;
    if d ? 'code' then filter_code := sales.order_text(d->>'code','code',30); end if;
    from_time := (d->>'from')::timestamptz; to_time := (d->>'to')::timestamptz;
    if from_time > to_time then raise invalid_parameter_value; end if;
    select jsonb_build_object('items',coalesce(jsonb_agg(x.row_data order by x.placed_at desc,x.id),'[]'::jsonb),
      'page',page_number,'page_size',page_size,'total',(select count(*) from sales.orders a
        where (filter_customer is null or a.customer_id=filter_customer) and (filter_status is null or a.status=filter_status)
        and (filter_code is null or a.code=filter_code) and (from_time is null or a.placed_at>=from_time)
        and (to_time is null or a.placed_at<=to_time))) into response
    from (select a.id,a.placed_at,to_jsonb(a) || jsonb_build_object('total',
        coalesce((select sum(i.quantity::numeric*i.unit_price) from sales.order_items i where i.order_id=a.id),0)::text) as row_data
      from sales.orders a where (filter_customer is null or a.customer_id=filter_customer)
        and (filter_status is null or a.status=filter_status) and (filter_code is null or a.code=filter_code)
        and (from_time is null or a.placed_at>=from_time) and (to_time is null or a.placed_at<=to_time)
      order by a.placed_at desc,a.id limit page_size offset ((page_number-1)*page_size)) x;
    return response;
  end if;
  if op='get' then
    if d<>'{}'::jsonb or p_input ? 'request_key' then raise invalid_parameter_value; end if;
    response := sales.order_detail(oid);
    if response is null then raise no_data_found; end if;
    return response;
  end if;

  -- No client-controlled status, price, timestamps, owner or total is accepted.
  if op in ('create','update') then
    if d - array['code','customer_id','warehouse_id','items','recipient','note'] <> '{}'::jsonb
      or (op='update' and d ? 'code') then raise invalid_parameter_value; end if;
    foreach field_name in array array['code','customer_id','warehouse_id','note'] loop
      if d ? field_name and jsonb_typeof(d->field_name)<>'string'
        and not (field_name='note' and d->field_name='null'::jsonb) then raise invalid_parameter_value; end if;
    end loop;
    foreach field_name in array array['customer_id','warehouse_id'] loop
      if d ? field_name then d := jsonb_set(d,array[field_name],to_jsonb((d->>field_name)::uuid)); end if;
    end loop;
    if d ? 'code' then d := jsonb_set(d,'{code}',to_jsonb(sales.order_text(d->>'code','code',30))); end if;
    if d ? 'note' then d := jsonb_set(d,'{note}',coalesce(to_jsonb(sales.order_text(d->>'note','note',500)),'null'::jsonb)); end if;
    if d ? 'recipient' then
      recipient := d->'recipient';
      if jsonb_typeof(recipient) is distinct from 'object' or
        recipient - array['name','phone','address'] <> '{}'::jsonb then raise invalid_parameter_value; end if;
      foreach field_name in array array['name','phone','address'] loop
        if jsonb_typeof(recipient->field_name) is distinct from 'string' then raise invalid_parameter_value; end if;
        field_value := sales.order_text(recipient->>field_name,case when field_name='phone' then 'phone' else 'text' end,
          case field_name when 'name' then 150 when 'phone' then 20 else 300 end);
        recipient := jsonb_set(recipient,array[field_name],to_jsonb(field_value));
      end loop;
      d := jsonb_set(d,'{recipient}',recipient);
    end if;
    if d ? 'items' then
      if jsonb_typeof(d->'items') is distinct from 'array' then raise invalid_parameter_value; end if;
      item_count := jsonb_array_length(d->'items');
      if item_count not between 1 and 1000 then raise check_violation using message='INVALID_ORDER_ITEMS'; end if;
      for line in select value from jsonb_array_elements(d->'items') loop
        if jsonb_typeof(line) is distinct from 'object' or line - array['product_id','quantity'] <> '{}'::jsonb
          or jsonb_typeof(line->'product_id') is distinct from 'string'
          or jsonb_typeof(line->'quantity') is distinct from 'number' then raise invalid_parameter_value; end if;
        pid := (line->>'product_id')::uuid; amount := (line->>'quantity')::numeric;
        if amount<>trunc(amount) or amount not between 1 and 1000000 then raise check_violation using message='INVALID_QUANTITY'; end if;
      end loop;
      if (select count(distinct (value->>'product_id')::uuid) from jsonb_array_elements(d->'items'))<>item_count then
        raise check_violation using message='DUPLICATE_ORDER_PRODUCT'; end if;
      select jsonb_agg(jsonb_build_object('product_id',(value->>'product_id')::uuid,'quantity',(value->>'quantity')::integer)
        order by (value->>'product_id')::uuid) into normalized_items from jsonb_array_elements(d->'items');
      d := jsonb_set(d,'{items}',normalized_items);
    end if;
    if op='create' and not (d ?& array['code','customer_id','warehouse_id','items']) then raise invalid_parameter_value; end if;
  elsif d<>'{}'::jsonb then raise invalid_parameter_value;
  end if;
  if jsonb_typeof(p_input->'request_key') is distinct from 'string' then raise invalid_parameter_value; end if;
  request_id := (p_input->>'request_key')::uuid;
  p_input := jsonb_build_object('op',op,'id',oid,'data',d);
  perform pg_advisory_xact_lock(hashtextextended('sales-order:'||request_id::text,0));
  select * into receipt from sales.order_requests where request_key=request_id;
  if found then
    if receipt.actor_id<>auth.uid() or receipt.input<>p_input then
      raise exception using errcode='P0001',message='IDEMPOTENCY_CONFLICT'; end if;
    return receipt.result;
  end if;

  -- One order per RPC/transaction. Batch callers must pre-lock ALL order IDs
  -- sorted by UUID before invoking mutations; retry SQLSTATE 40P01/40001.
  if op<>'create' then
    select * into o from sales.orders where id=oid for update;
    if not found then raise no_data_found; end if;
  end if;
  if op in ('create','update','refresh_prices') then
    if op<>'create' and o.status<>'DRAFT' then raise exception using errcode='P0001',message='ORDER_LOCKED'; end if;
    wid := coalesce((d->>'warehouse_id')::uuid,o.warehouse_id);
    cid := coalesce((d->>'customer_id')::uuid,o.customer_id);
    select w.is_active into active from sales.warehouses w where w.id=wid for share;
    if not found then raise no_data_found; end if;
    if not active then raise exception using errcode='P0001',message='WAREHOUSE_INACTIVE'; end if;
    select * into c from sales.customers where id=cid for share;
    if not found then raise no_data_found; end if;
    if not c.is_active then raise exception using errcode='P0001',message='CUSTOMER_INACTIVE'; end if;
    if op='create' then
      insert into sales.orders(code,customer_id,warehouse_id,recipient_name,recipient_phone,shipping_address,note)
      values(d->>'code',cid,wid,coalesce(d#>>'{recipient,name}',c.full_name),
        coalesce(d#>>'{recipient,phone}',c.phone),coalesce(d#>>'{recipient,address}',c.address),d->>'note') returning * into o;
      oid := o.id;
    elsif op='update' then
      -- Changing customer explicitly replaces the snapshot; a custom recipient
      -- may then be supplied in the same explicit edit.
      update sales.orders set customer_id=cid,warehouse_id=wid,
        recipient_name=coalesce(d#>>'{recipient,name}',case when cid<>o.customer_id then c.full_name else o.recipient_name end),
        recipient_phone=coalesce(d#>>'{recipient,phone}',case when cid<>o.customer_id then c.phone else o.recipient_phone end),
        shipping_address=coalesce(d#>>'{recipient,address}',case when cid<>o.customer_id then c.address else o.shipping_address end),
        note=case when d ? 'note' then d->>'note' else o.note end where id=oid;
    end if;
    if op='refresh_prices' then
      select jsonb_agg(jsonb_build_object('product_id',i.product_id,'quantity',i.quantity) order by i.product_id)
        into normalized_items from sales.order_items i where i.order_id=oid;
    else normalized_items := d->'items'; end if;
    if normalized_items is not null then
      -- Stable row locks, including products retained by an edit. Retained
      -- lines keep their price/name until explicit refresh_prices.
      for pid in select (value->>'product_id')::uuid from jsonb_array_elements(normalized_items) order by 1 loop
        select * into p from sales.products where id=pid for share;
        if not found then raise no_data_found; end if;
        if not p.is_active then raise exception using errcode='P0001',message='PRODUCT_INACTIVE'; end if;
        perform 1 from sales.categories where id=p.category_id and is_active for share;
        if not found then raise exception using errcode='P0001',message='CATEGORY_INACTIVE'; end if;
      end loop;
      for line in select value from jsonb_array_elements(normalized_items) loop
        select * into p from sales.products where id=(line->>'product_id')::uuid;
        insert into sales.order_items(order_id,product_id,quantity,product_name_at_order,unit_price)
        values(oid,p.id,(line->>'quantity')::integer,p.name,p.current_price)
        on conflict(order_id,product_id) do update set quantity=excluded.quantity,
          unit_price=case when op='refresh_prices' then excluded.unit_price else sales.order_items.unit_price end;
      end loop;
      delete from sales.order_items i where i.order_id=oid and not exists (
        select 1 from jsonb_array_elements(normalized_items) n where (n->>'product_id')::uuid=i.product_id);
    end if;
    select sum(i.quantity::numeric*i.unit_price) into total from sales.order_items i where i.order_id=oid;
    if total is null or total>99999999999999 then raise check_violation using message='ORDER_LIMIT_EXCEEDED'; end if;
    update sales.orders set updated_at=clock_timestamp() where id=oid;
  elsif op='delete' then
    if o.status<>'DRAFT' then raise exception using errcode='P0001',message='ORDER_LOCKED'; end if;
    delete from sales.order_items where order_id=oid;
    delete from sales.orders where id=oid;
  else
    if (op='confirm' and o.status in ('CONFIRMED','COMPLETED')) or (op='complete' and o.status='COMPLETED')
      or (op='cancel' and o.status='CANCELLED') then
      response := sales.order_detail(oid);
    elsif (op='confirm' and o.status<>'DRAFT') or (op='complete' and o.status<>'CONFIRMED')
      or (op='cancel' and o.status not in ('DRAFT','CONFIRMED')) then
      raise exception using errcode='P0001',message='INVALID_ORDER_TRANSITION';
    else
      if op='confirm' or (op='cancel' and o.status='CONFIRMED') then
        select w.is_active into active from sales.warehouses w where w.id=o.warehouse_id for share;
        if op='confirm' then
          if not active then raise exception using errcode='P0001',message='WAREHOUSE_INACTIVE'; end if;
          perform 1 from sales.customers where id=o.customer_id and is_active for share;
          if not found then raise exception using errcode='P0001',message='CUSTOMER_INACTIVE'; end if;
          -- Lock all products before categories and inventory. C1 updates use
          -- product -> category too. This avoids category/product lock inversion.
          perform 1 from sales.products p2 join sales.order_items i on i.product_id=p2.id
            where i.order_id=oid order by p2.id for share of p2;
          if exists(select 1 from sales.order_items i join sales.products p2 on p2.id=i.product_id where i.order_id=oid and not p2.is_active) then
            raise exception using errcode='P0001',message='PRODUCT_INACTIVE'; end if;
          perform 1 from sales.categories cat where cat.id in (select p2.category_id from sales.products p2
            join sales.order_items i on i.product_id=p2.id where i.order_id=oid) order by cat.id for share;
          if exists(select 1 from sales.order_items i join sales.products p2 on p2.id=i.product_id
            join sales.categories cat on cat.id=p2.category_id where i.order_id=oid and not cat.is_active) then
            raise exception using errcode='P0001',message='CATEGORY_INACTIVE'; end if;
        end if;
        if not exists(select 1 from sales.order_items where order_id=oid) then raise check_violation using message='ORDER_REQUIRES_ITEM'; end if;
        for line in select to_jsonb(i) from sales.order_items i where i.order_id=oid order by i.product_id loop
          pid := (line->>'product_id')::uuid;
          select i.quantity into quantity_now from sales.inventory i
            where i.warehouse_id=o.warehouse_id and i.product_id=pid for update;
          if not found then raise exception using errcode='P0001',message='INVENTORY_NOT_ALLOCATED'; end if;
          delta := (line->>'quantity')::integer * case when op='confirm' then -1 else 1 end;
          if quantity_now::bigint+delta<0 then raise exception using errcode='P0001',message='INSUFFICIENT_STOCK'; end if;
          if quantity_now::bigint+delta>2147483647 then raise exception using errcode='P0001',message='INVENTORY_OVERFLOW'; end if;
          if op='cancel' and not exists(select 1 from sales.stock_movements m where m.order_id=oid
            and m.product_id=pid and m.warehouse_id=o.warehouse_id and m.movement_type='SALE' and m.quantity_delta=-delta) then
            raise check_violation using message='ORDER_LEDGER_MISMATCH'; end if;
          update sales.inventory set quantity=quantity+delta,updated_at=clock_timestamp()
            where warehouse_id=o.warehouse_id and product_id=pid;
          insert into sales.stock_movements(warehouse_id,product_id,order_id,movement_type,quantity_delta,reason,request_key)
            values(o.warehouse_id,pid,oid,case when op='confirm' then 'SALE' else 'CANCEL' end,delta,
              case when op='confirm' then 'Xác nhận đơn' else 'Hủy đơn đã xác nhận' end,gen_random_uuid());
        end loop;
      end if;
      update sales.orders set status=case op when 'confirm' then 'CONFIRMED' when 'complete' then 'COMPLETED' else 'CANCELLED' end,
        confirmed_at=case when op='confirm' then clock_timestamp() else confirmed_at end,
        completed_at=case when op='complete' then clock_timestamp() else completed_at end,
        cancelled_at=case when op='cancel' then clock_timestamp() else cancelled_at end where id=oid;
    end if;
  end if;
  response := case when op='delete' then jsonb_build_object('id',oid,'deleted',true) else sales.order_detail(oid) end;
  insert into sales.order_requests(request_key,actor_id,input,result) values(request_id,auth.uid(),p_input,response);
  return response;
end $$;

revoke all on function sales.order_text(text,text,integer), sales.guard_order_content(), sales.check_order_ledger(),
  sales.order_detail(uuid) from public, anon, authenticated, service_role;
revoke all on function public.sales_order_api(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sales_order_api(jsonb) to authenticated;
commit;
