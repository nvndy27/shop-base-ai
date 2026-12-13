-- Image uploads always failed on local Supabase: asset_ready accepted only https://<ref>.supabase.co URLs,
-- while the BFF contract also allows the loopback Storage URL. Only that pattern changes; grants are kept.
-- Only service_role can call this function, and the URL must still end with the registered asset path.
-- Recovery: replace the function with its definition from 202610030003_marketplace_cod.sql.
begin;
create or replace function public.marketplace_worker(p_op text,p_input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$ declare result jsonb; r record; begin
  if p_op='asset_ready' then
    perform private.commerce_keys(p_input,array['id','url'],array['id','url']);
    if p_input->>'url' !~ '^(https://[a-z0-9]+[.]supabase[.]co|http://(127[.]0[.]0[.]1|localhost):54321)/storage/v1/object/public/course-product-images/[0-9a-f-]+/[0-9a-f-]+[.]webp$' then raise exception using errcode='22023',message='INVALID_INPUT'; end if;
    update commerce.assets set ready=true,public_url=p_input->>'url' where id=(p_input->>'id')::uuid and right(p_input->>'url',length(path))=path;
    if not found then raise exception using errcode='P0002',message='NOT_FOUND'; end if;
  elsif p_op='claim' then
    with candidates as (select product_id from commerce.outbox where available_at<=now() and (leased_until is null or leased_until<now()) order by available_at,product_id limit 20 for update skip locked),
    leased as (update commerce.outbox o set lease=gen_random_uuid(),leased_until=now()+interval '2 minutes',attempts=attempts+1 from candidates c where o.product_id=c.product_id returning o.*)
    select coalesce(jsonb_agg(jsonb_build_object('id',l.product_id,'version',l.version,'lease',l.lease,'product',private.commerce_product(l.product_id))),'[]') into result from leased l;
    return jsonb_build_object('items',result);
  elsif p_op='ack' then
    delete from commerce.outbox where product_id=(p_input->>'id')::uuid and version=(p_input->>'version')::bigint and lease=(p_input->>'lease')::uuid;
  elsif p_op='retry' then
    update commerce.outbox set lease=null,leased_until=null,available_at=now()+interval '30 seconds'*least(attempts,20) where product_id=(p_input->>'id')::uuid and lease=(p_input->>'lease')::uuid;
  elsif p_op='reindex' then
    for r in select id from commerce.products loop perform private.commerce_enqueue(r.id); end loop;
  elsif p_op='expire' then
    -- Same parent -> suborder -> sorted inventory lock order as cancellation.
    for r in select distinct o.id from commerce.orders o join commerce.shop_orders s on s.order_id=o.id join commerce.reservations h on h.shop_order_id=s.id where s.status='pending' and h.status='held' and h.expires_at<now() order by o.id limit 20 loop
      perform id from commerce.orders where id=r.id for update;
      perform id from commerce.shop_orders where order_id=r.id order by id for update;
      perform i.variant_id from commerce.inventory i where i.variant_id in(select variant_id from commerce.reservations where shop_order_id in(select id from commerce.shop_orders where order_id=r.id)) order by i.variant_id for update;
      for result in select to_jsonb(s) from commerce.shop_orders s where s.order_id=r.id and s.status='pending' and exists(select 1 from commerce.reservations h where h.shop_order_id=s.id and h.status='held' and h.expires_at<now()) loop
        perform private.commerce_stock_release((result->>'id')::uuid,false);
        update commerce.shop_orders set status='cancelled',version=version+1 where id=(result->>'id')::uuid;
        insert into commerce.order_events(shop_order_id,from_status,to_status,reason) values((result->>'id')::uuid,'pending','cancelled','Unconfirmed COD reservation expired');
      end loop;
    end loop;
  else raise exception using errcode='22023',message='INVALID_OPERATION'; end if;
  return jsonb_build_object('ok',true);
end $$;
commit;
