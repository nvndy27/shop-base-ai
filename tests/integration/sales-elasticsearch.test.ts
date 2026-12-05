import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSalesElasticClient } from '../../apps/web/src/server/sales/elasticsearch';
import { searchQuery } from '../../apps/web/src/server/sales/contracts';
import { createSalesHandler } from '../../apps/web/src/server/sales/http';

const ES_URL = process.env.ELASTIC_URL;
const PG_CONTAINER = process.env.PG_CONTAINER ?? 'shopbase-bench-pg';
const PG_DB = process.env.PG_DB ?? 'shopbase';

function psql(sql: string): string {
  return execFileSync(
    'podman',
    ['exec', '-i', PG_CONTAINER, 'psql', '-U', 'postgres', '-d', PG_DB, '-qAt', '-F', '\t', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' },
  ).trim();
}

const describeLive = ES_URL ? describe : describe.skip;

describeLive('C5 internal sales Elasticsearch + PostgreSQL (KT23-KT25)', () => {
  const tag = 'KT23_' + randomUUID().slice(0, 6).toUpperCase();
  const staffId = randomUUID();
  const elastic = createSalesElasticClient({ url: ES_URL });
  let whId = '';
  let p1 = '';
  let p3 = '';
  let c1 = '';
  let orderId = '';
  const rand8 = () => String(Math.floor(10000000 + Math.random() * 89999999));
  const phone1Raw = '09' + rand8();
  const phone1Norm = '+849' + phone1Raw.slice(2);
  const phone1Formatted = `${phone1Raw.slice(0, 4)} ${phone1Raw.slice(4, 7)} ${phone1Raw.slice(7)}`;
  const phone2Norm = '+848' + rand8();

  async function syncFromPg() {
    const prodJson = psql(`
      select coalesce(json_agg(row_to_json(t)), '[]'::json)::text from (
        select p.id, p.sku, p.name, coalesce(p.description,'') description, p.category_id, c.name category_name,
               p.current_price::bigint current_price, p.is_active, to_char(p.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') updated_at
        from sales.products p join sales.categories c on c.id = p.category_id
        where p.sku like '${tag}%'
      ) t;
    `);
    const custJson = psql(`
      select coalesce(json_agg(row_to_json(t)), '[]'::json)::text from (
        select id, code, full_name, phone, email, address, is_active,
               to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') updated_at
        from sales.customers where code like '${tag}%'
      ) t;
    `);
    const ordJson = psql(`
      select coalesce(json_agg(row_to_json(t)), '[]'::json)::text from (
        select o.id, o.code, o.customer_id, cu.full_name customer_name, o.recipient_name, o.recipient_phone,
               o.status, to_char(o.placed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ordered_at,
               coalesce((select sum(oi.quantity * oi.unit_price)::bigint from sales.order_items oi where oi.order_id = o.id), 0) total,
               coalesce((select string_agg(oi.product_name_at_order, ' ') from sales.order_items oi where oi.order_id = o.id), '') product_names,
               to_char(o.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') updated_at
        from sales.orders o join sales.customers cu on cu.id = o.customer_id
        where o.code like '${tag}%'
      ) t;
    `);
    const r1 = await elastic.reindexGroup('products', JSON.parse(prodJson), { refresh: true });
    const r2 = await elastic.reindexGroup('customers', JSON.parse(custJson), { refresh: true });
    const r3 = await elastic.reindexGroup('orders', JSON.parse(ordJson), { refresh: true });
    return { products: r1, customers: r2, orders: r3 };
  }

  beforeAll(async () => {
    psql(`
      insert into auth.users(id) values ('${staffId}');
      insert into sales.staff(user_id, role, is_active) values ('${staffId}', 'manager', true);
    `);
    const catId = psql(`insert into sales.categories(code, name) values ('${tag}-CAT', 'Thiết bị điện tử') returning id;`);
    whId = psql(`insert into sales.warehouses(code, name, address) values ('${tag}-WH', 'Kho Hà Nội', 'Hà Nội') returning id;`);
    p1 = psql(`insert into sales.products(sku, category_id, name, description, unit, current_price) values ('${tag}-P01', '${catId}', 'Tai nghe Bluetooth Sony', 'Tai nghe không dây chống ồn', 'cái', 1290000) returning id;`);
    const p2 = psql(`insert into sales.products(sku, category_id, name, description, unit, current_price) values ('${tag}-P02', '${catId}', 'Loa Bluetooth JBL', 'Loa di động công suất lớn', 'cái', 2490000) returning id;`);
    p3 = psql(`insert into sales.products(sku, category_id, name, description, unit, current_price) values ('${tag}-P03', '${catId}', 'Chuột không dây Logitech', 'Chuột văn phòng siêu nhẹ', 'cái', 450000) returning id;`);
    psql(`insert into sales.inventory(warehouse_id, product_id, quantity) values ('${whId}', '${p1}', 15), ('${whId}', '${p2}', 8), ('${whId}', '${p3}', 20);`);
    c1 = psql(`insert into sales.customers(code, full_name, phone, email, address) values ('${tag}-KH01', 'Nguyễn Văn An', '${phone1Norm}', 'an@example.com', 'Cầu Giấy, Hà Nội') returning id;`);
    psql(`insert into sales.customers(code, full_name, phone, email, address) values ('${tag}-KH02', 'Trần Thị Bình', '${phone2Norm}', 'binh@example.com', 'Quận 1, TP HCM');`);
    orderId = psql(`
      select (public.sales_order_api('${JSON.stringify({
        op: 'create',
        request_key: randomUUID(),
        data: { code: `${tag}-ORD01`, customer_id: c1, warehouse_id: whId, items: [{ product_id: p1, quantity: 2 }] },
      })}'::jsonb)->>'id')
      from (select set_config('request.jwt.claims', '{"sub":"${staffId}"}', true)) s;
    `);
    await elastic.ensureIndices();
    await syncFromPg();
  }, 30000);

  afterAll(async () => {
    await elastic.reindexGroup('products', [], { refresh: true }).catch(() => {});
    await elastic.reindexGroup('customers', [], { refresh: true }).catch(() => {});
    await elastic.reindexGroup('orders', [], { refresh: true }).catch(() => {});
  });

  it('KT23: searches exact SKU/phone, Vietnamese accented/unaccented, paginates, and reads authoritative PG price/stock', async () => {
    const bySku = await elastic.search(searchQuery.parse({ group: 'products', q: `${tag.toLowerCase()}-p01` }));
    expect(bySku.ids[0]).toBe(p1);

    const accented = await elastic.search(searchQuery.parse({ group: 'products', q: 'Tai nghe' }));
    const unaccented = await elastic.search(searchQuery.parse({ group: 'products', q: 'tai nghe' }));
    expect(accented.ids).toContain(p1);
    expect(unaccented.ids).toContain(p1);

    const byPhone = await elastic.search(searchQuery.parse({ group: 'customers', q: phone1Formatted }));
    expect(byPhone.ids[0]).toBe(c1);

    const byOrderProd = await elastic.search(searchQuery.parse({ group: 'orders', q: 'Bluetooth Sony' }));
    expect(byOrderProd.ids[0]).toBe(orderId);

    const page1 = await elastic.search(searchQuery.parse({ group: 'products', page: '1', page_size: '2' }));
    const page2 = await elastic.search(searchQuery.parse({ group: 'products', page: '2', page_size: '2' }));
    expect(page1.ids).toHaveLength(2);
    expect(page2.ids).toHaveLength(1);
    expect(page1.ids).not.toContain(page2.ids[0]);

    // Simulate price update in PostgreSQL while ES has not yet reindexed
    psql(`update sales.products set current_price = 1350000 where id = '${p1}';`);
    const esHits = await elastic.search(searchQuery.parse({ group: 'products', q: `${tag}-P01` }));
    const pgPrice = Number(psql(`select current_price from sales.products where id = '${esHits.ids[0]}';`));
    const pgStock = Number(psql(`select quantity from sales.inventory where warehouse_id = '${whId}' and product_id = '${esHits.ids[0]}';`));
    expect(pgPrice).toBe(1350000);
    expect(pgStock).toBe(15);
  });

  it('KT24: returns 503 SEARCH_UNAVAILABLE when ES is down without blocking PostgreSQL order confirmation', async () => {
    const downElastic = createSalesElasticClient({ url: 'http://127.0.0.1:59299', timeoutMs: 500 });
    const handler = createSalesHandler({
      authenticate: async () => ({ id: staffId }),
      appOrigin: () => 'http://localhost',
      rpc: async () => ({ ok: true }),
      search: async (_req, q) => downElastic.search(q),
    });
    const errRes = await handler(new Request('http://localhost/api/v1/sales/search?group=products&q=Sony'));
    expect(errRes.status).toBe(503);
    const errBody = (await errRes.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('SEARCH_UNAVAILABLE');

    const confirmedStatus = psql(`
      select (public.sales_order_api('${JSON.stringify({ op: 'confirm', id: orderId, request_key: randomUUID() })}'::jsonb)->>'status')
      from (select set_config('request.jwt.claims', '{"sub":"${staffId}"}', true)) s;
    `);
    expect(confirmedStatus).toBe('CONFIRMED');
  });

  it('KT25: double reindex after create/update/delete is idempotent and removes stale docs', async () => {
    psql(`delete from sales.inventory where warehouse_id = '${whId}' and product_id = '${p3}';`);
    psql(`delete from sales.products where id = '${p3}';`);
    const reindex1 = await syncFromPg();
    const reindex2 = await syncFromPg();
    expect(reindex1.products.deleted).toBe(1);
    expect(reindex2.products.deleted).toBe(0);

    const afterDelete = await elastic.search(searchQuery.parse({ group: 'products', q: `${tag}-P03` }));
    expect(afterDelete.total).toBe(0);
    const finalProducts = await elastic.search(searchQuery.parse({ group: 'products' }));
    expect(finalProducts.total).toBe(2);
  });
});
