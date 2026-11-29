-- Explicitly authorized COURSE_DEMO extension from 100 to all 7,803 priced products.
-- No source changes, price refreshes, existing stock resets, staff or fake orders.
-- Fixed example price: 25,000 VND/USD, rounded UP to 1,000 VND.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select pg_advisory_xact_lock(20261129, 820);

do $$
declare
  v_dataset constant text := 'amazon-2023-0dac845f97a1';
  v_batch_key constant text := 'course-catalog-all-priced-20261129-v1';
  v_expected_total constant integer := 7803;
  v_batch sales.catalog_import_batches%rowtype;
  v_batch_id uuid;
  v_warehouse_id uuid;
  v_new_count integer;
begin
  select * into v_batch from sales.catalog_import_batches where batch_key=v_batch_key;
  if found then
    if v_batch.dataset_key <> v_dataset or v_batch.purpose <> 'COURSE_DEMO'
      or v_batch.usd_to_vnd <> 25000 or v_batch.rounding_vnd <> 1000
      or v_batch.selection_mode <> 'ALL_PRICED'
      or v_batch.name_policy <> 'SHORTEN_WITH_SOURCE_RETAINED'
      or v_batch.products_per_category is not null
    then raise exception 'IMPORT_BATCH_POLICY_CONFLICT'; end if;
    if (select count(*) from sales.product_catalog_sources where batch_id=v_batch.id)
      <> v_batch.expected_products then raise exception 'IMPORT_BATCH_INCOMPLETE'; end if;
    raise notice 'ALL_PRICED_IMPORT_ALREADY_APPLIED: no changes';
    return;
  end if;

  if (select count(*) from catalog_import.products where dataset_key=v_dataset and price_usd>0)
    <> v_expected_total then raise exception 'PRICED_SOURCE_SNAPSHOT_CHANGED'; end if;

  select id into v_warehouse_id from sales.warehouses where code='DA-KHO-01' and is_active for share;
  if not found then raise exception 'COURSE_WAREHOUSE_MISSING_OR_INACTIVE'; end if;
  create temporary table all_priced_groups (
    source_category text primary key, category_code text unique
  ) on commit drop;
  insert into all_priced_groups values
    ('All_Beauty','DA-BEAUTY'), ('Cell_Phones_and_Accessories','DA-PHONE'),
    ('Electronics','DA-ELECTRONICS'), ('Grocery_and_Gourmet_Food','DA-GROCERY'),
    ('Home_and_Kitchen','DA-HOME');
  perform 1 from sales.categories c join all_priced_groups g on g.category_code=c.code
    where c.is_active order by c.id for share of c;
  if (select count(*) from sales.categories c join all_priced_groups g on g.category_code=c.code
    where c.is_active) <> 5 then raise exception 'COURSE_CATEGORIES_MISSING_OR_INACTIVE'; end if;

  create temporary table all_priced_selected on commit drop as
  select s.dataset_key,s.source_id,s.title,s.description,s.price_usd,c.id as category_id,
    sales.catalog_display_name(s.title) as sales_name,
    ceil(s.price_usd*25000/1000)*1000 as initial_price_vnd,
    l.product_id as existing_product_id,gen_random_uuid() as new_product_id
  from catalog_import.products s
  join all_priced_groups g on g.source_category=s.category
  join sales.categories c on c.code=g.category_code
  left join sales.product_catalog_sources l on l.dataset_key=s.dataset_key and l.source_id=s.source_id
  where s.dataset_key=v_dataset and s.price_usd>0;

  if (select count(*) from all_priced_selected) <> v_expected_total
    or exists(select 1 from all_priced_selected s where s.price_usd>3999999999
      or char_length(s.sales_name) not between 1 and 200)
    or exists(select 1 from catalog_import.products where dataset_key=v_dataset and price_usd>0
      and source_currency<>'USD')
  then raise exception 'IMPORT_SOURCE_INVALID'; end if;

  if exists(select 1 from all_priced_selected s join sales.products p on p.sku='DA-'||s.source_id
    where s.existing_product_id is null or p.id<>s.existing_product_id)
    or exists(select 1 from all_priced_selected s join sales.products p on p.id=s.existing_product_id
      where p.sku<>'DA-'||s.source_id or p.category_id<>s.category_id)
  then raise exception 'IMPORT_CONFLICT_REVIEW_EXISTING_DATA'; end if;

  select count(*) into v_new_count from all_priced_selected where existing_product_id is null;
  if v_new_count=0 then
    raise notice 'ALL_PRICED_PRODUCTS_ALREADY_LINKED: no changes';
    return;
  end if;
  insert into sales.catalog_import_batches (
    batch_key,dataset_key,warehouse_id,purpose,usd_to_vnd,rounding_vnd,
    products_per_category,expected_products,selection_mode,name_policy
  ) values (v_batch_key,v_dataset,v_warehouse_id,'COURSE_DEMO',25000,1000,
    null,v_new_count,'ALL_PRICED','SHORTEN_WITH_SOURCE_RETAINED') returning id into v_batch_id;

  insert into sales.products(id,sku,category_id,name,description,unit,current_price)
  select new_product_id,'DA-'||source_id,category_id,sales_name,
    '[ĐỒ ÁN CSDL — GIÁ MẪU] Nguồn Amazon. Giá quy ước 25.000 VND/USD, làm tròn lên 1.000 VND; không phải giá bán thực tế.'
      || E'\nTên nguồn đầy đủ: ' || title || E'\n\n' || coalesce(description,''),
    'sản phẩm',initial_price_vnd
  from all_priced_selected where existing_product_id is null order by source_id;

  insert into sales.product_catalog_sources (
    product_id,batch_id,dataset_key,source_id,source_price_usd,initial_price_vnd
  ) select new_product_id,v_batch_id,dataset_key,source_id,price_usd,initial_price_vnd
  from all_priced_selected where existing_product_id is null;

  insert into sales.inventory(warehouse_id,product_id,quantity)
  select v_warehouse_id,coalesce(existing_product_id,new_product_id),0
  from all_priced_selected order by coalesce(existing_product_id,new_product_id)
  on conflict (warehouse_id,product_id) do nothing;

  if (select count(*) from sales.product_catalog_sources where batch_id=v_batch_id)<>v_new_count
    or (select count(*) from all_priced_selected s join sales.product_catalog_sources l
      on l.dataset_key=s.dataset_key and l.source_id=s.source_id)<>v_expected_total
  then raise exception 'IMPORT_COUNT_MISMATCH'; end if;
end $$;
commit;

select b.batch_key,count(l.product_id) as added_products,b.selection_mode,b.name_policy
from sales.catalog_import_batches b join sales.product_catalog_sources l on l.batch_id=b.id
where b.batch_key='course-catalog-all-priced-20261129-v1'
group by b.batch_key,b.selection_mode,b.name_policy;
