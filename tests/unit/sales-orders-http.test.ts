import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createSalesHandler } from '../../apps/web/src/server/sales/http';
import { searchQuery } from '../../apps/web/src/server/sales/contracts';
import { createRequestKeys } from '../../frontend/src/pages/internalSalesState';

const origin = 'http://localhost:5175';
function setup() {
  const rpc = vi.fn(async (_request: Request, _input: Record<string, unknown>) => ({ ok: true }));
  const handle = createSalesHandler({ authenticate: async () => ({}), appOrigin: () => origin, rpc });
  const call = (method: string, path: string, body?: unknown) => handle(new Request(`http://localhost:3000/api/v1/sales/${path}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  }));
  return { rpc, call };
}
const key = randomUUID();
const id = randomUUID();
const line = () => ({ product_id: randomUUID(), quantity: 1 });
const create = () => ({ request_key: key, code: ' dh-1 ', customer_id: randomUUID(), warehouse_id: randomUUID(), items: [line()] });

describe('sales order HTTP contract', () => {
  it('maps every route to the order RPC input', async () => {
    const { rpc, call } = setup();
    expect((await call('POST', 'orders', create())).status).toBe(201);
    expect(rpc.mock.lastCall![1]).toMatchObject({ table: 'orders', op: 'create', request_key: key, data: { code: 'DH-1' } });
    await call('GET', 'orders?status=DRAFT');
    expect(rpc.mock.lastCall![1]).toEqual({ table: 'orders', op: 'list', data: { page: 1, page_size: 20, status: 'DRAFT' } });
    await call('GET', `orders/${id}`);
    expect(rpc.mock.lastCall![1]).toEqual({ table: 'orders', op: 'get', id });
    await call('PUT', `orders/${id}`, { request_key: key, note: ' ' });
    expect(rpc.mock.lastCall![1]).toEqual({ table: 'orders', op: 'update', id, request_key: key, data: { note: null } });
    for (const [method, path, op] of [['DELETE', '', 'delete'], ['POST', '/confirm', 'confirm'], ['POST', '/complete', 'complete'],
      ['POST', '/cancel', 'cancel'], ['POST', '/refresh-prices', 'refresh_prices']] as const) {
      expect((await call(method, `orders/${id}${path}`, { request_key: key })).status).toBe(200);
      expect(rpc.mock.lastCall![1]).toEqual({ table: 'orders', op, id, request_key: key });
    }
  });

  it('rejects client-controlled fields, bad lines, missing keys and unknown actions before the RPC', async () => {
    const { rpc, call } = setup();
    const duplicate = line();
    for (const body of [{ ...create(), status: 'COMPLETED' }, { ...create(), items: [{ ...line(), unit_price: 1 }] },
      { ...create(), items: [duplicate, duplicate] }, { ...create(), items: [] }, { ...create(), request_key: undefined }]) {
      expect((await call('POST', 'orders', body)).status).toBe(422);
    }
    expect((await call('POST', `orders/${id}/confirm`, {})).status).toBe(422);
    expect((await call('POST', `orders/${id}/constructor`, { request_key: key })).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('accepts a full 1000-line order', async () => {
    const { call } = setup();
    expect((await call('POST', 'orders', { ...create(), items: Array.from({ length: 1000 }, line) })).status).toBe(201);
  });
});

it('reuses a request key until the same order operation succeeds', async () => {
  let n = 0;
  const send = createRequestKeys(() => String(++n));
  const seen: string[] = [];
  await expect(send('a', async k => { seen.push(k); throw new Error('lost'); })).rejects.toThrow('lost');
  await send('a', async k => seen.push(k));
  await send('a', async k => seen.push(k));
  expect(seen).toEqual(['1', '1', '2']);
});

it('rejects search pages beyond the Elasticsearch result window', () => {
  expect(searchQuery.safeParse({ group: 'products', page: '101', page_size: '100' }).success).toBe(false);
  expect(searchQuery.safeParse({ group: 'products', page: '100', page_size: '100' }).success).toBe(true);
});
