import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

let db: PGlite;
let seed: string;

async function scalar(sql: string) {
  return (await db.query<{ value: number }>(sql)).rows[0]!.value;
}

beforeEach(async () => {
  db = new PGlite();
  await db.exec(await readFile('supabase/tests/bootstrap.sql', 'utf8'));
  for (const migration of [
    '202610020001_academic_catalog_import.sql',
    '202610290001_sales_foundation.sql',
    '202611150001_sales_erd_alignment.sql',
    '202611160001_sales_inventory_api.sql',
    '20261129102949_sales_catalog_provenance.sql',
    '20261129104212_sales_catalog_full_import_policy.sql',
  ]) {
    await db.exec(await readFile(`supabase/migrations/${migration}`, 'utf8'));
  }
  seed = await readFile('supabase/seeds/sales_catalog_course.sql', 'utf8');
  await db.exec(`
    insert into catalog_import.datasets values
      ('amazon-2023-0dac845f97a1',repeat('0',64),'https://amazon-reviews-2023.github.io/',135,now());
    with groups as (
      select c,row_number() over(order by c) k
      from unnest(array['All_Beauty','Electronics','Cell_Phones_and_Accessories',
        'Home_and_Kitchen','Grocery_and_Gourmet_Food']) c
    )
    insert into catalog_import.products(dataset_key,source_id,title,category,category_name_vi,
      description,features,source_categories,image_urls,price_usd,store_name)
    select 'amazon-2023-0dac845f97a1','B'||lpad((k*100+n)::text,9,'0'),
      case when n=27 then repeat('a',250) else '  Sản phẩm   local '||n end,
      c,'Nhóm thử','Mô tả local','[]','[]','["https://example.invalid/product.jpg"]',
      case when n=26 then null else 10+n/100.0 end,'Fixture local'
    from groups cross join generate_series(1,27) n;
  `);
});

afterEach(async () => { await db.close(); });

it('imports declared course products with traceable VND prices and zero stock, preserving the source', async () => {
  await db.exec(seed);
  expect(await scalar('select count(*)::int value from sales.products')).toBe(100);
  expect(await scalar('select count(*)::int value from sales.categories')).toBe(5);
  expect(await scalar('select count(*)::int value from sales.warehouses')).toBe(1);
  expect(await scalar('select count(*)::int value from sales.inventory where quantity=0')).toBe(100);
  expect(await scalar('select count(*)::int value from sales.stock_movements')).toBe(0);
  expect(await scalar('select count(*)::int value from catalog_import.products')).toBe(135);
  expect(await scalar(`select count(*)::int value from sales.product_catalog_sources s
    join sales.products p on p.id=s.product_id join sales.catalog_import_batches b on b.id=s.batch_id
    where b.purpose='COURSE_DEMO' and p.current_price=s.initial_price_vnd
      and s.initial_price_vnd=ceil(s.source_price_usd*b.usd_to_vnd/b.rounding_vnd)*b.rounding_vnd
      and char_length(p.name)<=200 and p.name not like '%  %'`)).toBe(100);
  await expect(db.exec(`set role anon; select * from sales.product_catalog_sources`)).rejects.toThrow();
  await db.exec('reset role');
  await expect(db.exec(`set role authenticated; select * from sales.catalog_import_batches`)).rejects.toThrow();
  await db.exec('reset role');
});

it('replaying the import retains edited sales prices/names and stock received through the inventory RPC', async () => {
  await db.exec(seed);
  const ids = (await db.query<{ product_id: string; warehouse_id: string }>(
    'select product_id,warehouse_id from sales.inventory order by product_id limit 1',
  )).rows[0]!;
  await db.query('update sales.products set name=$1,current_price=$2 where id=$3',
    ['Tên đã duyệt riêng', 123456, ids.product_id]);
  await db.exec(`insert into auth.users(id) values ('aaaaaaaa-1111-4111-8111-111111111111');
    insert into sales.staff values ('aaaaaaaa-1111-4111-8111-111111111111','warehouse',true);
    set role authenticated; set request.jwt.claims='{"sub":"aaaaaaaa-1111-4111-8111-111111111111"}';`);
  await db.query('select public.sales_inventory_api($1::jsonb)', [JSON.stringify({
    table: 'stock_movements', op: 'move', data: {
      ...ids, movement_type: 'IN', quantity_delta: 7,
      reason: 'Nhập thử local', request_key: 'aaaaaaaa-2222-4222-8222-222222222222',
    },
  })]);
  await db.exec('reset role');
  await db.exec(seed);
  const product = (await db.query<{ name: string; current_price: string }>(
    'select name,current_price from sales.products where id=$1', [ids.product_id],
  )).rows[0]!;
  expect(product.name).toBe('Tên đã duyệt riêng');
  expect(String(product.current_price)).toBe('123456');
  expect(await scalar('select sum(quantity)::int value from sales.inventory')).toBe(7);
  expect(await scalar('select count(*)::int value from sales.stock_movements')).toBe(1);
  expect(await scalar('select count(*)::int value from sales.product_catalog_sources')).toBe(100);
});

