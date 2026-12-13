// KT23–KT25 against the HOSTED demo (Supabase shopbase-demo + Elastic Cloud Serverless).
// KT23 goes through the deployed BFF. KT24 cannot stop a Serverless cluster, so a local BFF and the
// worker are pointed at an unreachable Elasticsearch URL while the database stays hosted.
// Needs data/local-dev/demo-hosted.env and data/local-dev/es-hosted/worker.env (both git-ignored).
// Run: node --env-file=data/local-dev/demo-hosted.env scripts/verify-sales-search-hosted.mjs
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = 'https://shop-base-demo.vercel.app';
const supabase = 'https://baqjhcqgpoeutdtzgybe.supabase.co';
const deadEs = 'https://127.0.0.1:9';
const port = 3124;
const local = `http://127.0.0.1:${port}`;
const tag = `KTH${randomUUID().slice(0, 6).toUpperCase()}`;
const workerEnv = 'data/local-dev/es-hosted/worker.env';
let passed = 0;
let web;
let token;
const cleanup = [];

function check(name, ok, actual) {
  if (!ok) throw new Error(`${name}: ${actual}`);
  passed += 1;
  console.log(`PASS ${name}: ${actual}`);
}
const sleep = ms => new Promise(done => setTimeout(done, ms));
async function http(base, path, { method = 'GET', body, auth = true } = {}) {
  const response = await fetch(`${base}/api/v1/sales/${path}`, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${token}` } : {}), origin: base, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}
const api = (path, options) => http(site, path, options);
const search = (group, q, extra = '', base = site) => http(base, `search?group=${group}&q=${encodeURIComponent(q)}${extra}`);
function worker(command, env = {}) {
  const result = spawnSync(process.execPath, [`--env-file=${workerEnv}`, 'scripts/sales-search.mjs', command], {
    cwd: root, encoding: 'utf8', timeout: 300_000, env: { ...process.env, ...env },
  });
  const last = result.stdout.trim().split('\n').at(-1);
  return { code: result.status, data: last ? JSON.parse(last) : null };
}
async function created(path, body) {
  const r = await api(path, { method: 'POST', body });
  if (r.status !== 201) throw new Error(`POST ${path}: HTTP ${r.status} ${r.data?.error?.code}`);
  return r.data;
}
async function syncUntilEmpty() {
  for (let i = 0; i < 12; i += 1) {
    worker('sync');
    // Serverless makes new documents searchable after a refresh of a few seconds.
    if (worker('status').data.pending === 0) { await sleep(5000); return true; }
    await sleep(5000); // retry backoff after a failed attempt
  }
  return false;
}
async function esCount(index) {
  const env = Object.fromEntries(readFileSync(resolve(root, workerEnv), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const key = readFileSync(resolve(root, 'data/local-dev/es-hosted/.search.key'), 'utf8').trim();
  const r = await fetch(`${env.ELASTIC_SALES_URL}/${index}/_count`, { headers: { Authorization: `ApiKey ${key}` } });
  return (await r.json()).count;
}

async function main() {
  const login = await fetch(`${supabase}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: process.env.DEMO_PUBLISHABLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.DEMO_STAFF_EMAIL, password: process.env.DEMO_STAFF_PASSWORD }),
  }).then(r => r.json());
  token = login.access_token;
  if (!token) throw new Error('Demo staff login failed.');
  check('worker queue is empty before the run', worker('status').data.pending === 0, 'pending=0');

  const products = (await api('products?page=1&page_size=100')).data.items.filter(p => p.sku.startsWith('DEMO-') && p.is_active);
  const customer = (await api('customers?page=1&page_size=100')).data.items.find(c => c.code === 'DEMO-KH01');
  const warehouse = (await api('warehouses?page=1&page_size=100')).data.items.find(w => w.code === 'DEMO-KHO-HN');
  const kettle = products.find(p => p.sku === 'DEMO-AM17');
  if (products.length < 3 || !customer || !warehouse || !kettle) throw new Error('Hosted demo seed is missing.');

  // KT23 — through the deployed BFF.
  const bySku = await search('products', 'demo-noi24');
  check('KT23 exact SKU ranks first', bySku.data.items?.[0]?.sku === 'DEMO-NOI24', `HTTP ${bySku.status} total=${bySku.data.total}`);
  const accented = await search('products', 'Ấm đun nước');
  check('KT23 Vietnamese name finds the product', accented.data.items?.[0]?.id === kettle.id, `total=${accented.data.total}`);
  const folded = await search('products', 'am dun nuoc');
  check('KT23 name without accents finds the same product', folded.data.items?.[0]?.id === kettle.id, `total=${folded.data.total}`);
  const pages = [];
  for (let page = 1; page <= 3; page += 1) pages.push(await search('products', 'demo', `&page=${page}&page_size=1`));
  const ids = pages.flatMap(r => r.data.items.map(x => x.id));
  check('KT23 three pages of one result each, no overlap', pages[0].data.total === 3 && ids.length === 3 && new Set(ids).size === 3, `total=${pages[0].data.total} unique=${new Set(ids).size}`);
  const local9 = `0${customer.phone.slice(3)}`;
  for (const phone of [local9, customer.phone]) {
    const r = await search('customers', phone);
    check(`KT23 phone ${phone.startsWith('+') ? '+84' : '0'} form finds the customer`, r.data.items?.[0]?.id === customer.id, `total=${r.data.total}`);
  }
  const order = await created('orders', { request_key: randomUUID(), code: `${tag}-A`, customer_id: customer.id, warehouse_id: warehouse.id, items: [{ product_id: kettle.id, quantity: 1 }] });
  cleanup.push(order.id);
  check('worker indexes the new draft', await syncUntilEmpty(), 'pending=0');
  const byCode = await search('orders', `${tag}-A`);
  check('KT23 exact order code ranks first and opens the detail', byCode.data.items?.[0]?.id === order.id && (await api(`orders/${order.id}`)).status === 200, `total=${byCode.data.total}`);
  const none = await search('products', `khongtontai${tag}`);
  check('KT23 unknown keyword is an explicit empty result', none.status === 200 && none.data.total === 0, `HTTP ${none.status} total=${none.data.total}`);
  const anon = await http(site, 'search?group=products&q=demo', { auth: false });
  check('search without a login is refused', anon.status === 401, `HTTP ${anon.status}`);

  // KT24 — Elasticsearch unreachable; the database is still the hosted one.
  web = spawn('pnpm', ['--filter', '@shop/web', 'exec', 'next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, detached: true, stdio: 'ignore',
    env: { ...process.env, SUPABASE_URL: supabase, SUPABASE_PUBLISHABLE_KEY: process.env.DEMO_PUBLISHABLE_KEY, APP_ORIGIN: local,
      ELASTIC_SALES_URL: deadEs, ELASTIC_SALES_SEARCH_KEY_FILE: resolve(root, 'data/local-dev/es-hosted/.search.key') },
  });
  for (let i = 0; (await fetch(`${local}/api/v1/sales/categories`).catch(() => null))?.status !== 401; i += 1) {
    if (i > 120) throw new Error('Local BFF did not start.');
    await sleep(500);
  }
  const down = await search('products', 'demo', '', local);
  check('KT24 search reports a service error, not an empty result', down.status === 503 && down.data.error?.code === 'SEARCH_UNAVAILABLE', `HTTP ${down.status} ${down.data.error?.code}`);
  const saved = await http(local, 'orders', { method: 'POST', body: { request_key: randomUUID(), code: `${tag}-B`, customer_id: customer.id, warehouse_id: warehouse.id, items: [{ product_id: kettle.id, quantity: 1 }] } });
  if (saved.status !== 201) throw new Error(`KT24 order create during the outage failed: HTTP ${saved.status}`);
  const during = saved.data;
  cleanup.push(during.id);
  const confirmed = await http(local, `orders/${during.id}/confirm`, { method: 'POST', body: { request_key: randomUUID() } });
  check('KT24 order is created and confirmed in the database during the outage', confirmed.status === 200 && confirmed.data.status === 'CONFIRMED', `HTTP ${confirmed.status} ${confirmed.data.status}`);
  const failed = worker('sync', { ELASTIC_SALES_URL: deadEs });
  const recorded = worker('status').data;
  check('KT24 sync failure is recorded and the events stay queued', failed.code !== 0 && Object.values(recorded.errors).some(n => n > 0) && recorded.pending > 0, JSON.stringify(recorded));
  check('KT24 queued events are retried once Elasticsearch is reachable', await syncUntilEmpty(), 'pending=0');
  const found = await search('orders', `${tag}-B`);
  check('KT24 the order saved during the outage is searchable afterwards', found.data.items?.[0]?.id === during.id, `status=${found.data.items?.[0]?.status}`);

  // KT25 (sync part) — add, edit and delete, then the index matches the database.
  const temp = await created('customers', { code: `${tag}-KH`, full_name: `Khách thử ${tag}`, phone: `+849${String(Date.now()).slice(-8)}`, email: '', address: 'Địa chỉ giả' });
  await api(`customers/${temp.id}`, { method: 'PUT', body: { code: temp.code, full_name: `Khách đã sửa ${tag}`, phone: temp.phone, email: '', address: 'Địa chỉ giả' } });
  await syncUntilEmpty();
  check('KT25 edited customer is found by the new name', (await search('customers', `Khách đã sửa ${tag}`)).data.items?.[0]?.id === temp.id, 'found');
  await api(`customers/${temp.id}`, { method: 'DELETE' });
  await http(site, `orders/${order.id}`, { method: 'DELETE', body: { request_key: randomUUID() } });
  cleanup.splice(cleanup.indexOf(order.id), 1);
  await syncUntilEmpty();
  check('KT25 deleted customer and draft are gone from the index',
    !(await search('customers', tag)).data.items.some(x => x.id === temp.id) && !(await search('orders', `${tag}-A`)).data.items.some(x => x.id === order.id), 'not found');
  const totals = {};
  for (const group of ['products', 'customers', 'orders']) totals[group] = (await api(`${group}?page=1&page_size=1`)).data.total;
  const indexed = { products: await esCount('sales-products'), customers: await esCount('sales-customers'), orders: await esCount('sales-orders') };
  check('KT25 index counts match the database, no duplicates', ['products', 'customers', 'orders'].every(g => totals[g] === indexed[g]),
    `db=${JSON.stringify(totals)} index=${JSON.stringify(indexed)}`);
  const kept = (await search('orders', `${tag}-B`)).data.items?.[0];
  check('KT25 confirmed order keeps its history in the index', kept?.id === during.id, `status=${kept?.status}`);

  console.log(`RESULT ${passed}/${passed} hosted search checks passed. Reload (KT25 second half) not run here.`);
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${passed} passed; ${error.message}`);
  process.exitCode = 1;
} finally {
  if (web?.pid) try { process.kill(-web.pid, 'SIGTERM'); } catch { /* Already exited. */ }
  // Return the demo stock: cancel what was confirmed, delete leftover drafts.
  for (const id of cleanup) {
    const o = (await api(`orders/${id}`)).data;
    if (o?.status === 'CONFIRMED') await api(`orders/${id}/cancel`, { method: 'POST', body: { request_key: randomUUID() } });
    if (o?.status === 'DRAFT') await api(`orders/${id}`, { method: 'DELETE', body: { request_key: randomUUID() } });
  }
  if (cleanup.length) worker('sync');
}
