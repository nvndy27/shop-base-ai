import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createSalesHandler } from '../../apps/web/src/server/sales/http';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
const actors = { manager: randomUUID(), sales: randomUUID(), warehouse: randomUUID(), inactive: randomUUID(), outsider: randomUUID() };
type Order = { id: string; status: string; total: string; recipient_name: string; recipient_phone: string;
  shipping_address: string; note: string | null; items: { product_id: string; quantity: number; unit_price: number; product_name_at_order: string }[] };
async function act(actor = actors.sales) {
  await db.exec(`reset role; set request.jwt.claims='{"sub":"${actor}"}'; set role authenticated`);
}
async function api(op: string, id?: string, data: unknown = {}, requestKey = randomUUID()) {
  const input = { op, ...(id ? { id } : {}), data, ...(['list', 'get'].includes(op) ? {} : { request_key: requestKey }) };
  return (await db.query<{ result: Order }>('select public.sales_order_api($1::jsonb) as result', [JSON.stringify(input)])).rows[0]!.result;
}
async function scalar(sql: string, params: (string | number)[] = []) {
  await db.exec('reset role');
  try { return (await db.query<{ value: number }>(sql, params)).rows[0]!.value; }
  finally { await act(); }
}
async function fixture(stock = 10, price = 1000) {
  await db.exec('reset role');
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const category = (await db.query<{ id: string }>('insert into sales.categories(code,name) values($1,$2) returning id', [tag, 'Nhóm thử'])).rows[0]!.id;
  const customer = (await db.query<{ id: string }>(`insert into sales.customers(code,full_name,phone,address)
    values($1,'Khách thử',$2,'Địa chỉ giả lập') returning id`, [tag, `+84${String(++phoneSequence).padStart(9, '1')}`])).rows[0]!.id;
  const warehouse = (await db.query<{ id: string }>(`insert into sales.warehouses(code,name,address)
    values($1,'Kho thử','Địa chỉ giả lập') returning id`, [tag])).rows[0]!.id;
  const products: string[] = [];
  for (const suffix of ['A', 'B']) {
    const product = (await db.query<{ id: string }>(`insert into sales.products(sku,category_id,name,unit,current_price)
      values($1,$2,'Tên sản phẩm gốc','cái',$3) returning id`, [tag + suffix, category, price])).rows[0]!.id;
    products.push(product);
    await db.query('insert into sales.inventory(warehouse_id,product_id) values($1,$2)', [warehouse, product]);
    await act(actors.manager);
    if (stock) await db.query('select public.sales_inventory_api($1::jsonb)', [JSON.stringify({ table: 'stock_movements', op: 'move', data: {
      warehouse_id: warehouse, product_id: product, movement_type: 'IN', quantity_delta: stock, reason: 'Fixture tổng hợp', request_key: randomUUID(),
    } })]);
    await db.exec('reset role');
  }
  await act();
  const data = { code: tag, customer_id: customer, warehouse_id: warehouse, items: [{ product_id: products[0]!, quantity: 3 }] };
  return { category, customer, warehouse, products, data };
}
let phoneSequence = 100000000;
beforeAll(async () => {
  for (const file of ['supabase/tests/bootstrap.sql', ...[
    '202610290001_sales_foundation.sql', '202611150001_sales_erd_alignment.sql',
    '202611160001_sales_inventory_api.sql', '20261129174232_sales_order_transactions.sql',
    '20261212000000_sales_screen_fields.sql',
  ].map(name => `supabase/migrations/${name}`)]) await db.exec(await readFile(file, 'utf8'));
  for (const [role, id] of Object.entries(actors)) {
    await db.query('insert into auth.users(id) values($1)', [id]);
    if (role !== 'outsider') await db.query('insert into sales.staff(user_id,role,is_active) values($1,$2,$3)',
      [id, role === 'inactive' ? 'manager' : role, role !== 'inactive']);
  }
  await act();
});
afterAll(() => db.close());

it('KT07/16/17/26 creates a draft with server snapshots, exact total and no stock reservation', async () => {
  const f = await fixture();
  const order = await api('create', undefined, { ...f.data, code: ` ${f.data.code.toLowerCase()} ` });
  expect(order).toMatchObject({ status: 'DRAFT', total: '3000', recipient_name: 'Khách thử', recipient_phone: '+84100000001' });
  expect(order.items[0]).toMatchObject({ quantity: 3, product_name_at_order: 'Tên sản phẩm gốc' });
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(10);
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(0);
});

