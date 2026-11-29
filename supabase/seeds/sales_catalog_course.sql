-- Explicit course-data import, run manually only on an authorized database.
-- This is not a stock receipt, live FX conversion or automatic source synchronization.
-- Select 20 eligible products in each of five categories; retain names without truncation.
-- Fixed example rate: 25,000 VND/USD; round UP to the next 1,000 VND.
-- All new warehouse-product allocations start at zero. No customers/orders/staff.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';
select pg_advisory_xact_lock(20261129, 820);

do $$
declare
  v_dataset constant text := 'amazon-2023-0dac845f97a1';
  v_batch_key constant text := 'course-catalog-20261129-v1';
  v_batch sales.catalog_import_batches%rowtype;
  v_batch_id uuid;
  v_warehouse_id uuid;
  v_category_id uuid;
  v_product_id uuid;
  v_group record;
  v_source record;
  v_count integer;
begin
  select * into v_batch from sales.catalog_import_batches where batch_key = v_batch_key;
  if found then
    if v_batch.dataset_key <> v_dataset or v_batch.purpose <> 'COURSE_DEMO'
      or v_batch.usd_to_vnd <> 25000 or v_batch.rounding_vnd <> 1000
      or v_batch.products_per_category <> 20 or v_batch.expected_products <> 100
    then
      raise exception 'IMPORT_BATCH_POLICY_CONFLICT';
    end if;
    select count(*) into v_count from sales.product_catalog_sources where batch_id = v_batch.id;
    if v_count <> 100 then raise exception 'IMPORT_BATCH_INCOMPLETE'; end if;
    -- Do not reset stock or overwrite product fields after the initial import.
    raise notice 'COURSE_IMPORT_ALREADY_APPLIED: 100 linked products; no changes';
    return;
  end if;

  create temporary table course_catalog_groups (
    source_category text primary key, code text unique, name_vi text
  ) on commit drop;
  insert into course_catalog_groups values
    ('All_Beauty', 'DA-BEAUTY', 'Mỹ phẩm và chăm sóc'),
    ('Cell_Phones_and_Accessories', 'DA-PHONE', 'Điện thoại và phụ kiện'),
    ('Electronics', 'DA-ELECTRONICS', 'Điện tử'),
    ('Grocery_and_Gourmet_Food', 'DA-GROCERY', 'Thực phẩm và đồ uống'),
    ('Home_and_Kitchen', 'DA-HOME', 'Nhà cửa và nhà bếp');

  create temporary table course_catalog_selected on commit drop as
  select ranked.* from (
    select p.dataset_key, p.source_id, p.category, p.description, p.price_usd,
      btrim(regexp_replace(normalize(p.title, NFC), '[[:space:]]+', ' ', 'g')) as sales_name,
      row_number() over (
        partition by p.category order by md5(p.dataset_key || ':' || p.source_id), p.source_id
      ) as position
    from catalog_import.products p
    join course_catalog_groups g on g.source_category = p.category
    where p.dataset_key = v_dataset and p.source_currency = 'USD'
      and p.price_usd > 0 and p.price_usd <= 3999999999
      and char_length(btrim(regexp_replace(normalize(p.title, NFC), '[[:space:]]+', ' ', 'g')))
        between 1 and 200
  ) ranked where ranked.position <= 20;

  if (select count(*) from course_catalog_selected) <> 100
    or (select count(distinct category) from course_catalog_selected) <> 5
  then raise exception 'IMPORT_REQUIRES_20_ELIGIBLE_PRODUCTS_PER_CATEGORY'; end if;

  if exists(select 1 from sales.categories c join course_catalog_groups g on c.code = g.code)
    or exists(select 1 from sales.warehouses where code = 'DA-KHO-01')
    or exists(select 1 from sales.products p join course_catalog_selected s on p.sku = 'DA-' || s.source_id)
    or exists(select 1 from sales.product_catalog_sources l join course_catalog_selected s
      on l.dataset_key = s.dataset_key and l.source_id = s.source_id)
  then raise exception 'IMPORT_CONFLICT_REVIEW_EXISTING_DATA'; end if;

  insert into sales.warehouses(code, name, address)
  values ('DA-KHO-01', 'Kho đồ án CSDL', 'Kho mô phỏng phục vụ đồ án CSDL; chưa nhập hàng')
  returning id into v_warehouse_id;

  insert into sales.catalog_import_batches (
    batch_key, dataset_key, warehouse_id, purpose, usd_to_vnd,
    rounding_vnd, products_per_category, expected_products
  ) values (v_batch_key, v_dataset, v_warehouse_id, 'COURSE_DEMO', 25000, 1000, 20, 100)
  returning id into v_batch_id;

  for v_group in select * from course_catalog_groups order by code loop
    insert into sales.categories(code, name, description)
    values (v_group.code, v_group.name_vi, 'Dữ liệu đồ án CSDL lấy từ catalog Amazon; giá mẫu VND, không phải giá bán đã duyệt.')
    returning id into v_category_id;

    for v_source in select * from course_catalog_selected
      where category = v_group.source_category order by position loop
      insert into sales.products(sku, category_id, name, description, unit, current_price)
      values (
        'DA-' || v_source.source_id, v_category_id, v_source.sales_name,
        '[ĐỒ ÁN CSDL — GIÁ MẪU] Nguồn Amazon. Giá quy ước 25.000 VND/USD, làm tròn lên 1.000 VND; không phải giá bán thực tế.'
          || E'\n\n' || coalesce(v_source.description, ''),
        'sản phẩm', ceil(v_source.price_usd * 25000 / 1000) * 1000
      ) returning id into v_product_id;

      insert into sales.product_catalog_sources (
        product_id, batch_id, dataset_key, source_id, source_price_usd, initial_price_vnd
      ) values (
        v_product_id, v_batch_id, v_source.dataset_key, v_source.source_id,
        v_source.price_usd, ceil(v_source.price_usd * 25000 / 1000) * 1000
      );
      insert into sales.inventory(warehouse_id, product_id, quantity)
      values (v_warehouse_id, v_product_id, 0);
    end loop;
  end loop;

  if (select count(*) from sales.product_catalog_sources where batch_id = v_batch_id) <> 100
  then raise exception 'IMPORT_COUNT_MISMATCH'; end if;
end $$;
commit;

select b.batch_key, count(l.product_id) as linked_products,
  b.usd_to_vnd, b.rounding_vnd, w.code as warehouse_code
from sales.catalog_import_batches b
join sales.product_catalog_sources l on l.batch_id = b.id
join sales.warehouses w on w.id = b.warehouse_id
where b.batch_key = 'course-catalog-20261129-v1'
group by b.batch_key, b.usd_to_vnd, b.rounding_vnd, w.code;