it('insufficient eligible source rows roll back the entire import', async () => {
  await db.exec(`update catalog_import.products set price_usd=null where category='Electronics'`);
  await expect(db.exec(seed)).rejects.toThrow('IMPORT_REQUIRES_20_ELIGIBLE_PRODUCTS_PER_CATEGORY');
  await db.exec('rollback');
  expect(await scalar('select count(*)::int value from sales.products')).toBe(0);
  expect(await scalar('select count(*)::int value from sales.warehouses')).toBe(0);
  expect(await scalar('select count(*)::int value from sales.catalog_import_batches')).toBe(0);
});

it('conflicting sales codes are reported without overwriting existing business data', async () => {
  await db.exec(`insert into sales.categories(code,name) values('DA-HOME','Danh mục đã có')`);
  await expect(db.exec(seed)).rejects.toThrow('IMPORT_CONFLICT_REVIEW_EXISTING_DATA');
  await db.exec('rollback');
  expect((await db.query('select name from sales.categories')).rows).toEqual([{ name: 'Danh mục đã có' }]);
  expect(await scalar('select count(*)::int value from sales.products')).toBe(0);
  expect(await scalar('select count(*)::int value from sales.catalog_import_batches')).toBe(0);
});

it('extends the original batch to all 7,803 products, retains long source titles and preserves existing business edits', async () => {
  await db.exec(seed);
  const original = (await db.query<{ product_id: string; warehouse_id: string }>(
    'select product_id,warehouse_id from sales.inventory order by product_id limit 1',
  )).rows[0]!;
  await db.query('update sales.products set name=$1,current_price=$2 where id=$3',
    ['Tên đã duyệt riêng', 777777, original.product_id]);
  await db.exec(`insert into auth.users(id) values ('aaaaaaaa-1111-4111-8111-111111111111');
    insert into sales.staff values ('aaaaaaaa-1111-4111-8111-111111111111','warehouse',true);
    set role authenticated; set request.jwt.claims='{"sub":"aaaaaaaa-1111-4111-8111-111111111111"}';`);
  await db.query('select public.sales_inventory_api($1::jsonb)', [JSON.stringify({
    table: 'stock_movements', op: 'move', data: {
      ...original, movement_type: 'IN', quantity_delta: 7,
      reason: 'Nhập thử local', request_key: 'aaaaaaaa-2222-4222-8222-222222222222',
    },
  })]);
  await db.exec('reset role');
  await db.exec(await readFile('supabase/tests/sales_catalog_expand_fixture.sql', 'utf8'));
  const fullSeed = await readFile('supabase/seeds/sales_catalog_all_priced.sql', 'utf8');
  await db.exec(fullSeed);
  expect(await scalar('select count(*)::int value from sales.products')).toBe(7803);
  expect(await scalar('select count(*)::int value from sales.product_catalog_sources')).toBe(7803);
  expect(await scalar('select count(*)::int value from sales.inventory')).toBe(7803);
  expect(await scalar('select sum(quantity)::int value from sales.inventory')).toBe(7);
  expect(await scalar('select count(*)::int value from sales.stock_movements')).toBe(1);
  expect(await scalar(`select count(*)::int value from sales.product_catalog_sources l
    join sales.products p on p.id=l.product_id
    join catalog_import.products s on s.dataset_key=l.dataset_key and s.source_id=l.source_id
    where char_length(s.title)>200 and char_length(p.name)<=200 and right(p.name,1)='…'
      and position(s.title in p.description)>0`)).toBe(5);
  expect((await db.query('select name,current_price::text from sales.products where id=$1',
    [original.product_id])).rows).toEqual([{ name: 'Tên đã duyệt riêng', current_price: '777777' }]);
  await db.exec(fullSeed);
  expect(await scalar('select count(*)::int value from sales.products')).toBe(7803);
  expect(await scalar('select sum(quantity)::int value from sales.inventory')).toBe(7);
  expect(await scalar('select count(*)::int value from catalog_import.products')).toBe(7808);
  expect(await scalar(`select expected_products value from sales.catalog_import_batches
    where selection_mode='ALL_PRICED' and products_per_category is null`)).toBe(7703);
}, 60000);

it('a conflicting SKU in the full import leaves the original batch and existing rows intact', async () => {
  await db.exec(seed);
  await db.exec(await readFile('supabase/tests/sales_catalog_expand_fixture.sql', 'utf8'));
  await db.exec(`insert into sales.products(sku,category_id,name,unit,current_price)
    select 'DA-C000000001',id,'Sản phẩm đã có','cái',123 from sales.categories limit 1`);
  await expect(db.exec(await readFile('supabase/seeds/sales_catalog_all_priced.sql', 'utf8')))
    .rejects.toThrow('IMPORT_CONFLICT_REVIEW_EXISTING_DATA');
  await db.exec('rollback');
  expect(await scalar('select count(*)::int value from sales.products')).toBe(101);
  expect(await scalar('select count(*)::int value from sales.product_catalog_sources')).toBe(100);
  expect(await scalar('select count(*)::int value from sales.catalog_import_batches')).toBe(1);
}, 60000);

it('a changed source snapshot is rejected before the full import writes any products', async () => {
  await db.exec(seed);
  await expect(db.exec(await readFile('supabase/seeds/sales_catalog_all_priced.sql', 'utf8')))
    .rejects.toThrow('PRICED_SOURCE_SNAPSHOT_CHANGED');
  await db.exec('rollback');
  expect(await scalar('select count(*)::int value from sales.products')).toBe(100);
  expect(await scalar('select count(*)::int value from sales.catalog_import_batches')).toBe(1);
});
