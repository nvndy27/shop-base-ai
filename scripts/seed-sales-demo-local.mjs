// Midterm demo data for the LOCAL Supabase stack only. Every record is synthetic and prefixed DEMO.
// Run with Supabase local and the BFF (`pnpm dev`) already up: node scripts/seed-sales-demo-local.mjs
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const bff = 'http://127.0.0.1:3000/api/v1/sales';
const podman = spawnSync('podman', ['info', '--format', '{{.Host.RemoteSocket.Path}}'], { encoding: 'utf8' });
const runtime = podman.status === 0 ? 'podman' : 'docker';
if (runtime === 'podman') process.env.DOCKER_HOST ??= `unix://${podman.stdout.trim()}`;
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0) throw new Error(`${command} thất bại. Supabase local đã chạy chưa?`);
  return result.stdout;
};
const out = run('pnpm', ['dlx', 'supabase@3.1.0', 'status', '--output', 'json']);
const status = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(status.API_URL).hostname), 'Chỉ chạy trên Supabase local.');

const credentialFile = resolve(root, 'data/local-dev/demo-staff.json');
const saved = await readFile(credentialFile, 'utf8').then(JSON.parse, () => null);
const staff = saved ?? { email: 'demo-staff@example.invalid', password: `Demo-${randomBytes(9).toString('base64url')}` };
const authHeaders = { apikey: status.PUBLISHABLE_KEY, 'content-type': 'application/json' };
const auth = path => fetch(`${status.API_URL}/auth/v1/${path}`, { method: 'POST', headers: authHeaders, body: JSON.stringify(staff) }).then(r => r.json());
let session = await auth('token?grant_type=password');
// A saved credential file can outlive the account (database reset), so sign up whenever login fails.
if (!session.access_token) {
  await auth('signup');
  session = await auth('token?grant_type=password');
}
assert.ok(session.access_token, `Không đăng nhập được ${staff.email}; nếu mất ${credentialFile} hãy xóa tài khoản demo trên local rồi chạy lại.`);
await mkdir(resolve(root, 'data/local-dev'), { recursive: true });
await writeFile(credentialFile, `${JSON.stringify(staff, null, 2)}\n`, { mode: 0o600 });
assert.match(session.user.id, /^[0-9a-f-]{36}$/);
// Staff rights come from the database owner, never from the API or user metadata.
run(runtime, ['exec', 'supabase_db_shop-base-ai-local', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qc',
  `insert into sales.staff(user_id,role) values ('${session.user.id}','manager') on conflict (user_id) do nothing`]);

async function api(path, method = 'GET', body) {
  const response = await fetch(`${bff}/${path}`, {
    method,
    headers: { authorization: `Bearer ${session.access_token}`, origin: 'http://localhost:5175', ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data?.error?.message}`);
  return data;
}
async function ensure(resource, key, value, body) {
  for (let page = 1; ; page += 1) {
    const { items, total } = await api(`${resource}?page=${page}&page_size=100`);
    const found = items.find(item => item[key] === value);
    if (found) return found;
    if (page * 100 >= total || items.length === 0) return api(resource, 'POST', { [key]: value, ...body });
  }
}

const category = await ensure('categories', 'code', 'DEMO-GIADUNG', { name: 'Gia dụng (demo)', description: 'Dữ liệu giả cho buổi demo.' });
const warehouse = await ensure('warehouses', 'code', 'DEMO-KHO-HN', { name: 'Kho Hà Nội (demo)', address: '1 Đường Ví Dụ, Hà Nội' });
await ensure('customers', 'code', 'DEMO-KH01', { full_name: 'Khách Minh Họa', phone: '+84900000101', email: 'khach@example.invalid', address: '2 Đường Ví Dụ, Hà Nội' });
const products = [['DEMO-AM17', 'Ấm đun nước 1,7 lít (demo)', 455000, 12], ['DEMO-BINH05', 'Bình giữ nhiệt 500 ml (demo)', 199000, 30], ['DEMO-NOI24', 'Nồi inox 24 cm (demo)', 620000, 0]];
for (const [sku, name, current_price, stock] of products) {
  const product = await ensure('products', 'sku', sku, { category_id: category.id, name, description: null, unit: 'cái', current_price });
  const pair = { warehouse_id: warehouse.id, product_id: product.id };
  const allocation = await api('inventory', 'POST', pair);
  // Stock is received only when the pair is new, so rerunning never inflates it.
  if (allocation.created && stock) await api('inventory/movements', 'POST', { ...pair, movement_type: 'IN', quantity_delta: stock, reason: 'Nhập tồn ban đầu cho demo', request_key: randomUUID() });
  const row = (await api(`inventory?warehouse_id=${warehouse.id}&product_id=${product.id}&page=1&page_size=1`)).items[0];
  assert.ok(row && row.quantity >= 0);
  console.log(`${sku}: tồn ${row.quantity}`);
}
console.log(`Xong. Tài khoản staff demo: ${staff.email} (mật khẩu trong data/local-dev/demo-staff.json).`);
console.log('Đồng bộ tìm kiếm: pnpm sales:search sync');