it('KT06/08 rejects empty, duplicate, fractional, oversized and client-priced lines atomically', async () => {
  const f = await fixture();
  for (const items of [[], [f.data.items[0], f.data.items[0]], [{ product_id: f.products[0], quantity: 0 }],
    [{ product_id: f.products[0], quantity: 1.5 }], [{ product_id: f.products[0], quantity: 1000001 }],
    [{ product_id: f.products[0], quantity: 1, unit_price: 1 }]]) {
    await expect(api('create', undefined, { ...f.data, items })).rejects.toThrow();
  }
  await expect(api('create', undefined, { ...f.data, recipient: { name: 'a'.repeat(151), phone: '0912345678', address: 'Test' } })).rejects.toThrow();
  expect(await scalar('select count(*)::int value from sales.orders where code=$1', [f.data.code])).toBe(0);
});

it('KT16/26 preserves snapshots on source edits and explicitly refreshes prices or switches customer', async () => {
  const f = await fixture();
  const order = await api('create', undefined, f.data);
  await db.exec('reset role');
  await db.query("update sales.products set name='Tên mới',current_price=2000 where id=$1", [f.products[0]]);
  await db.query("update sales.customers set full_name='Tên khách mới',address='Địa chỉ mới' where id=$1", [f.customer]);
  await act();
  const edited = await api('update', order.id, { items: [{ product_id: f.products[0], quantity: 4 }] });
  expect(edited).toMatchObject({ total: '4000', recipient_name: 'Khách thử', shipping_address: 'Địa chỉ giả lập' });
  expect(edited.items[0]!.product_name_at_order).toBe('Tên sản phẩm gốc');
  const refreshed = await api('refresh_prices', order.id);
  expect(refreshed.total).toBe('8000');
  expect(refreshed.items[0]!.product_name_at_order).toBe('Tên sản phẩm gốc');
  const next = await fixture();
  expect((await api('update', order.id, { customer_id: next.customer })).recipient_phone).not.toBe(order.recipient_phone);
  expect((await api('update', order.id, { recipient: { name: '  Người   nhận  ', phone: '0912 345 678', address: ' Nơi   nhận ' } })).recipient_phone).toBe('+84912345678');
});

it('KT09/11/15 confirms once, completes without another debit and forbids cancelling completed orders', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data); const key = randomUUID();
  const confirmed = await api('confirm', order.id, {}, key);
  expect(confirmed.status).toBe('CONFIRMED');
  expect(await api('confirm', order.id, {}, key)).toEqual(confirmed);
  await api('confirm', order.id);
  expect((await api('complete', order.id)).status).toBe('COMPLETED');
  await api('complete', order.id);
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(7);
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(1);
  await expect(api('cancel', order.id)).rejects.toThrow('INVALID_ORDER_TRANSITION');
  await expect(api('update', order.id, { note: 'Change' })).rejects.toThrow('ORDER_LOCKED');
});

it('KT10 rolls all lines back if any selected warehouse stock is insufficient', async () => {
  const f = await fixture(2);
  const order = await api('create', undefined, { ...f.data, items: f.products.map((product_id, i) => ({ product_id, quantity: i ? 3 : 1 })) });
  await expect(api('confirm', order.id)).rejects.toThrow('INSUFFICIENT_STOCK');
  expect((await api('get', order.id)).status).toBe('DRAFT');
  expect(await scalar('select sum(quantity)::int value from sales.inventory where warehouse_id=$1', [f.warehouse])).toBe(4);
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(0);
});

it('KT13/22 cancels confirmed orders once even with inactive source records', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  await api('confirm', order.id);
  await db.exec('reset role');
  await db.query('update sales.products set is_active=false where id=$1', [f.products[0]]);
  await db.query('update sales.customers set is_active=false where id=$1', [f.customer]);
  await db.query('update sales.categories set is_active=false where id=$1', [f.category]);
  await act();
  expect((await api('cancel', order.id)).status).toBe('CANCELLED');
  await api('cancel', order.id);
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(10);
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(2);
  await expect(api('confirm', order.id)).rejects.toThrow('INVALID_ORDER_TRANSITION');
});

