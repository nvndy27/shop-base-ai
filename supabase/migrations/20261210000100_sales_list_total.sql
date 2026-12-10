-- Master-data lists returned no total, so paging and "load more" in /internal/sales could not work.
-- Same body as 202610290001 except the list result; CREATE OR REPLACE keeps the existing grants.
-- Rollback: re-run the original function definition with CREATE OR REPLACE.
create or replace function public.sales_api(p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t text=p_input->>'table'; op text=p_input->>'op'; d jsonb=coalesce(p_input->'data','{}');
 rid uuid=(p_input->>'id')::uuid; result jsonb; cols text; sets text; allowed text[]; page integer; size integer; fieldkey text; maxlen integer;
begin
 if t is null or t not in ('categories','products','customers','warehouses') then raise invalid_parameter_value; end if;
 if op is null or op not in ('list','get','create','update','active','delete') then raise invalid_parameter_value; end if;
 if not sales.allowed(t,op not in ('list','get')) then raise insufficient_privilege; end if;
 if op='list' then
  page=coalesce((d->>'page')::integer,1); size=coalesce((d->>'page_size')::integer,20);
  if page not between 1 and 100000 or size not between 1 and 100 then raise invalid_parameter_value; end if;
  execute format('select jsonb_build_object(''items'',coalesce(jsonb_agg(x),''[]''::jsonb),''page'',$1,''page_size'',$2,''total'',(select count(*) from sales.%I)) from (select * from sales.%I order by created_at,id limit $2 offset (($1-1)*$2)) x',t,t) into result using page,size;
  return result;
 end if;
 if op='get' then
  execute format('select to_jsonb(x) from sales.%I x where id=$1',t) into result using rid;
 elsif op='delete' then
  execute format('delete from sales.%I where id=$1 returning jsonb_build_object(''id'',id)',t) into result using rid;
 elsif op='active' then
  if d <> jsonb_build_object('is_active',(d->>'is_active')::boolean) then raise invalid_parameter_value; end if;
  execute format('update sales.%I set is_active=$2 where id=$1 returning to_jsonb(%I.*)',t,t) into result using rid,(d->>'is_active')::boolean;
 else
  allowed=case t when 'categories' then array['code','name','description'] when 'products' then array['sku','category_id','name','description','unit','current_price'] when 'customers' then array['code','full_name','phone','email','address'] else array['code','name','address'] end;
  if jsonb_typeof(d)<>'object' or exists(select 1 from jsonb_object_keys(d) k where not k=any(allowed)) then raise invalid_parameter_value; end if;
  foreach fieldkey in array allowed loop
   if d ? fieldkey and d->fieldkey <> 'null'::jsonb and fieldkey <> 'current_price' and jsonb_typeof(d->fieldkey)<>'string' then raise invalid_parameter_value; end if;
   maxlen=case fieldkey when 'code' then case when t='customers' then 30 else 20 end when 'sku' then 40 when 'name' then case when t='products' then 200 else 100 end when 'full_name' then 150 when 'unit' then 30 when 'address' then 300 when 'email' then 254 when 'phone' then 40 else null end;
   if maxlen is not null and char_length(d->>fieldkey)>maxlen then raise check_violation using message='FIELD_TOO_LONG'; end if;
  end loop;
  if t='products' then
   if jsonb_typeof(d->'current_price') is distinct from 'number' or (d->>'current_price')::numeric<0 or (d->>'current_price')::numeric>99999999999999 or trunc((d->>'current_price')::numeric)<>(d->>'current_price')::numeric then raise check_violation using message='INVALID_PRICE'; end if;
  end if;
  select string_agg(format('%I',k),','),string_agg(format('%I=r.%I',k,k),',') into cols,sets from unnest(allowed) k;
  if op='create' then
   execute format('insert into sales.%I (%s) select %s from jsonb_populate_record(null::sales.%I,$1) returning to_jsonb(%I.*)',t,cols,cols,t,t) into result using d;
  else
   execute format('update sales.%I x set %s from jsonb_populate_record(null::sales.%I,$1) r where x.id=$2 returning to_jsonb(x)',t,sets,t) into result using d,rid;
  end if;
 end if;
 if result is null then raise no_data_found; end if;
 return result;
end $$;
