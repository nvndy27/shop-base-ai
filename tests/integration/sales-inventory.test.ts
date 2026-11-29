import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
const actor = '22222222-2222-4222-8222-222222222222';
const otherActor = '33333333-3333-4333-8333-333333333333';
const unstaffedActor = '44444444-4444-4444-8444-444444444444';

async function api(table: string, op: string, data: unknown = {}) {
  const result = await db.query<{ result: Record<string, unknown> }>(
    'select public.sales_inventory_api($1::jsonb) as result',
    [JSON.stringify({ table, op, data })],
  );
  return result.rows[0]!.result;
}

async function salesApi(table: string, op: string, data: unknown = {}, id?: string) {
  const result = await db.query<{ result: Record<string, unknown> }>(
    'select public.sales_api($1::jsonb) as result',
    [JSON.stringify({ table, op, data, ...(id ? { id } : {}) })],
  );
  return result.rows[0]!.result;
}

async function createStockFixture(code: string) {
  await db.exec('reset role');
  const category = await db.query<{ id: string }>(
    'insert into sales.categories(code,name) values($1,$2) returning id',
    [`${code}-CAT`, 'Nhóm test'],
  );
  const product = await db.query<{ id: string }>(
    'insert into sales.products(sku,category_id,name,unit,current_price) values($1,$2,$3,$4,$5) returning id',
    [`${code}-SKU`, category.rows[0]!.id, 'Sản phẩm test', 'cái', 1000],
  );
  const warehouse = await db.query<{ id: string }>(
    'insert into sales.warehouses(code,name,address) values($1,$2,$3) returning id',
    [`${code}-WH`, 'Kho test', 'Địa chỉ giả lập'],
  );
  await db.exec('set role authenticated');
  return { productId: product.rows[0]!.id, warehouseId: warehouse.rows[0]!.id };
}

async function stockAt(warehouseId: string, productId: string) {
  await db.exec('reset role');
  const result = await db.query<{ quantity: number }>(
    'select quantity from sales.inventory where warehouse_id=$1 and product_id=$2',
    [warehouseId, productId],
  );
  await db.exec('set role authenticated');
  return result.rows[0]?.quantity;
}

async function movementCount(warehouseId: string, productId: string) {
  await db.exec('reset role');
  const result = await db.query<{ count: number }>(
    'select count(*)::integer as count from sales.stock_movements where warehouse_id=$1 and product_id=$2',
    [warehouseId, productId],
  );
  await db.exec('set role authenticated');
  return result.rows[0]!.count;
}

async function setManager() {
  await db.exec("reset role; update sales.staff set role='manager',is_active=true where user_id='" + actor + "'; set role authenticated;");
}

beforeAll(async () => {
  await db.exec(await readFile('supabase/tests/bootstrap.sql', 'utf8'));
  for (const migration of [
    '202610290001_sales_foundation.sql',
    '202611150001_sales_erd_alignment.sql',
    '202611160001_sales_inventory_api.sql',
  ]) {
    await db.exec(await readFile(`supabase/migrations/${migration}`, 'utf8'));
  }
  await db.exec(`
    insert into auth.users(id) values ('${actor}'), ('${otherActor}');
    insert into sales.staff(user_id,role) values ('${actor}','manager'), ('${otherActor}','warehouse');
    set role authenticated;
    set request.jwt.claims='{"sub":"${actor}"}';
  `);
});

afterAll(() => db.close());

it('KT20 allocates zero stock, records IN/OUT/ADJUSTMENT, and replays exact request keys', async () => {
  const { warehouseId, productId } = await createStockFixture('KT20');
  const firstAllocation = await api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId });
  expect(firstAllocation.created).toBe(true);
  expect((firstAllocation.inventory as Record<string, unknown>).quantity).toBe(0);
  expect((await api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId })).created).toBe(false);

  const inbound = {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'IN',
    quantity_delta: 3, reason: '  Nhập   kiểm thử  ', request_key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  };
  const recorded = await api('stock_movements', 'move', inbound);
  expect(recorded.replayed).toBe(false);
  expect((recorded.movement as Record<string, unknown>).reason).toBe('Nhập kiểm thử');
  expect(await stockAt(warehouseId, productId)).toBe(3);

  const replay = await api('stock_movements', 'move', inbound);
  expect(replay.replayed).toBe(true);
  expect(replay.movement).toEqual(recorded.movement);
  expect(await stockAt(warehouseId, productId)).toBe(3);
  await expect(api('stock_movements', 'move', { ...inbound, reason: 'Lý do khác' }))
    .rejects.toThrow('IDEMPOTENCY_CONFLICT');

  await api('stock_movements', 'move', {
    ...inbound, movement_type: 'OUT', quantity_delta: -2,
    request_key: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  });
  await api('stock_movements', 'move', {
    ...inbound, movement_type: 'ADJUSTMENT', quantity_delta: -1,
    request_key: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  });
  expect(await stockAt(warehouseId, productId)).toBe(0);
  expect(await movementCount(warehouseId, productId)).toBe(3);

  await expect(api('stock_movements', 'move', {
    ...inbound, movement_type: 'OUT', quantity_delta: -1,
    request_key: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  })).rejects.toThrow('INSUFFICIENT_STOCK');
  expect(await stockAt(warehouseId, productId)).toBe(0);
  expect(await movementCount(warehouseId, productId)).toBe(3);
});