it('KT12/21 draft cancel has no stock effect; draft delete is atomic and replayable', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  expect((await api('cancel', order.id)).status).toBe('CANCELLED');
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(0);
  await expect(api('delete', order.id)).rejects.toThrow('ORDER_LOCKED');
  const next = await fixture(); const draft = await api('create', undefined, next.data); const key = randomUUID();
  const deleted = await api('delete', draft.id, {}, key);
  expect(await api('delete', draft.id, {}, key)).toEqual(deleted);
  expect(await scalar('select count(*)::int value from sales.order_items where order_id=$1', [draft.id])).toBe(0);
});

it('KT06/17 uses numeric totals and rejects overflow without partial records', async () => {
  const f = await fixture(10, 99999999999999);
  await expect(api('create', undefined, f.data)).rejects.toThrow('ORDER_LIMIT_EXCEEDED');
  expect(await scalar('select count(*)::int value from sales.orders where code=$1', [f.data.code])).toBe(0);
  expect((await api('create', undefined, { ...f.data, items: [{ product_id: f.products[0], quantity: 1 }] })).total).toBe('99999999999999');
});

it('mutation receipts replay canonical input, reject changed content and never grant permission', async () => {
  const f = await fixture(); const key = randomUUID();
  const order = await api('create', undefined, f.data, key);
  expect(await api('create', undefined, { ...f.data, code: ` ${f.data.code.toLowerCase()} ` }, key)).toEqual(order);
  await expect(api('create', undefined, { ...f.data, note: 'Different' }, key)).rejects.toThrow('IDEMPOTENCY_CONFLICT');
  await act(actors.inactive);
  await expect(api('create', undefined, f.data, key)).rejects.toThrow();
  await act();
});

it('staff reads are controlled; warehouse cannot write, outsiders/anon cannot read and direct DML is denied', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  await act(actors.warehouse);
  expect((await api('get', order.id)).id).toBe(order.id);
  await expect(api('confirm', order.id)).rejects.toThrow();
  await expect(db.exec('select * from sales.order_requests')).rejects.toThrow();
  await expect(db.exec('select * from sales.orders')).rejects.toThrow();
  await expect(db.exec("update sales.orders set status='CONFIRMED'")).rejects.toThrow();
  // RLS remains a second barrier even if SELECT is accidentally granted.
  await db.exec('reset role; begin; grant select on sales.orders,sales.order_requests to authenticated');
  try {
    await act(actors.warehouse);
    expect((await db.query<{ count: number }>('select count(*)::int as count from sales.orders')).rows[0]!.count).toBe(0);
    expect((await db.query<{ count: number }>('select count(*)::int as count from sales.order_requests')).rows[0]!.count).toBe(0);
  } finally { await db.exec('reset role; rollback'); }
  for (const actor of [actors.outsider, actors.inactive]) { await act(actor); await expect(api('get', order.id)).rejects.toThrow(); }
  await db.exec('reset role; set role anon'); await expect(api('get', order.id)).rejects.toThrow();
  await act();
});

it('database guards reject ledger mismatch, edits after confirmation and removal of the last line', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  await db.exec('reset role');
  await expect(db.query('delete from sales.order_items where order_id=$1', [order.id])).rejects.toThrow('ORDER_REQUIRES_ITEM');
  await expect(db.query("update sales.orders set status='CONFIRMED',confirmed_at=clock_timestamp() where id=$1", [order.id])).rejects.toThrow('ORDER_LEDGER_MISMATCH');
  await act(); await api('confirm', order.id);
  await db.exec('reset role');
  await expect(db.query('update sales.order_items set quantity=1 where order_id=$1', [order.id])).rejects.toThrow('ORDER_LOCKED');
  await expect(db.query("update sales.orders set recipient_name='Changed' where id=$1", [order.id])).rejects.toThrow('ORDER_LOCKED');
  await expect(db.query(`insert into sales.stock_movements(warehouse_id,product_id,order_id,movement_type,quantity_delta,reason,request_key)
    values($1,$2,$3,'CANCEL',3,'Invalid',$4)`, [f.warehouse, f.products[0], order.id, randomUUID()])).rejects.toThrow('ORDER_LEDGER_MISMATCH');
  await act();
});

