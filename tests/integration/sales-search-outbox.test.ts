import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
type Event = { group: string; id: string; version: number; doc: Record<string, unknown> | null };
async function worker(input: Record<string, unknown>) {
  await db.exec('reset role; set role service_role');
  try { return (await db.query<{ r: { items: Event[]; pending: number } }>('select public.sales_search_worker($1::jsonb) r', [JSON.stringify(input)])).rows[0]!.r; }
  finally { await db.exec('reset role'); }
}
const one = async (sql: string, params: string[] = []) => (await db.query<{ id: string }>(sql, params)).rows[0]!.id;

beforeAll(async () => {
  for (const file of ['supabase/tests/bootstrap.sql', ...['202610290001_sales_foundation.sql', '202611150001_sales_erd_alignment.sql',
    '202611160001_sales_inventory_api.sql', '20261129174232_sales_order_transactions.sql', '20261205160000_sales_search_outbox.sql', '20261213000000_sales_search_pending_deletes.sql',
  ].map(name => `supabase/migrations/${name}`)]) await db.exec(await readFile(file, 'utf8'));
});
afterAll(() => db.close());

it('KT24/25 queues writes in the same transaction, coalesces, retries and replays removals', async () => {
  const category = await one("insert into sales.categories(code,name) values('SC','Nhóm') returning id");
  const product = await one("insert into sales.products(sku,category_id,name,unit,current_price) values('SP1',$1,'Tai nghe','cái',100) returning id", [category]);
  await db.query('update sales.products set current_price=200 where id=$1', [product]);
  const first = (await worker({ op: 'claim' })).items;
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ group: 'products', id: product, doc: { sku: 'SP1', current_price: 200, category_name: 'Nhóm' } });
  expect(Object.keys(first[0]!.doc!).sort()).toEqual(['category_id', 'category_name', 'current_price', 'description', 'id', 'is_active', 'name', 'sku', 'updated_at']);
  expect((await worker({ op: 'claim' })).items).toEqual([]);

  await db.query("update sales.categories set name='Nhóm mới' where id=$1", [category]);
  await worker({ op: 'ack', items: first });
  const renamed = (await worker({ op: 'claim' })).items;
  expect(renamed[0]!.version).toBeGreaterThan(first[0]!.version);

  await worker({ op: 'fail', items: renamed, error: 'ES_UNAVAILABLE' });
  expect(await worker({ op: 'status' })).toMatchObject({ pending: 1, failed: 1, errors: { ES_UNAVAILABLE: 1 } });
  await expect(worker({ op: 'fail', items: renamed, error: 'Địa chỉ khách' })).rejects.toThrow();

  await db.query('delete from sales.products where id=$1', [product]);
  const removed = (await worker({ op: 'claim' })).items;
  expect(removed[0]).toMatchObject({ id: product, doc: null });
  await worker({ op: 'pause', seconds: 60 });
  await worker({ op: 'ack', items: removed });
  expect(await worker({ op: 'status' })).toMatchObject({ pending: 1, paused: true });
  await worker({ op: 'pause', seconds: 0 });
  await worker({ op: 'ack', items: removed });
  expect(await worker({ op: 'status' })).toMatchObject({ pending: 0 });
});

it('denies the worker RPC and outbox to anon and authenticated staff', async () => {
  const staff = randomUUID();
  await db.query('insert into auth.users(id) values($1)', [staff]);
  await db.query("insert into sales.staff(user_id,role,is_active) values($1,'manager',true)", [staff]);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set request.jwt.claims='{"sub":"${staff}"}'; set role ${role}`);
    await expect(db.query(`select public.sales_search_worker('{"op":"status"}')`)).rejects.toThrow('permission denied');
    await expect(db.query('select * from sales.search_outbox')).rejects.toThrow('permission denied');
    await db.exec('reset role');
  }
});

it('lists only deleted-but-unsynced ids, and only to active staff', async () => {
  const staff = randomUUID(), outsider = randomUUID();
  for (const id of [staff, outsider]) await db.query('insert into auth.users(id) values($1)', [id]);
  await db.query("insert into sales.staff(user_id,role,is_active) values($1,'warehouse',true)", [staff]);
  const kept = await one("insert into sales.customers(code,full_name,phone,address) values('DEL1','A','+84900000001','x') returning id");
  const gone = await one("insert into sales.customers(code,full_name,phone,address) values('DEL2','B','+84900000002','x') returning id");
  await db.query('delete from sales.customers where id=$1', [gone]);
  const ask = async (user: string) => {
    await db.exec(`set request.jwt.claims='{"sub":"${user}"}'; set role authenticated`);
    try { return (await db.query<{ ids: string[] }>("select public.sales_search_deleted('customers') ids")).rows[0]!.ids; }
    finally { await db.exec('reset role'); }
  };
  const ids = await ask(staff);
  expect(ids).toContain(gone);
  expect(ids).not.toContain(kept);
  await expect(ask(outsider)).rejects.toThrow();
});
