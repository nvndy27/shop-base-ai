-- Fields the /internal/sales screens need (REQUIREMENTS 2.2-2.4): customer and warehouse on orders,
-- order code on ledger rows, sellable/history flags on stock rows, product names in refusals, caller role.
-- Both API functions keep the bodies of 202611160001 and 20261129174232 apart from those additions;
-- CREATE OR REPLACE keeps the existing grants. No table or data changes.
-- Rollback: re-run the two original definitions with CREATE OR REPLACE, then drop the new functions.
begin;

create function public.sales_whoami() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', (select s.role from sales.staff s where s.user_id = auth.uid() and s.is_active))
$$;
revoke all on function public.sales_whoami() from public, anon, authenticated, service_role;
grant execute on function public.sales_whoami() to authenticated;

create function sales.order_names(o sales.orders) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('customer_code', c.code, 'customer_name', c.full_name,
    'warehouse_code', w.code, 'warehouse_name', w.name)
  from sales.customers c, sales.warehouses w where c.id = o.customer_id and w.id = o.warehouse_id
$$;

-- Names the lines that block a confirm, so staff know which product to fix.
create function sales.order_problem_lines(oid uuid, problem text) returns text
language sql stable set search_path = '' as $$
  select coalesce(left(string_agg(p.sku || ' · ' || p.name || case when problem = 'short'
      then ' (cần ' || i.quantity || ', còn ' || v.quantity || ')' else '' end, '; ' order by p.sku), 500), '')
  from sales.orders o
  join sales.order_items i on i.order_id = o.id
  join sales.products p on p.id = i.product_id
  join sales.categories c on c.id = p.category_id
  left join sales.inventory v on v.warehouse_id = o.warehouse_id and v.product_id = i.product_id
  where o.id = oid and case problem
    when 'short' then v.quantity < i.quantity
    when 'unallocated' then v.product_id is null
    else not (p.is_active and c.is_active) end
$$;
revoke all on function sales.order_names(sales.orders), sales.order_problem_lines(uuid, text)
  from public, anon, authenticated, service_role;

create or replace function sales.order_detail(oid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(o) || sales.order_names(o) || jsonb_build_object(
    'total',coalesce((select sum(i.quantity::numeric*i.unit_price) from sales.order_items i where i.order_id=o.id),0)::text,
    'items',coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('line_total',(i.quantity::numeric*i.unit_price)::text)
      order by i.product_id) from sales.order_items i where i.order_id=o.id),'[]'::jsonb))
  from sales.orders o where o.id=oid
$$;

