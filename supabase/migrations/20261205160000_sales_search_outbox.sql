-- C5 search sync. Additive: a transactional outbox for the private sales indices.
-- Recovery: remove the *_search_outbox triggers with a new migration (business writes keep
-- working), forward-fix, then rebuild the indices with `pnpm sales:search reload`.
begin;

create sequence sales.search_version start 1000;
create table sales.search_outbox (
  grp text not null check (grp in ('products','customers','orders')),
  entity_id uuid not null,
  version bigint not null default nextval('sales.search_version'),
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text check (last_error ~ '^[A-Z0-9_]{1,60}$'),
  primary key (grp, entity_id)
);
create index search_outbox_available on sales.search_outbox(available_at, version);
create table sales.search_state (
  id boolean primary key default true check (id),
  paused_until timestamptz not null default now()
);
insert into sales.search_state default values;
alter table sales.search_outbox enable row level security;
alter table sales.search_state enable row level security;
revoke all on sales.search_outbox, sales.search_state from public, anon, authenticated, service_role;
revoke all on sequence sales.search_version from public, anon, authenticated, service_role;

create function sales.search_enqueue(g text, i uuid) returns void
language sql security definer set search_path = '' as $$
  insert into sales.search_outbox(grp, entity_id) values (g, i)
  on conflict (grp, entity_id) do update
    set version = nextval('sales.search_version'), available_at = now(), attempts = 0, last_error = null
$$;

create function sales.search_capture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_table_name = 'products' then
    perform sales.search_enqueue('products', r.id);
  elsif tg_table_name = 'customers' then
    perform sales.search_enqueue('customers', r.id);
    if tg_op = 'UPDATE' then
      if new.full_name is distinct from old.full_name then
        perform sales.search_enqueue('orders', o.id) from sales.orders o where o.customer_id = new.id order by o.id;
      end if;
    end if;
  elsif tg_table_name = 'categories' then
    if new.name is distinct from old.name then
      perform sales.search_enqueue('products', p.id) from sales.products p where p.category_id = new.id order by p.id;
    end if;
  elsif tg_table_name = 'orders' then
    perform sales.search_enqueue('orders', r.id);
  else
    perform sales.search_enqueue('orders', r.order_id);
  end if;
  return null;
end $$;
create trigger products_search_outbox after insert or update or delete on sales.products for each row execute function sales.search_capture();
create trigger customers_search_outbox after insert or update or delete on sales.customers for each row execute function sales.search_capture();
create trigger categories_search_outbox after update on sales.categories for each row execute function sales.search_capture();
create trigger orders_search_outbox after insert or update or delete on sales.orders for each row execute function sales.search_capture();
create trigger order_items_search_outbox after insert or update or delete on sales.order_items for each row execute function sales.search_capture();

-- Allowlisted documents (REQUIREMENTS §6). Order names and totals come from saved lines.
-- Volatile on purpose: it must read rows committed before the claim, not an older snapshot.
create function sales.search_doc(g text, i uuid) returns jsonb
language sql volatile set search_path = '' as $$
  select case g
  when 'products' then (select jsonb_build_object('id',p.id,'sku',p.sku,'name',p.name,'description',p.description,
      'category_id',p.category_id,'category_name',c.name,'current_price',p.current_price,'is_active',p.is_active,'updated_at',p.updated_at)
    from sales.products p join sales.categories c on c.id=p.category_id where p.id=i)
  when 'customers' then (select jsonb_build_object('id',c.id,'code',c.code,'full_name',c.full_name,'phone',c.phone,
      'email',c.email,'address',c.address,'is_active',c.is_active,'updated_at',c.updated_at)
    from sales.customers c where c.id=i)
  when 'orders' then (select jsonb_build_object('id',o.id,'code',o.code,'customer_id',o.customer_id,'customer_name',c.full_name,
      'recipient_name',o.recipient_name,'recipient_phone',o.recipient_phone,'status',o.status,'ordered_at',o.placed_at,
      'total',coalesce((select sum(x.quantity::numeric*x.unit_price) from sales.order_items x where x.order_id=o.id),0),
      'product_names',coalesce((select string_agg(x.product_name_at_order,' ' order by x.product_id) from sales.order_items x where x.order_id=o.id),''),
      'updated_at',o.updated_at)
    from sales.orders o join sales.customers c on c.id=o.customer_id where o.id=i)
  end
