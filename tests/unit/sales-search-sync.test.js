import { expect, it, vi } from 'vitest';
import { drain, reload } from '../../scripts/sales-search.mjs';

const item = (group, id, doc = { id }) => ({ group, id, version: 1001, doc });
function fakeRpc(items) {
  return vi.fn(async input => input.op === 'claim' ? { items, paused: false } : {});
}
const calls = (rpc, op) => rpc.mock.calls.map(call => call[0]).filter(input => input.op === op);

it('acks indexed, superseded and already-removed events and records only real failures', async () => {
  const rpc = fakeRpc([item('products', 'a'), item('orders', 'b'), item('customers', 'c', null), item('products', 'd')]);
  const es = async () => ({ status: 200, data: { items: [{ index: { status: 201 } }, { index: { status: 409, error: {} } },
    { delete: { status: 404 } }, { index: { status: 400, error: {} } }] } });
  expect(await drain({ rpc, es })).toMatchObject({ indexed: 3, failed: 1 });
  expect(calls(rpc, 'ack')[0].items.map(x => x.id)).toEqual(['a', 'b', 'c']);
  expect(calls(rpc, 'fail')[0]).toMatchObject({ error: 'ES_ITEM_400', items: [{ id: 'd' }] });
});

it('keeps every event queued with a PII-free code when Elasticsearch is down', async () => {
  const rpc = fakeRpc([item('customers', 'a')]);
  expect(await drain({ rpc, es: async () => { throw new Error('secret address'); } })).toMatchObject({ indexed: 0, failed: 1 });
  expect(calls(rpc, 'ack')).toEqual([]);
  expect(calls(rpc, 'fail')[0].error).toBe('ES_UNAVAILABLE');
});

it('does not swap aliases after a failed rebuild and always resumes the worker', async () => {
  const rpc = vi.fn(async input => input.op === 'export' ? { items: [{ id: 'a' }] } : {});
  const paths = [];
  const es = async (method, path) => { paths.push(`${method} ${path}`); return { status: 200, data: path === '/_bulk' ? { errors: true } : {} }; };
  await expect(reload({ rpc, es, definitions: {}, stamp: 1 })).rejects.toThrow('Bulk load failed');
  expect(paths).not.toContain('POST /_aliases');
  expect(paths).toContain('DELETE /sales-products-1');
  expect(rpc.mock.lastCall[0]).toEqual({ op: 'pause', seconds: 0 });
});

it('pages through the whole source before swapping the aliases', async () => {
  const rows = ['a', 'b', 'c'].map(id => ({ id }));
  const rpc = vi.fn(async input => input.op === 'export'
    ? { items: rows.filter(row => !input.after || row.id > input.after).slice(0, input.limit) } : {});
  const es = async (method, path) => path.endsWith('/_count') ? { status: 200, data: { count: 3 } }
    : path.startsWith('/_alias/') || method === 'GET' ? { status: 404, data: {} } : { status: 200, data: {} };
  const definitions = { products: {}, customers: {}, orders: {} };
  expect(await reload({ rpc, es, definitions, stamp: 1, pageSize: 2 })).toEqual({ products: 3, customers: 3, orders: 3 });
  expect(calls(rpc, 'export').filter(call => call.group === 'products').map(call => call.after)).toEqual([null, 'b']);
});
