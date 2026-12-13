// KT23–KT25 against the LOCAL Supabase stack and local Elasticsearch, through the BFF with real JWTs.
// Prerequisite: `pnpm sales:search setup` and data/sales-search/worker.env. Stops and restarts the local ES container.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tag = `S5${randomUUID().slice(0, 6).toUpperCase()}`;
const esContainer = 'shopbase-search-elasticsearch-1';
const dbContainer = 'supabase_db_shop-base-ai-local';
const port = 3123;
const origin = `http://127.0.0.1:${port}`;
const accounts = [];
let passed = 0;
let api;
let web;

function check(name, ok, actual) {
  if (!ok) throw new Error(`${name}: ${actual}`);
  passed += 1;
  console.log(`PASS ${name}: ${actual}`);
}
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 600_000, ...options });
  if (result.status !== 0 && !options.allowFailure) throw new Error(`${command} ${args[0]} failed: ${result.stderr?.slice(-300)}`);
  return result;
}
const psql = sql => run('docker', ['exec', dbContainer, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', sql]).stdout.trim();
function worker(command, allowFailure = false) {
  const result = run(process.execPath, ['--env-file=data/sales-search/worker.env', 'scripts/sales-search.mjs', command], { allowFailure });
  return { code: result.status, data: JSON.parse(result.stdout.trim().split('\n').at(-1) || 'null') };
}
const sleep = ms => new Promise(done => setTimeout(done, ms));

async function http(url, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(url, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}
async function account(role) {
  const email = `sales-local-${tag.toLowerCase()}-${role ?? 'nonstaff'}@example.invalid`;
  const body = { email, password: `Local-${randomUUID()}` };
  const headers = { apikey: api.PUBLISHABLE_KEY };
  const signup = await http(`${api.API_URL}/auth/v1/signup`, { method: 'POST', headers, body });
  const login = await http(`${api.API_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers, body });
  const id = signup.data?.user?.id ?? signup.data?.id;
  accounts.push(id);
  if (role) psql(`insert into sales.staff(user_id,role,is_active) values('${id}','${role}',true)`);
  return login.data.access_token;
}
let token;
const bff = (path, options = {}) => http(`${origin}/api/v1/sales/${path}`, { ...options, headers: { authorization: `Bearer ${options.token ?? token}`, origin } });
async function post(path, body, expected = 201) {
  const result = await bff(path, { method: 'POST', body });
  if (result.status !== expected) throw new Error(`POST ${path}: ${result.status} ${result.data?.error?.code}`);
  return result.data;
}
const search = (group, q, extra = '', options) => bff(`search?group=${group}&q=${encodeURIComponent(q)}${extra}`, options);

function esCall(keyFile, method, path) {
  return new Promise((done, reject) => {
    const req = request(`https://localhost:9200${path}`, { method, ca: readFileSync(resolve(root, 'data/amazon-2023/elasticsearch-ca.crt')),
      headers: { Authorization: `ApiKey ${readFileSync(resolve(root, keyFile), 'utf8').trim()}`, 'Content-Type': 'application/json' } },
    res => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : '{}');
  });
}