$$;

-- Trusted worker only (service_role). Staff and browsers have no EXECUTE.
create function public.sales_search_worker(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := p_input->>'op';
  g text := p_input->>'group';
  n integer := coalesce((p_input->>'limit')::integer, 100);
  paused boolean;
  claimed jsonb;
  result jsonb;
begin
  if n not between 1 and 500 then raise invalid_parameter_value; end if;
  select s.paused_until > now() into paused from sales.search_state s;
  if op = 'claim' then
    if paused then return jsonb_build_object('items','[]'::jsonb,'paused',true); end if;
    with c as (select o.grp, o.entity_id from sales.search_outbox o where o.available_at <= now()
        order by o.version limit n for update skip locked),
      u as (update sales.search_outbox o set available_at = now() + interval '2 minutes' from c
        where o.grp = c.grp and o.entity_id = c.entity_id returning o.grp, o.entity_id, o.version)
    select coalesce(jsonb_agg(jsonb_build_object('group',u.grp,'id',u.entity_id,'version',u.version) order by u.version),'[]'::jsonb)
      into claimed from u;
    select coalesce(jsonb_agg(x.e || jsonb_build_object('doc', sales.search_doc(x.e->>'group', (x.e->>'id')::uuid)) order by x.n),'[]'::jsonb)
      into result from jsonb_array_elements(claimed) with ordinality x(e, n);
    return jsonb_build_object('items', result, 'paused', false);
  elsif op = 'ack' then
    -- While a rebuild runs, events stay queued so they are replayed into the new index.
    if not paused then
      delete from sales.search_outbox o using jsonb_array_elements(p_input->'items') e
        where o.grp = e->>'group' and o.entity_id = (e->>'id')::uuid and o.version = (e->>'version')::bigint;
    end if;
    return '{}'::jsonb;
  elsif op = 'fail' then
    update sales.search_outbox o set attempts = o.attempts + 1, last_error = p_input->>'error',
        available_at = now() + least(o.attempts + 1, 30) * interval '10 seconds'
      from jsonb_array_elements(p_input->'items') e
      where o.grp = e->>'group' and o.entity_id = (e->>'id')::uuid and o.version = (e->>'version')::bigint;
    return '{}'::jsonb;
  elsif op = 'export' then
    if g is null or g not in ('products','customers','orders') then raise invalid_parameter_value; end if;
    select coalesce(jsonb_agg(sales.search_doc(g, x.id) order by x.id),'[]'::jsonb) into result from (
      select s.id from (
        select p.id from sales.products p where g='products'
        union all select c.id from sales.customers c where g='customers'
        union all select o.id from sales.orders o where g='orders') s
      where s.id > coalesce((p_input->>'after')::uuid, '00000000-0000-0000-0000-000000000000')
      order by s.id limit n) x;
    return jsonb_build_object('items', result);
  elsif op = 'pause' then
    update sales.search_state set paused_until = now() + (p_input->>'seconds')::integer * interval '1 second'
      where (p_input->>'seconds')::integer between 0 and 3600;
    if not found then raise invalid_parameter_value; end if;
    return '{}'::jsonb;
  elsif op = 'status' then
    return jsonb_build_object('paused', paused,
      'pending', (select count(*) from sales.search_outbox),
      'failed', (select count(*) from sales.search_outbox where attempts > 0),
      'errors', coalesce((select jsonb_object_agg(x.last_error, x.n) from (
        select last_error, count(*) n from sales.search_outbox where last_error is not null group by last_error) x), '{}'::jsonb));
  end if;
  raise invalid_parameter_value;
end $$;

revoke all on function sales.search_enqueue(text,uuid), sales.search_capture(), sales.search_doc(text,uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.sales_search_worker(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sales_search_worker(jsonb) to service_role;
commit;