it('KT19 ledger insertion failure rolls back stock, status and receipt', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data); const key = randomUUID();
  await db.exec(`reset role; create function sales.test_order_failure() returns trigger language plpgsql as $$
    begin raise exception 'TEST_ORDER_FAILURE'; end $$;
    create trigger test_order_failure before insert on sales.stock_movements for each row execute function sales.test_order_failure();`);
  await act();
  try { await expect(api('confirm', order.id, {}, key)).rejects.toThrow('TEST_ORDER_FAILURE'); }
  finally { await db.exec('reset role; drop trigger test_order_failure on sales.stock_movements; drop function sales.test_order_failure()'); await act(); }
  expect((await api('get', order.id)).status).toBe('DRAFT');
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(10);
  expect(await scalar('select count(*)::int value from sales.order_requests where request_key=$1', [key])).toBe(0);
  expect((await api('confirm', order.id, {}, key)).status).toBe('CONFIRMED');
});

it('KT22 blocks confirmation with inactive dependencies and stopping a warehouse with a draft', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  await db.exec('reset role');
  await expect(db.query('update sales.warehouses set is_active=false where id=$1', [f.warehouse])).rejects.toThrow('WAREHOUSE_IN_USE');
  await db.query('update sales.categories set is_active=false where id=$1', [f.category]); await act();
  await expect(api('confirm', order.id)).rejects.toThrow('CATEGORY_INACTIVE');
  await db.exec('reset role'); await db.query('update sales.categories set is_active=true where id=$1', [f.category]);
  await db.query('update sales.customers set is_active=false where id=$1', [f.customer]); await act();
  await expect(api('confirm', order.id)).rejects.toThrow('CUSTOMER_INACTIVE');
});

it('lists orders by customer, exact normalized code, status and dates with bounded pagination', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  const result = await api('list', undefined, { customer_id: f.customer, code: f.data.code.toLowerCase(), status: 'DRAFT', page_size: 1 }) as unknown as { total: number; items: Order[] };
  expect(result.total).toBe(1); expect(result.items[0]).toMatchObject({ id: order.id, total: '3000' });
  await expect(api('list', undefined, { page: 1.5 })).rejects.toThrow();
  await expect(api('list', undefined, { from: '2027-01-01', to: '2026-01-01' })).rejects.toThrow();
});

it('KT09 only debits the selected warehouse and prevents client mass assignment', async () => {
  const f = await fixture();
  const other = await fixture();
  for (const extra of [{ status: 'CONFIRMED' }, { total: 1 }, { owner: actors.sales }]) {
    await expect(api('create', undefined, { ...f.data, ...extra })).rejects.toThrow();
  }
  await db.exec('reset role');
  await db.query('insert into sales.inventory(warehouse_id,product_id,quantity) values($1,$2,100)', [other.warehouse, f.products[0]]);
  await act();
  const order = await api('create', undefined, f.data);
  await api('confirm', order.id);
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(7);
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [other.warehouse, f.products[0]!])).toBe(100);
});

it('KT06 invalid draft edits retain the original customer, recipient, lines and prices', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  const next = await fixture();
  await expect(api('update', order.id, { customer_id: next.customer, items: [{ product_id: randomUUID(), quantity: 1 }] })).rejects.toThrow();
  const actual = await api('get', order.id);
  expect(actual).toEqual(order);
  await expect(api('update', order.id, { items: [] })).rejects.toThrow();
  expect((await api('get', order.id)).items).toEqual(order.items);
});

it('KT19 failed cancellation rolls back its credit and remains retryable with the same request key', async () => {
  const f = await fixture(); const order = await api('create', undefined, f.data);
  await api('confirm', order.id); const key = randomUUID();
  await db.exec(`reset role; create function sales.test_cancel_failure() returns trigger language plpgsql as $$
    begin if new.movement_type='CANCEL' then raise exception 'TEST_CANCEL_FAILURE'; end if; return new; end $$;
    create trigger test_cancel_failure before insert on sales.stock_movements for each row execute function sales.test_cancel_failure();`);
  await act();
  try { await expect(api('cancel', order.id, {}, key)).rejects.toThrow('TEST_CANCEL_FAILURE'); }
  finally { await db.exec('reset role; drop trigger test_cancel_failure on sales.stock_movements; drop function sales.test_cancel_failure()'); await act(); }
  expect((await api('get', order.id)).status).toBe('CONFIRMED');
  expect(await scalar('select quantity value from sales.inventory where warehouse_id=$1 and product_id=$2', [f.warehouse, f.products[0]!])).toBe(7);
  expect(await scalar("select count(*)::int value from sales.stock_movements where order_id=$1 and movement_type='CANCEL'", [order.id])).toBe(0);
  expect((await api('cancel', order.id, {}, key)).status).toBe('CANCELLED');
});