async function main() {
  const status = run('pnpm', ['dlx', 'supabase@3.1.0', 'status', '--output', 'json']).stdout;
  api = JSON.parse(status.slice(status.indexOf('{'), status.lastIndexOf('}') + 1));
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(api.API_URL)) throw new Error('Refusing a non-local Supabase endpoint');
  token = await account('manager');
  const nonstaff = await account(null);
  web = spawn('pnpm', ['--filter', '@shop/web', 'exec', 'next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, detached: true, stdio: 'ignore',
    env: { ...process.env, SUPABASE_URL: api.API_URL, SUPABASE_PUBLISHABLE_KEY: api.PUBLISHABLE_KEY, APP_ORIGIN: origin,
      ELASTIC_SALES_URL: 'https://localhost:9200', ELASTIC_CA_FILE: resolve(root, 'data/amazon-2023/elasticsearch-ca.crt'),
      ELASTIC_SALES_SEARCH_KEY_FILE: resolve(root, 'data/sales-search/.search.key') },
  });
  for (let i = 0; ; i += 1) {
    if ((await fetch(`${origin}/api/v1/sales/categories`).catch(() => null))?.status === 401) break;
    if (i > 120) throw new Error('BFF did not start');
    await sleep(500);
  }

  const category = await post('categories', { code: tag, name: `Âm thanh ${tag}` });
  const warehouse = await post('warehouses', { code: tag, name: `Kho ${tag}`, address: 'Địa chỉ giả' });
  const products = [];
  for (let i = 1; i <= 12; i += 1) {
    products.push(await post('products', { sku: `${tag}-P${String(i).padStart(2, '0')}`, category_id: category.id, name: `Tai nghe ${tag} mẫu ${i}`, unit: 'cái', current_price: 100000 }));
  }
  const digits = String(Date.now()).slice(-8);
  const customer = await post('customers', { code: `${tag}-KH`, full_name: `Nguyễn Thị Ánh ${tag}`, phone: `09${digits}`, address: 'Địa chỉ giả' });
  await post('inventory', { warehouse_id: warehouse.id, product_id: products[0].id });
  await post('inventory/movements', { warehouse_id: warehouse.id, product_id: products[0].id, movement_type: 'IN', quantity_delta: 10, reason: tag, request_key: randomUUID() }, 200);
  const order = await post('orders', { request_key: randomUUID(), code: `${tag}-O1`, customer_id: customer.id, warehouse_id: warehouse.id, items: [{ product_id: products[0].id, quantity: 1 }] });
  const spare = await post('orders', { request_key: randomUUID(), code: `${tag}-O2`, customer_id: customer.id, warehouse_id: warehouse.id, items: [{ product_id: products[0].id, quantity: 1 }] });
  const first = worker('sync');
  await sleep(1500);
  check('worker applies the queued writes', first.code === 0 && first.data.failed === 0 && worker('status').data.pending === 0, JSON.stringify(first.data));

  const bySku = await search('products', `${tag.toLowerCase()}-p03`);
  check('KT23 exact SKU ranks first', bySku.data.items?.[0]?.id === products[2].id, `HTTP ${bySku.status} total=${bySku.data.total}`);
  const accented = await search('products', `Tai nghe ${tag}`, '&page=1&page_size=5');
  const page3 = await search('products', `Tai nghe ${tag}`, '&page=3&page_size=5');
  const page2 = await search('products', `Tai nghe ${tag}`, '&page=2&page_size=5');
  const ids = [accented, page2, page3].flatMap(r => r.data.items.map(x => x.id));
  check('KT23 Vietnamese name paginates without overlap', accented.data.total === 12 && ids.length === 12 && new Set(ids).size === 12, `total=${accented.data.total} unique=${new Set(ids).size}`);
  const folded = await search('customers', `nguyen thi anh ${tag}`);
  check('KT23 name without accents finds the customer', folded.data.items?.[0]?.id === customer.id, `total=${folded.data.total}`);
  for (const phone of [`09${digits}`, `+849${digits}`]) {
    const result = await search('customers', phone);
    check(`KT23 phone ${phone.slice(0, 3)}… finds the same customer`, result.data.items?.[0]?.id === customer.id, `total=${result.data.total}`);
  }
  const byCode = await search('orders', `${tag}-O1`);
  check('KT23 exact order code ranks first and opens the detail', byCode.data.items?.[0]?.id === order.id && (await bff(`orders/${order.id}`)).status === 200, `total=${byCode.data.total}`);
  const none = await search('products', `khongtontai${tag}zz`);
  check('KT23 unknown keyword is an explicit empty result', none.status === 200 && none.data.total === 0, `HTTP ${none.status} total=${none.data.total}`);
  for (const q of [`${tag}-P01`, `khongtontai${tag}zz`]) {
    const denied = await search('products', q, '', { token: nonstaff });
    check('nonstaff JWT gets no results or counts', denied.status === 403 && denied.data.total === undefined, `HTTP ${denied.status}`);
  }
  check('search key is read only', await esCall('data/sales-search/.search.key', 'POST', '/sales-products/_doc') === 403, 'write 403');
  check('worker key cannot read or drop indices', await esCall('data/sales-search/.worker.key', 'GET', '/sales-customers/_search') === 403
    && await esCall('data/sales-search/.worker.key', 'DELETE', '/sales-products') === 403, 'read/drop 403');

  run('docker', ['stop', esContainer]);
  const down = await search('products', tag);
  check('KT24 search reports a service error while Elasticsearch is down', down.status === 503 && down.data.error.code === 'SEARCH_UNAVAILABLE', `HTTP ${down.status} ${down.data.error?.code}`);
  const during = await post('orders', { request_key: randomUUID(), code: `${tag}-O3`, customer_id: customer.id, warehouse_id: warehouse.id, items: [{ product_id: products[0].id, quantity: 2 }] });
  const confirmed = await post(`orders/${during.id}/confirm`, { request_key: randomUUID() }, 200);
  check('KT24 order is created and confirmed while Elasticsearch is down', confirmed.status === 'CONFIRMED', confirmed.status);
  const failed = worker('sync', true);
  const recorded = worker('status').data;
  check('KT24 sync failure is recorded and events stay queued', failed.code === 1 && recorded.errors.ES_UNAVAILABLE > 0 && recorded.pending > 0, JSON.stringify(recorded.errors));

  // Changes while the cluster is down: rename, price change, and a removed draft.
  await bff(`products/${products[0].id}`, { method: 'PUT', body: { sku: products[0].sku, category_id: category.id, name: `Loa ${tag} đổi tên`, unit: 'cái', current_price: 150000 } });
  await bff(`orders/${spare.id}`, { method: 'DELETE', body: { request_key: randomUUID() } });
  run('docker', ['start', esContainer]);
  for (let i = 0; ; i += 1) {
    // Not the container health status: a container created without compose has no healthcheck.
    if (await esCall('data/sales-search/.search.key', 'GET', '/sales-products/_search').catch(() => 0) === 200) break;
    if (i > 120) throw new Error('Elasticsearch did not recover');
    await sleep(2000);
  }
  await sleep(15000); // first retry backoff
  const retried = worker('sync');
  await sleep(1500);
  const afterRetry = worker('status').data;
  check('KT24 queued changes are retried after recovery', retried.code === 0 && afterRetry.pending === 0, JSON.stringify(retried.data));

  const reload1 = worker('reload').data;
  const reload2 = worker('reload').data;
  const source = JSON.parse(psql("select json_build_object('products',(select count(*) from sales.products),'customers',(select count(*) from sales.customers),'orders',(select count(*) from sales.orders))"));
  const same = counts => ['products', 'customers', 'orders'].every(group => counts[group] === source[group]);
  check('KT25 reload twice matches the source without duplicates', same(reload1) && same(reload2), `${JSON.stringify(reload2)} source=${JSON.stringify(source)}`);
  worker('sync');
  await sleep(1500);
  const removed = await search('orders', `${tag}-O2`);
  check('KT25 removed draft is not searchable', !removed.data.items.some(x => x.id === spare.id), `total=${removed.data.total}`);
  const oldName = await search('orders', `Tai nghe ${tag}`);
  check('KT25 old orders keep their saved product name', oldName.data.items.some(x => x.id === order.id), `total=${oldName.data.total}`);
  const renamed = await search('products', `${tag}-P01`, `&warehouse_id=${warehouse.id}`);
  check('KT25 renamed product, price and stock come back current', renamed.data.items[0].current_price === 150000 && renamed.data.items[0].stock_quantity === 8,
    `price=${renamed.data.items[0].current_price} stock=${renamed.data.items[0].stock_quantity}`);

  await post(`orders/${during.id}/cancel`, { request_key: randomUUID() }, 200);
  console.log(`RESULT ${passed}/${passed} local search checks passed (KT23–KT25). Fixtures tagged ${tag} remain in the local database.`);
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${passed} passed; ${error.message}`);
  process.exitCode = 1;
} finally {
  run('docker', ['start', esContainer], { allowFailure: true });
  if (web?.pid) try { process.kill(-web.pid, 'SIGTERM'); } catch { /* Already exited. */ }
  if (accounts.length) psql(`delete from sales.staff where user_id in (${accounts.map(id => `'${id}'`).join(',')})`);
}
