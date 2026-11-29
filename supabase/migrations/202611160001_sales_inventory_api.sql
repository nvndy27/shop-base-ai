-- C2 inventory operations: every quantity change and immutable ledger row share
-- one transaction. Recovery is a forward fix; never rewrite or drop history.
begin;

create or replace function sales.allowed(t text, writing boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from sales.staff s
    where s.user_id = auth.uid()
      and s.is_active
      and (
        s.role = 'manager'
        or not writing
        or (s.role = 'sales' and t = 'customers')
        or (s.role = 'warehouse' and t in ('inventory', 'stock_movements'))
      )
  )
$$;

create function sales.guard_warehouse_deactivation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.is_active and not new.is_active and (
    exists (
      select 1 from sales.inventory i
      where i.warehouse_id = old.id and i.quantity > 0
    )
    or exists (
      select 1 from sales.orders o
      where o.warehouse_id = old.id and o.status in ('DRAFT', 'CONFIRMED')
    )
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'WAREHOUSE_IN_USE';
  end if;
  return new;
end
$$;
create trigger warehouses_guard_deactivation
  before update of is_active on sales.warehouses
  for each row execute function sales.guard_warehouse_deactivation();

create function public.sales_inventory_api(p_input jsonb) returns jsonb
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
      else array['page', 'page_size', 'warehouse_id', 'product_id', 'from', 'to']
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
          i.quantity, i.updated_at
        from sales.inventory i
        join sales.warehouses w on w.id = i.warehouse_id
        join sales.products p on p.id = i.product_id
        where (v_warehouse_id is null or i.warehouse_id = v_warehouse_id)
          and (v_product_id is null or i.product_id = v_product_id)
        order by i.warehouse_id, i.product_id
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
    if v_from is not null and v_to is not null and v_from > v_to then
      raise invalid_parameter_value;
    end if;

    select count(*) into v_total
    from sales.stock_movements m
    where (v_warehouse_id is null or m.warehouse_id = v_warehouse_id)
      and (v_product_id is null or m.product_id = v_product_id)
      and (v_from is null or m.occurred_at >= v_from)
      and (v_to is null or m.occurred_at <= v_to);

    select jsonb_build_object(
      'items', coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb),
      'page', v_page,
      'page_size', v_page_size,
      'total', v_total
    ) into v_result
    from (
      select m.id, m.warehouse_id, w.code as warehouse_code,
        m.product_id, p.sku, p.name as product_name,
        m.order_id, m.movement_type, m.quantity_delta, m.reason,
        m.request_key, m.occurred_at
      from sales.stock_movements m
      join sales.warehouses w on w.id = m.warehouse_id
      join sales.products p on p.id = m.product_id
      where (v_warehouse_id is null or m.warehouse_id = v_warehouse_id)
        and (v_product_id is null or m.product_id = v_product_id)
        and (v_from is null or m.occurred_at >= v_from)
        and (v_to is null or m.occurred_at <= v_to)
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

revoke all on function sales.guard_warehouse_deactivation() from public, anon, authenticated, service_role;
revoke all on function public.sales_inventory_api(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sales_inventory_api(jsonb) to authenticated;

commit;
