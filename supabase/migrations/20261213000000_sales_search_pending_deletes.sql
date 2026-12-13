-- Search totals stay correct between a delete and the next index sync: the BFF excludes these ids in the query.
-- Additive and read-only. Recovery: drop the function after deploying a BFF that no longer calls it.
begin;
create function public.sales_search_deleted(p_group text) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_group is null or p_group not in ('products','customers','orders') then raise invalid_parameter_value; end if;
  if not sales.allowed(p_group, false) then raise insufficient_privilege; end if;
  -- A queued id with no source row is a delete the index has not seen yet.
  return array(select o.entity_id from sales.search_outbox o
    where o.grp = p_group and not exists (
      select 1 from sales.products p where p_group = 'products' and p.id = o.entity_id
      union all select 1 from sales.customers c where p_group = 'customers' and c.id = o.entity_id
      union all select 1 from sales.orders s where p_group = 'orders' and s.id = o.entity_id));
end $$;
revoke all on function public.sales_search_deleted(text) from public, anon, authenticated, service_role;
grant execute on function public.sales_search_deleted(text) to authenticated;
commit;