it('KT14 confirms and cancels every line with distinct immutable movement keys', async () => {
  const f = await fixture();
  const order = await api('create', undefined, { ...f.data, items: f.products.map((product_id, i) => ({ product_id, quantity: i ? 2 : 3 })) });
  expect(order.total).toBe('5000');
  await api('confirm', order.id); await api('cancel', order.id); await api('cancel', order.id);
  expect(await scalar('select count(*)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(4);
  expect(await scalar('select count(distinct request_key)::int value from sales.stock_movements where order_id=$1', [order.id])).toBe(4);
  expect(await scalar('select sum(quantity)::int value from sales.inventory where warehouse_id=$1', [f.warehouse])).toBe(20);
  await db.exec('reset role');
  for (const [table, id] of [['customers', f.customer], ['warehouses', f.warehouse], ['products', f.products[0]]] as const) {
    await expect(db.query(`delete from sales.${table} where id=$1`, [id])).rejects.toThrow();
  }
  await expect(db.query('delete from sales.stock_movements where order_id=$1', [order.id])).rejects.toThrow('STOCK_MOVEMENTS_IMMUTABLE');
  await act();
});

it('KT09/15 runs create, confirm and complete through the HTTP handler into the order RPC', async () => {
  const f = await fixture();
  const handle = createSalesHandler({
    authenticate: async () => ({}), appOrigin: () => 'http://localhost:5175',
    rpc: async (_request, input) => {
      const { table: _table, ...rest } = input;
      return (await db.query<{ result: Order }>('select public.sales_order_api($1::jsonb) as result', [JSON.stringify(rest)])).rows[0]!.result;
    },
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await handle(new Request(`http://localhost:3000/api/v1/sales/${path}`, {
      method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
    }));
    expect(response.status).toBeLessThan(300);
    return await response.json() as Order & { total: string };
  };
  const created = await call('POST', 'orders', { request_key: randomUUID(), ...f.data });
  await call('PUT', `orders/${created.id}`, { request_key: randomUUID(), note: 'Giao buổi sáng' });
  expect((await call('POST', `orders/${created.id}/confirm`, { request_key: randomUUID() })).status).toBe('CONFIRMED');
  expect((await call('POST', `orders/${created.id}/complete`, { request_key: randomUUID() })).status).toBe('COMPLETED');
  expect(await call('GET', `orders/${created.id}`)).toMatchObject({ status: 'COMPLETED', total: '3000' });
  expect((await call('GET', 'orders?status=COMPLETED&page_size=1')) as unknown).toMatchObject({ page_size: 1 });
});

it('names the customer, warehouse, order code and blocking products for the sales screens', async () => {
  const f = await fixture();
  const order = await api('create', undefined, { ...f.data, items: [{ product_id: f.products[0], quantity: 11 }] });
  expect(order).toMatchObject({ customer_name: 'Khách thử' });
  const failure = await api('confirm', order.id).catch((error: unknown) => error) as { message: string; detail?: string };
  expect(failure.message).toContain('INSUFFICIENT_STOCK');
  expect(failure.detail).toContain('cần 11, còn 10');
  await api('update', order.id, { items: f.data.items });
  await api('confirm', order.id);
  const inventoryApi = async (table: string, data: object) => (await db.query<{ result: { total: number; items: Record<string, unknown>[] } }>(
    'select public.sales_inventory_api($1::jsonb) as result', [JSON.stringify({ table, op: 'list', data })])).rows[0]!.result;
  const ledger = await inventoryApi('stock_movements', { order_code: f.data.code.toLowerCase() });
  expect(ledger.total).toBe(1);
  expect(ledger.items[0]).toMatchObject({ movement_type: 'SALE', order_code: f.data.code });
  const stock = await inventoryApi('inventory', { warehouse_id: f.warehouse, product_id: f.products[0] });
  expect(stock.items[0]).toMatchObject({ has_history: true, is_sellable: true, warehouse_is_active: true });
});

it('reports the caller role only to signed-in staff', async () => {
  const role = async () => (await db.query<{ value: { role: string | null } }>('select public.sales_whoami() as value')).rows[0]!.value.role;
  await act(actors.manager); expect(await role()).toBe('manager');
  await act(actors.warehouse); expect(await role()).toBe('warehouse');
  await act(actors.inactive); expect(await role()).toBeNull();
  await act(actors.outsider); expect(await role()).toBeNull();
  await db.exec('reset role; set role anon');
  await expect(role()).rejects.toThrow('permission denied');
  await act();
});