create or replace function public.sales_inventory_api(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_table text := p_input->>'table';
  v_op text := p_input->>'op';
  v_data jsonb := p_input->'data';
  v_allowed_keys text[];
  v_key_count integer;
  v_page integer;
  v_page_size integer;
  v_total bigint;
  v_warehouse_id uuid;
  v_product_id uuid;
  v_request_key uuid;
  v_type text;
  v_delta integer;
  v_delta_numeric numeric;
  v_reason text;
  v_is_active boolean;
  v_quantity integer;
  v_new_quantity bigint;
  v_existing sales.stock_movements%rowtype;
  v_movement sales.stock_movements%rowtype;
  v_result jsonb;
  v_from timestamptz;
  v_to timestamptz;
  v_order_code text;
begin
  if jsonb_typeof(p_input) is distinct from 'object'
    or p_input - array['table', 'op', 'data'] <> '{}'::jsonb
    or v_table is null
    or v_op is null
    or v_table not in ('inventory', 'stock_movements')
    or v_op not in ('list', 'allocate', 'delete', 'move')
    or jsonb_typeof(v_data) is distinct from 'object'
  then
    raise invalid_parameter_value;
  end if;

  if (v_op in ('allocate', 'delete') and v_table <> 'inventory')
    or (v_op = 'move' and v_table <> 'stock_movements')
  then
    raise invalid_parameter_value;
  end if;

  if not sales.allowed(v_table, v_op <> 'list') then
    raise insufficient_privilege;
  end if;

  if v_op = 'list' then
    if v_data ? 'page' and jsonb_typeof(v_data->'page') <> 'number' then
      raise invalid_parameter_value;
    end if;
    if v_data ? 'page_size' and jsonb_typeof(v_data->'page_size') <> 'number' then
      raise invalid_parameter_value;
    end if;

    v_page := coalesce((v_data->>'page')::integer, 1);
    v_page_size := coalesce((v_data->>'page_size')::integer, 20);
    if v_page not between 1 and 100000 or v_page_size not between 1 and 100 then
      raise invalid_parameter_value;
    end if;

    v_allowed_keys := case when v_table = 'inventory'
      then array['page', 'page_size', 'warehouse_id', 'product_id']
      else array['page', 'page_size', 'warehouse_id', 'product_id', 'from', 'to', 'order_code']
    end;
    if exists (select 1 from jsonb_object_keys(v_data) k where not k = any(v_allowed_keys)) then
      raise invalid_parameter_value;
    end if;

    if v_data ? 'warehouse_id' then
      if jsonb_typeof(v_data->'warehouse_id') <> 'string' then raise invalid_parameter_value; end if;
      v_warehouse_id := (v_data->>'warehouse_id')::uuid;
    end if;
    if v_data ? 'product_id' then
      if jsonb_typeof(v_data->'product_id') <> 'string' then raise invalid_parameter_value; end if;
      v_product_id := (v_data->>'product_id')::uuid;
    end if;

    if v_table = 'inventory' then
      select count(*) into v_total
      from sales.inventory i
      where (v_warehouse_id is null or i.warehouse_id = v_warehouse_id)
        and (v_product_id is null or i.product_id = v_product_id);

      select jsonb_build_object(
        'items', coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb),
        'page', v_page,
        'page_size', v_page_size,
        'total', v_total
      ) into v_result
      from (
        select i.warehouse_id, w.code as warehouse_code, w.name as warehouse_name,
          i.product_id, p.sku, p.name as product_name, p.unit,
          i.quantity, i.updated_at,
          w.is_active as warehouse_is_active,
          p.is_active and c.is_active as is_sellable,
          exists (select 1 from sales.stock_movements m
            where m.warehouse_id = i.warehouse_id and m.product_id = i.product_id) as has_history
        from sales.inventory i
        join sales.warehouses w on w.id = i.warehouse_id
        join sales.products p on p.id = i.product_id
        join sales.categories c on c.id = p.category_id
        where (v_warehouse_id is null or i.warehouse_id = v_warehouse_id)
          and (v_product_id is null or i.product_id = v_product_id)
        order by w.code, p.sku
        limit v_page_size offset ((v_page - 1) * v_page_size)
      ) x;
      return v_result;
    end if;

    if v_data ? 'from' then
      if jsonb_typeof(v_data->'from') <> 'string' then raise invalid_parameter_value; end if;
      v_from := (v_data->>'from')::timestamptz;
    end if;
    if v_data ? 'to' then
      if jsonb_typeof(v_data->'to') <> 'string' then raise invalid_parameter_value; end if;
      v_to := (v_data->>'to')::timestamptz;
    end if;
    if v_data ? 'order_code' then
      if jsonb_typeof(v_data->'order_code') <> 'string' then raise invalid_parameter_value; end if;
      v_order_code := sales.order_text(v_data->>'order_code', 'code', 30);
    end if;
    if v_from is not null and v_to is not null and v_from > v_to then
      raise invalid_parameter_value;
    end if;

    select count(*) into v_total
    from sales.stock_movements m
    left join sales.orders o on o.id = m.order_id
    where (v_warehouse_id is null or m.warehouse_id = v_warehouse_id)
      and (v_product_id is null or m.product_id = v_product_id)
      and (v_from is null or m.occurred_at >= v_from)
      and (v_to is null or m.occurred_at <= v_to)
      and (v_order_code is null or o.code = v_order_code);

    select jsonb_build_object(
      'items', coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb),
      'page', v_page,
      'page_size', v_page_size,
      'total', v_total
    ) into v_result
    from (
      select m.id, m.warehouse_id, w.code as warehouse_code,
        m.product_id, p.sku, p.name as product_name,
        m.order_id, o.code as order_code, m.movement_type, m.quantity_delta, m.reason,
        m.request_key, m.occurred_at
      from sales.stock_movements m
      join sales.warehouses w on w.id = m.warehouse_id
      join sales.products p on p.id = m.product_id
      left join sales.orders o on o.id = m.order_id
      where (v_warehouse_id is null or m.warehouse_id = v_warehouse_id)
        and (v_product_id is null or m.product_id = v_product_id)
        and (v_from is null or m.occurred_at >= v_from)
        and (v_to is null or m.occurred_at <= v_to)
        and (v_order_code is null or o.code = v_order_code)
      order by m.occurred_at desc, m.id desc
      limit v_page_size offset ((v_page - 1) * v_page_size)
    ) x;
    return v_result;
  end if;

  if v_op in ('allocate', 'delete') then
    v_allowed_keys := array['warehouse_id', 'product_id'];
    select count(*)::integer into v_key_count from jsonb_object_keys(v_data);
    if v_key_count <> 2
      or exists (select 1 from jsonb_object_keys(v_data) k where not k = any(v_allowed_keys))
      or jsonb_typeof(v_data->'warehouse_id') <> 'string'
      or jsonb_typeof(v_data->'product_id') <> 'string'
    then
      raise invalid_parameter_value;
    end if;
    v_warehouse_id := (v_data->>'warehouse_id')::uuid;
    v_product_id := (v_data->>'product_id')::uuid;

    select w.is_active into v_is_active
    from sales.warehouses w where w.id = v_warehouse_id for share;
    if not found then raise no_data_found; end if;
    if not v_is_active then raise exception using errcode = 'P0001', message = 'WAREHOUSE_INACTIVE'; end if;

    if v_op = 'allocate' then
      select p.is_active into v_is_active
      from sales.products p where p.id = v_product_id for share;
      if not found then raise no_data_found; end if;
      if not v_is_active then raise exception using errcode = 'P0001', message = 'PRODUCT_INACTIVE'; end if;

      insert into sales.inventory as i (warehouse_id, product_id, quantity)
      values (v_warehouse_id, v_product_id, 0)
      on conflict (warehouse_id, product_id) do nothing
      returning to_jsonb(i.*) into v_result;
      if v_result is not null then
        return jsonb_build_object('inventory', v_result, 'created', true);
      end if;
      select to_jsonb(i) into v_result from sales.inventory i
      where i.warehouse_id = v_warehouse_id and i.product_id = v_product_id;
      return jsonb_build_object('inventory', v_result, 'created', false);
    end if;

    select i.quantity into v_quantity
    from sales.inventory i
    where i.warehouse_id = v_warehouse_id and i.product_id = v_product_id
    for update;
    if not found then raise no_data_found; end if;
    if v_quantity <> 0 then
      raise exception using errcode = 'P0001', message = 'INVENTORY_NOT_EMPTY';
    end if;
    if exists (
      select 1 from sales.stock_movements m
      where m.warehouse_id = v_warehouse_id and m.product_id = v_product_id
    ) then
      raise exception using errcode = 'P0001', message = 'INVENTORY_HAS_HISTORY';
    end if;
    delete from sales.inventory i
    where i.warehouse_id = v_warehouse_id and i.product_id = v_product_id;
    return jsonb_build_object('deleted', true);
  end if;

  v_allowed_keys := array[
    'warehouse_id', 'product_id', 'movement_type',
    'quantity_delta', 'reason', 'request_key'
  ];
  select count(*)::integer into v_key_count from jsonb_object_keys(v_data);
  if v_key_count <> 6
    or exists (select 1 from jsonb_object_keys(v_data) k where not k = any(v_allowed_keys))
    or jsonb_typeof(v_data->'warehouse_id') <> 'string'
    or jsonb_typeof(v_data->'product_id') <> 'string'
    or jsonb_typeof(v_data->'movement_type') <> 'string'
    or jsonb_typeof(v_data->'quantity_delta') <> 'number'
    or jsonb_typeof(v_data->'reason') <> 'string'
    or jsonb_typeof(v_data->'request_key') <> 'string'
  then
    raise invalid_parameter_value;
  end if;

  v_warehouse_id := (v_data->>'warehouse_id')::uuid;
  v_product_id := (v_data->>'product_id')::uuid;
  v_request_key := (v_data->>'request_key')::uuid;
  v_type := v_data->>'movement_type';
  if v_type not in ('IN', 'OUT', 'ADJUSTMENT') then raise invalid_parameter_value; end if;

  v_delta_numeric := (v_data->>'quantity_delta')::numeric;
  if v_delta_numeric <> trunc(v_delta_numeric)
    or v_delta_numeric = 0
    or v_delta_numeric < -2147483647
    or v_delta_numeric > 2147483647
  then
    raise check_violation using message = 'INVALID_QUANTITY_DELTA';
  end if;
  v_delta := v_delta_numeric::integer;
  if (v_type = 'IN' and v_delta < 1) or (v_type = 'OUT' and v_delta > -1) then
    raise check_violation using message = 'INVALID_QUANTITY_DELTA';
  end if;

  v_reason := btrim(regexp_replace(normalize(v_data->>'reason', NFC), '[[:space:]]+', ' ', 'g'));
  if v_reason = '' or char_length(v_reason) > 300 then
    raise check_violation using message = 'INVALID_REASON';
  end if;

  -- Serialize the same idempotency key even when requests target different rows.
  perform pg_advisory_xact_lock(hashtextextended(v_request_key::text, 0));
  select m.* into v_existing from sales.stock_movements m where m.request_key = v_request_key;
  if found then
    if v_existing.warehouse_id is distinct from v_warehouse_id
      or v_existing.product_id is distinct from v_product_id
      or v_existing.movement_type is distinct from v_type
      or v_existing.quantity_delta is distinct from v_delta
      or v_existing.reason is distinct from v_reason
    then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    return jsonb_build_object('movement', to_jsonb(v_existing), 'replayed', true);
  end if;

  select w.is_active into v_is_active
  from sales.warehouses w where w.id = v_warehouse_id for share;
  if not found then raise no_data_found; end if;
  if not v_is_active then raise exception using errcode = 'P0001', message = 'WAREHOUSE_INACTIVE'; end if;

  select i.quantity into v_quantity
  from sales.inventory i
  where i.warehouse_id = v_warehouse_id and i.product_id = v_product_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'INVENTORY_NOT_ALLOCATED';
  end if;

  v_new_quantity := v_quantity::bigint + v_delta::bigint;
  if v_new_quantity < 0 then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_STOCK';
  end if;
  if v_new_quantity > 2147483647 then
    raise exception using errcode = 'P0001', message = 'INVENTORY_OVERFLOW';
  end if;

  update sales.inventory i
  set quantity = v_new_quantity::integer, updated_at = clock_timestamp()
  where i.warehouse_id = v_warehouse_id and i.product_id = v_product_id;

  insert into sales.stock_movements as m (
    warehouse_id, product_id, movement_type, quantity_delta, reason, request_key
  ) values (
    v_warehouse_id, v_product_id, v_type, v_delta, v_reason, v_request_key
  ) returning m.* into v_movement;

  return jsonb_build_object('movement', to_jsonb(v_movement), 'replayed', false);