it('KT21/22 blocks unsafe deallocation and inactive warehouse operations', async () => {
  const { warehouseId, productId } = await createStockFixture('KT21');
  await api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId });
  await expect(api('inventory', 'delete', { warehouse_id: warehouseId, product_id: productId }))
    .resolves.toEqual({ deleted: true });

  await api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId });
  await api('stock_movements', 'move', {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'IN',
    quantity_delta: 2, reason: 'Nhập test', request_key: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  });
  await expect(api('inventory', 'delete', { warehouse_id: warehouseId, product_id: productId }))
    .rejects.toThrow('INVENTORY_NOT_EMPTY');
  await expect(salesApi('warehouses', 'active', { is_active: false }, warehouseId))
    .rejects.toThrow('WAREHOUSE_IN_USE');

  await api('stock_movements', 'move', {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'OUT',
    quantity_delta: -2, reason: 'Xuất test', request_key: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  });
  await expect(api('inventory', 'delete', { warehouse_id: warehouseId, product_id: productId }))
    .rejects.toThrow('INVENTORY_HAS_HISTORY');

  await salesApi('warehouses', 'active', { is_active: false }, warehouseId);
  await expect(api('stock_movements', 'move', {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'OUT',
    quantity_delta: -1, reason: 'Thao tác sau ngừng kho', request_key: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
  })).rejects.toThrow('WAREHOUSE_INACTIVE');
  const replay = await api('stock_movements', 'move', {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'OUT',
    quantity_delta: -2, reason: 'Xuất test', request_key: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  });
  expect(replay.replayed).toBe(true);

});

it('KT27 rolls inventory back when ledger insertion fails', async () => {
  const { warehouseId, productId } = await createStockFixture('KT27');
  await api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId });
  await db.exec(`reset role;
    create function sales.test_reject_movement() returns trigger language plpgsql as $$
    begin raise exception using errcode='P0001', message='TEST_LEDGER_FAILURE'; end
    $$;
    create trigger test_reject_movement before insert on sales.stock_movements
      for each row execute function sales.test_reject_movement();
    set role authenticated;
  `);
  try {
    await expect(api('stock_movements', 'move', {
      warehouse_id: warehouseId, product_id: productId, movement_type: 'IN',
      quantity_delta: 4, reason: 'Gây lỗi giữa giao dịch', request_key: '12121212-1212-4212-8212-121212121212',
    })).rejects.toThrow('TEST_LEDGER_FAILURE');
    expect(await stockAt(warehouseId, productId)).toBe(0);
    expect(await movementCount(warehouseId, productId)).toBe(0);
  } finally {
    await db.exec('reset role; drop trigger if exists test_reject_movement on sales.stock_movements; drop function if exists sales.test_reject_movement(); set role authenticated;');
  }
});

it('warehouse staff can manage stock but cannot write C1 resources or tables directly', async () => {
  await db.exec(`reset role; set request.jwt.claims='{"sub":"${otherActor}"}'; set role authenticated;`);
  const { warehouseId, productId } = await createStockFixture('KT20-ROLE');
  await expect(api('inventory', 'allocate', { warehouse_id: warehouseId, product_id: productId })).resolves.toMatchObject({ created: true });
  await expect(api('stock_movements', 'move', {
    warehouse_id: warehouseId, product_id: productId, movement_type: 'IN',
    quantity_delta: 1, reason: 'Nhập kho', request_key: '13131313-1313-4313-8313-131313131313',
  })).resolves.toMatchObject({ replayed: false });
  await expect(db.exec("select public.sales_api('{\"table\":\"categories\",\"op\":\"create\",\"data\":{\"code\":\"WH-DENY\",\"name\":\"No\"}}'::jsonb"))
    .rejects.toThrow();
  await expect(db.exec('insert into sales.stock_movements(id) values(gen_random_uuid())')).rejects.toThrow();
  await expect(db.exec('update sales.inventory set quantity=quantity+1')).rejects.toThrow();
  await db.exec(`reset role; set request.jwt.claims='{"sub":"${unstaffedActor}"}'; set role authenticated;`);
  await expect(api('inventory', 'list')).rejects.toThrow();
  await expect(api('stock_movements', 'list')).rejects.toThrow();
  await db.exec(`reset role; set request.jwt.claims='{"sub":"${otherActor}"}'; update sales.staff set is_active=false where user_id='${otherActor}'; set role authenticated;`);
  await expect(api('inventory', 'list')).rejects.toThrow();
  await expect(api('stock_movements', 'list')).rejects.toThrow();
  await setManager();
});

it('HTTP validates inventory and movement contracts before RPC', async () => {
  await db.exec(`reset role; set request.jwt.claims='{"sub":"${actor}"}'; set role authenticated;`);
  const { createSalesHandler } = await import('../../apps/web/src/server/sales/http');
  const handler = createSalesHandler({
    authenticate: async () => ({ actor: { id: actor } }),
    appOrigin: () => 'http://localhost',
    rpc: async (_request, input) => api(String(input.table), String(input.op), input.data),
  });
  const invalidSign = await handler(new Request('http://localhost/api/v1/sales/inventory/movements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      warehouse_id: '22222222-2222-4222-8222-222222222222',
      product_id: '22222222-2222-4222-8222-222222222223',
      movement_type: 'IN', quantity_delta: -1, reason: 'Sai dấu',
      request_key: '14141414-1414-4414-8414-141414141414',
    }),
  }));
  expect(invalidSign.status).toBe(422);
  expect((await invalidSign.json()).error.code).toBe('VALIDATION_ERROR');

  const repeatedQuery = await handler(new Request('http://localhost/api/v1/sales/inventory?page=1&page=2'));
  expect(repeatedQuery.status).toBe(422);
  const validList = await handler(new Request('http://localhost/api/v1/sales/inventory'));
  expect(validList.status).toBe(200);
  expect(Array.isArray((await validList.json()).items)).toBe(true);
});