end
$$;

create or replace function public.sales_order_api(p_input jsonb) returns jsonb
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
        coalesce((select sum(i.quantity::numeric*i.unit_price) from sales.order_items i where i.order_id=a.id),0)::text) || sales.order_names(a) as row_data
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
        if not p.is_active then raise exception using errcode='P0001',message='PRODUCT_INACTIVE',detail=p.sku||' · '||p.name; end if;
        perform 1 from sales.categories where id=p.category_id and is_active for share;
        if not found then raise exception using errcode='P0001',message='CATEGORY_INACTIVE',detail=p.sku||' · '||p.name; end if;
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
            raise exception using errcode='P0001',message='PRODUCT_INACTIVE',detail=sales.order_problem_lines(oid,'inactive'); end if;
          perform 1 from sales.categories cat where cat.id in (select p2.category_id from sales.products p2
            join sales.order_items i on i.product_id=p2.id where i.order_id=oid) order by cat.id for share;
          if exists(select 1 from sales.order_items i join sales.products p2 on p2.id=i.product_id
            join sales.categories cat on cat.id=p2.category_id where i.order_id=oid and not cat.is_active) then
            raise exception using errcode='P0001',message='CATEGORY_INACTIVE',detail=sales.order_problem_lines(oid,'inactive'); end if;
        end if;
        if not exists(select 1 from sales.order_items where order_id=oid) then raise check_violation using message='ORDER_REQUIRES_ITEM'; end if;
        for line in select to_jsonb(i) from sales.order_items i where i.order_id=oid order by i.product_id loop
          pid := (line->>'product_id')::uuid;
          select i.quantity into quantity_now from sales.inventory i
            where i.warehouse_id=o.warehouse_id and i.product_id=pid for update;
          if not found then raise exception using errcode='P0001',message='INVENTORY_NOT_ALLOCATED',detail=sales.order_problem_lines(oid,'unallocated'); end if;
          delta := (line->>'quantity')::integer * case when op='confirm' then -1 else 1 end;
          if quantity_now::bigint+delta<0 then raise exception using errcode='P0001',message='INSUFFICIENT_STOCK',detail=sales.order_problem_lines(oid,'short'); end if;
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

commit;
