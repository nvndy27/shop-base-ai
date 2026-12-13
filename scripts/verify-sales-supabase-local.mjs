import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tag = randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
const prefix = `sales-local-${tag.toLowerCase()}`;
const accounts = [];
const results = [];
let apiUrl;
let restUrl;
let publishableKey;
let containerRuntime;
let dockerHost;
let dbContainer;
let webProcess;
let appOrigin;
let fixture = {};
let faultTrigger;
let faultFunction;

function check(name, condition, actual) {
  if (!condition) throw new Error(`${name}: ${actual}`);
  results.push(name);
  console.log(`PASS ${name}: ${actual}`);
}

function getLocalStatus() {
  configureContainerRuntime();
  const result = spawnSync("pnpm", ["dlx", "supabase@3.1.0", "status", "--output", "json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...(dockerHost ? { DOCKER_HOST: dockerHost } : {}) },
    timeout: 120_000,
  });
  if (result.status !== 0) throw new Error("Supabase local stack is unavailable; start it with Supabase CLI v3 first.");
  let status;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    throw new Error("Supabase CLI did not return machine-readable local status.");
  }
  const parsed = new URL(status.API_URL ?? "");
  if (!(["127.0.0.1", "localhost"].includes(parsed.hostname))) {
    throw new Error("Refusing to use a non-local Supabase endpoint.");
  }
  if (!status.REST_URL || !status.PUBLISHABLE_KEY) {
    throw new Error("Local Supabase status is missing REST URL or publishable key.");
  }
  apiUrl = status.API_URL;
  restUrl = status.REST_URL;
  publishableKey = status.PUBLISHABLE_KEY;

  const config = readFileSync(resolve(root, "supabase/config.toml"), "utf8");
  const projectId = config.match(/^project_id\s*=\s*"([a-z0-9-]+)"/m)?.[1];
  if (!projectId) throw new Error("Cannot determine the local Supabase project id.");
  dbContainer = `supabase_db_${projectId}`;
}

function configureContainerRuntime() {
  const requested = process.env.SUPABASE_CONTAINER_RUNTIME;
  const candidates = requested ? [requested] : ["podman", "docker"];
  for (const candidate of candidates) {
    if (candidate !== "podman" && candidate !== "docker") {
      throw new Error("SUPABASE_CONTAINER_RUNTIME must be podman or docker.");
    }
    const args = candidate === "podman"
      ? ["info", "--format", "{{.Host.RemoteSocket.Path}}"]
      : ["info", "--format", "{{.ServerVersion}}"];
    const result = spawnSync(candidate, args, { cwd: root, encoding: "utf8", timeout: 10_000 });
    if (result.status !== 0) continue;
    containerRuntime = candidate;
    if (candidate === "podman") {
      const socketPath = result.stdout.trim();
      if (!socketPath.startsWith("/")) throw new Error("Podman did not report a local API socket.");
      dockerHost = process.env.DOCKER_HOST ?? `unix://${socketPath}`;
    } else {
      dockerHost = process.env.DOCKER_HOST;
    }
    return;
  }
  throw new Error("A running local Podman or Docker runtime is required.");
}

async function requestJson(url, { method = "GET", token, body, headers = {} } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      apikey: publishableKey,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* Report only status and safe error code. */ }
  return { response, data };
}

function errorCode(data) {
  return data?.error?.code ?? data?.code ?? data?.error_code ?? null;
}

async function authRequest(path, body, token) {
  return requestJson(`${apiUrl}/auth/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    token,
    body,
  });
}

async function bff(path, { method = "GET", token, body, origin = appOrigin } = {}) {
  return requestJson(`${appOrigin}/api/v1/sales/${path}`, {
    method,
    token,
    body,
    headers: origin ? { origin } : {},
  });
}

async function postgrestRpc(name, token, input) {
  return requestJson(`${restUrl}/rpc/${name}`, {
    method: "POST",
    token,
    body: { p_input: input },
  });
}

function psql(sql, allowFailure = false) {
  const result = spawnSync(containerRuntime, [
    "exec", dbContainer, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
    "-U", "postgres", "-d", "postgres", "-c", sql,
  ], { cwd: root, encoding: "utf8", timeout: 30_000 });
  if (!allowFailure && result.status !== 0) throw new Error("Local PostgreSQL fixture operation failed.");
  return result;
}

function idListSql(ids) {
  if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Invalid local Auth user id.");
  return ids.map((id) => `'${id}'::uuid`).join(",");
}

async function createAccount(name, role, active = true, metadata = {}) {
  const email = `${prefix}-${name}@example.invalid`;
  const password = `Local-${randomUUID()}`;
  const signup = await authRequest("/signup", { email, password, data: metadata });
  const userId = signup.data?.user?.id ?? signup.data?.id;
  if (!signup.response.ok || !userId) {
    throw new Error(`Supabase Auth signup failed for ${name}: HTTP ${signup.response.status}, ${errorCode(signup.data) ?? "no user id"}.`);
  }
  const account = { name, role, active, email, password, id: userId, token: "" };
  accounts.push(account);

  const login = await authRequest("/token?grant_type=password", { email, password });
  account.token = login.data?.access_token ?? "";
  if (!login.response.ok || !account.token || login.data?.user?.id !== userId) {
    throw new Error(`Supabase Auth password login failed for ${name}: HTTP ${login.response.status}, ${errorCode(login.data) ?? "no access token"}.`);
  }
  const verified = await authRequest("/user", undefined, account.token);
  check(`Auth signup/password JWT ${name}`, verified.response.ok && verified.data?.id === userId,
    `GET /auth/v1/user HTTP ${verified.response.status}`);
  return account;
}

async function reservePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Cannot reserve a local port."));
      const { port } = address;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}

async function startWeb() {
  const port = await reservePort();
  appOrigin = `http://127.0.0.1:${port}`;
  webProcess = spawn("pnpm", ["--filter", "@shop/web", "exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      SUPABASE_URL: apiUrl,
      SUPABASE_PUBLISHABLE_KEY: publishableKey,
      APP_ORIGIN: appOrigin,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (webProcess.exitCode !== null) throw new Error("Next.js local BFF exited before becoming ready.");
    try {
      const response = await fetch(`${appOrigin}/api/v1/sales/categories`);
      if (response.status === 401) return;
    } catch { /* Continue while Next.js compiles the local route. */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  throw new Error("Next.js local BFF did not become ready within 60 seconds.");
}

async function stopWeb() {
  if (!webProcess?.pid) return;
  try { process.kill(-webProcess.pid, "SIGTERM"); } catch { /* Already exited. */ }
  await Promise.race([
    new Promise((resolveExit) => webProcess.once("exit", resolveExit)),
    new Promise((resolveDelay) => setTimeout(resolveDelay, 3000)),
  ]);
}

function insertStaffRows(rows) {
  const values = rows.map((account) => `('${account.id}'::uuid,'${account.role}',${account.active})`).join(",");
  psql(`insert into sales.staff(user_id,role,is_active) values ${values};`);
}

function rlsCount(userId) {
  const claims = JSON.stringify({ sub: userId, role: "authenticated" }).replaceAll("'", "''");
  const result = psql(`begin; set local role authenticated; select set_config('request.jwt.claims','${claims}',true); select count(*) from sales.categories; rollback;`);
  const count = Number(result.stdout.trim().split(/\r?\n/).at(-1));
  if (!Number.isInteger(count)) throw new Error("Could not read PostgreSQL RLS result.");
  return count;
}

function directInsertDenied(userId, sql) {
  const claims = JSON.stringify({ sub: userId, role: "authenticated" }).replaceAll("'", "''");
  const result = psql(`begin; set local role authenticated; select set_config('request.jwt.claims','${claims}',true); ${sql}; rollback;`, true);
  return result.status !== 0 && result.stderr.includes("42501");
}

function addFaultTrigger(requestKey) {
  faultTrigger = `local_verify_${tag.toLowerCase()}`;
  faultFunction = `${faultTrigger}_fn`;
  psql(`create function sales.${faultFunction}() returns trigger language plpgsql as $$ begin if new.request_key = '${requestKey}'::uuid then raise exception using errcode='P0001', message='LOCAL_VERIFY_LEDGER_FAILURE'; end if; return new; end $$; create trigger ${faultTrigger} before insert on sales.stock_movements for each row execute function sales.${faultFunction}();`);
}

function removeFaultTrigger() {
  if (!faultTrigger || !faultFunction) return;
  psql(`drop trigger if exists ${faultTrigger} on sales.stock_movements; drop function if exists sales.${faultFunction}();`);
  faultTrigger = undefined;
  faultFunction = undefined;
}

async function markFixtureInactive(managerToken) {
  if (fixture.inventory) {
    const current = await bff(`inventory?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: managerToken });
    const quantity = current.data?.items?.[0]?.quantity;
    if (Number.isInteger(quantity) && quantity > 0) {
      const emptied = await bff("inventory/movements", {
        method: "POST", token: managerToken,
        body: {
          warehouse_id: fixture.warehouseId,
          product_id: fixture.productId,
          movement_type: "OUT",
          quantity_delta: -quantity,
          reason: `LOCAL_VERIFY_CLEANUP_${tag}`,
          request_key: randomUUID(),
        },
      });
      if (!emptied.response.ok) {
        process.exitCode = 1;
        console.error("CLEANUP inventory could not be returned to zero.");
      }
    }
  }
  for (const [resource, id] of [
    ["products", fixture.productId], ["categories", fixture.categoryId], ["warehouses", fixture.warehouseId],
  ]) {
    if (!id) continue;
    const result = await bff(`${resource}/${id}/active`, {
      method: "PATCH", token: managerToken, body: { is_active: false },
    });
    if (!result.response.ok) {
      process.exitCode = 1;
      console.error(`CLEANUP could not deactivate synthetic ${resource} fixture.`);
    }
  }
  if (fixture.customerId) {
    // Orders keep a RESTRICT reference, so a customer with history is deactivated instead.
    const result = fixture.orders
      ? await bff(`customers/${fixture.customerId}/active`, { method: "PATCH", token: managerToken, body: { is_active: false } })
      : await bff(`customers/${fixture.customerId}`, { method: "DELETE", token: managerToken });
    if (!result.response.ok) {
      process.exitCode = 1;
      console.error("CLEANUP could not delete synthetic customer fixture.");
    }
  }
}

async function verifyInputRules({ manager, sales }) {
  const expect = (name, r, status, code) => check(name,
    r.response.status === status && (!code || r.data?.error?.code === code),
    `HTTP ${r.response.status} ${r.data?.error?.code ?? ""}`);
  for (const bad of ["BAD CODE", "BAD/CODE", "X".repeat(21)]) {
    expect(`KT02 rejects category code ${JSON.stringify(bad)}`, await bff("categories", {
      method: "POST", token: manager.token, body: { code: bad, name: "Invalid code" } }), 422, "VALIDATION_ERROR");
  }
  expect("KT02 rejects SKU longer than 40 chars", await bff("products", {
    method: "POST", token: manager.token, body: { sku: "S".repeat(41), category_id: fixture.categoryId, name: "Invalid sku", unit: "each", current_price: 1000 } }), 422, "VALIDATION_ERROR");
  const raceCode = `RACE${tag}`;
  const race = await Promise.all([1, 2].map(() => bff("categories", {
    method: "POST", token: manager.token, body: { code: raceCode, name: `Race ${raceCode}` } })));
  const raceStatus = race.map((r) => r.response.status).sort();
  check("KT02 concurrent same-code create: one 201, one 409 DUPLICATE",
    raceStatus[0] === 201 && raceStatus[1] === 409 && race.some((r) => r.data?.error?.code === "DUPLICATE"), raceStatus.join(","));
  const raceWinner = race.find((r) => r.response.status === 201);
  expect("KT02 cleanup deletes the race category", await bff(`categories/${raceWinner.data.id}`, { method: "DELETE", token: manager.token }), 200);
  const digits = String(Math.floor(Math.random() * 90000000) + 10000000);
  const body = { code: `KP${tag}`, full_name: "Phone Fixture", phone: `09${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`, email: "", address: "Local test fixture" };
  const first = await bff("customers", { method: "POST", token: sales.token, body });
  check("KT03 local-format phone is stored as +84", first.response.status === 201 && first.data?.phone === `+849${digits}`, `HTTP ${first.response.status}`);
  const create = (patch) => bff("customers", { method: "POST", token: sales.token, body: { ...body, code: `KT${tag}`, ...patch } });
  expect("KT03 same phone in +84 format is a duplicate", await create({ phone: `+84 9${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}` }), 409, "DUPLICATE");
  const kept = await bff(`customers/${first.data.id}`, { method: "PUT", token: sales.token, body });
  check("KT03 update keeping own phone succeeds", kept.response.ok && kept.data?.phone === first.data.phone, `HTTP ${kept.response.status}`);
  for (const [label, phone] of [["letters", "09123abc78"], ["too short", "091234567"], ["foreign country code", "+85912345678"]]) {
    expect(`KT04 rejects phone with ${label}`, await create({ phone }), 422, "VALIDATION_ERROR");
  }
  expect("KT05 rejects blank name", await create({ full_name: "   " }), 422, "VALIDATION_ERROR");
  expect("KT05 rejects malformed email", await create({ email: "not-an-email" }), 422, "VALIDATION_ERROR");
  // Reuses the code of every rejected request above, so success also proves none of them was saved.
  const valid = await create({ phone: `+848${digits}`, full_name: "  Nguye\u0302\u0303n   Va\u0306n  A ", email: "" });
  check("KT05 stores NFC name with single spaces and NULL email",
    valid.response.status === 201 && valid.data?.full_name === "Nguyễn Văn A" && valid.data?.email === null,
    `HTTP ${valid.response.status}`);
  expect("KT03 cleanup deletes the phone fixture", await bff(`customers/${first.data.id}`, { method: "DELETE", token: manager.token }), 200);
  expect("KT05 cleanup deletes the extra customer", await bff(`customers/${valid.data.id}`, { method: "DELETE", token: manager.token }), 200);
}

async function verifyOrders({ manager, sales, warehouse, unstaffed }) {
  const stock = async () => (await bff(`inventory?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: manager.token })).data?.items?.[0]?.quantity;
  await bff("inventory/movements", { method: "POST", token: warehouse.token, body: {
    warehouse_id: fixture.warehouseId, product_id: fixture.productId, movement_type: "IN", quantity_delta: 3,
    reason: `LOCAL_VERIFY_ORDER_${tag}`, request_key: randomUUID() } });
  const draft = (code, quantity) => ({ request_key: randomUUID(), code: `${code}${tag}`, customer_id: fixture.customerId,
    warehouse_id: fixture.warehouseId, items: [{ product_id: fixture.productId, quantity }] });
  const command = (id, action, token = sales.token, request_key = randomUUID()) =>
    bff(`orders/${id}/${action}`, { method: "POST", token, body: { request_key } });
  const expectStatus = (name, response, status, code = null) => check(name,
    response.response.status === status && (!code || response.data?.error?.code === code),
    `HTTP ${response.response.status} ${response.data?.error?.code ?? response.data?.status ?? ""}`);

  expectStatus("Warehouse role cannot create orders", await bff("orders", { method: "POST", token: warehouse.token, body: draft("OW", 1) }), 403);
  expectStatus("Nonstaff cannot list orders", await bff("orders", { token: unstaffed.token }), 403);
  const first = await bff("orders", { method: "POST", token: sales.token, body: draft("OA", 2) });
  fixture.orders = true;
  check("KT07 (phần nháp) sales creates a draft with server total and no stock change",
    first.response.status === 201 && first.data?.total === "24000" && await stock() === 3, `HTTP ${first.response.status} total=${first.data?.total}`);
  expectStatus("Warehouse role reads an order", await bff(`orders/${first.data.id}`, { token: warehouse.token }), 200);
  const confirmKey = randomUUID();
  expectStatus("KT09 (một kho) confirm", await command(first.data.id, "confirm", sales.token, confirmKey), 200);
  await command(first.data.id, "confirm", sales.token, confirmKey);
  check("KT11 (gửi lại tuần tự) confirm retry deducts stock once", await stock() === 1, `quantity=${await stock()}`);
  expectStatus("KT15 confirmed order content is locked", await bff(`orders/${first.data.id}`, { method: "PUT", token: sales.token,
    body: { request_key: randomUUID(), note: "x" } }), 409, "ORDER_LOCKED");
  const ledger = async () => (await bff(`inventory/movements?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: manager.token })).data?.total;
  const afterConfirm = await ledger();
  await command(first.data.id, "confirm");
  check("KT11 confirm resent with a new key adds no stock or ledger change", await stock() === 1 && await ledger() === afterConfirm, `quantity=${await stock()} ledger=${await ledger()}`);
  const racing = await bff("orders", { method: "POST", token: sales.token, body: draft("OR", 1) });
  const racingBefore = await ledger();
  const racers = await Promise.all([1, 2].map(() => command(racing.data.id, "confirm")));
  check("KT11 concurrent confirm: both succeed, stock debited once, one SALE",
    racers.every((r) => r.response.status === 200) && await stock() === 0 && await ledger() === racingBefore + 1,
    `statuses=${racers.map((r) => r.response.status)} quantity=${await stock()} ledger=${await ledger()}`);
  await command(racing.data.id, "cancel");
  expectStatus("KT15 confirmed order rejects line, warehouse and customer edits", await bff(`orders/${first.data.id}`, { method: "PUT", token: sales.token,
    body: { request_key: randomUUID(), warehouse_id: fixture.warehouseId, customer_id: fixture.customerId, items: [{ product_id: fixture.productId, quantity: 1 }] } }), 409, "ORDER_LOCKED");
  expectStatus("KT15 confirmed order rejects price refresh", await command(first.data.id, "refresh-prices"), 409, "ORDER_LOCKED");
  const second = await bff("orders", { method: "POST", token: sales.token, body: draft("OB", 2) });
  expectStatus("KT10 (một dòng) insufficient stock blocks confirm", await command(second.data.id, "confirm"), 409, "INSUFFICIENT_STOCK");
  expectStatus("KT13 cancel confirmed order", await command(first.data.id, "cancel"), 200);
  check("KT13 cancel restores stock", await stock() === 3, `quantity=${await stock()}`);
  const afterCancel = await ledger();
  const cancelled = await command(first.data.id, "cancel");
  check("KT13 repeated cancel restores stock only once", cancelled.response.status === 200 && await stock() === 3 && await ledger() === afterCancel,
    `HTTP ${cancelled.response.status} quantity=${await stock()} ledger=${await ledger()}`);
  check("KT13 keeps confirmed_at and sets cancelled_at", Boolean(cancelled.data?.confirmed_at) && Boolean(cancelled.data?.cancelled_at),
    `confirmed_at=${cancelled.data?.confirmed_at} cancelled_at=${cancelled.data?.cancelled_at}`);
  await command(second.data.id, "confirm");
  const completed = await command(second.data.id, "complete");
  expectStatus("Complete confirmed order", completed, 200);
  check("KT15 completed_at is not before confirmed_at", Date.parse(completed.data?.completed_at) >= Date.parse(completed.data?.confirmed_at),
    `confirmed_at=${completed.data?.confirmed_at} completed_at=${completed.data?.completed_at}`);
  const beforeResend = await ledger();
  const resent = await command(second.data.id, "complete");
  check("KT15 complete resent changes neither stock nor ledger", resent.response.status === 200 && await stock() === 1 && await ledger() === beforeResend,
    `HTTP ${resent.response.status} quantity=${await stock()} ledger=${await ledger()}`);
  expectStatus("KT15 completed order cannot be cancelled", await command(second.data.id, "cancel"), 409, "INVALID_TRANSITION");
  check("Completion does not deduct again", await stock() === 1, `quantity=${await stock()}`);
  const third = await bff("orders", { method: "POST", token: sales.token, body: draft("OC", 1) });
  expectStatus("Delete draft order", await bff(`orders/${third.data.id}`, { method: "DELETE", token: sales.token, body: { request_key: randomUUID() } }), 200);
  expectStatus("Deleted order is 404", await bff(`orders/${third.data.id}`, { token: sales.token }), 404, "NOT_FOUND");
}

// KT01, KT02, KT06–KT22, KT26–KT28 through the BFF with real JWTs. Stock and ledger are read
// straight from PostgreSQL so every assertion sees committed state.
async function verifyOrderCases({ manager, sales, warehouse }) {
  const sqlRows = (q) => psql(q).stdout.trim().split(/\r?\n/).filter(Boolean);
  const sqlOne = (q) => sqlRows(q).at(-1);
  const uuid = (id) => { if (!/^[0-9a-f-]{36}$/i.test(id ?? "")) throw new Error("Unexpected id from BFF."); return `'${id}'::uuid`; };
  const expect = (name, r, status, code) => check(name,
    r.response.status === status && (!code || r.data?.error?.code === code),
    `HTTP ${r.response.status} ${r.data?.error?.code ?? r.data?.status ?? ""}`);
  let n = 0;
  const code = (p) => `${p}${++n}${tag}`;
  const made = { products: [], customers: [] };
  const post = (path, token, body) => bff(path, { method: "POST", token, body });
  const put = (path, token, body) => bff(path, { method: "PUT", token, body });

  const category = (await post("categories", manager.token, { code: code("KC"), name: "KT order cases" })).data;
  const product = async (price) => {
    const r = await post("products", manager.token, { sku: code("KP"), category_id: category.id, name: `KT product ${n}`, unit: "cái", current_price: price });
    made.products.push(r.data.id); return r.data;
  };
  const customer = async (name) => {
    const r = await post("customers", sales.token, { code: code("KU"), full_name: name, phone: `+849${String(10000000 + Math.floor(Math.random() * 89999999))}`, email: "", address: `${name} address` });
    made.customers.push(r.data.id); return r.data;
  };
  const warehouseRow = async () => (await post("warehouses", manager.token, { code: code("KW"), name: `KT warehouse ${n}`, address: "Local test fixture" })).data;
  const stockIn = async (w, p, quantity, request_key = randomUUID()) => {
    await post("inventory", warehouse.token, { warehouse_id: w.id, product_id: p.id });
    const r = await post("inventory/movements", warehouse.token, { warehouse_id: w.id, product_id: p.id, movement_type: "IN", quantity_delta: quantity, reason: `KT stock ${tag}`, request_key });
    if (r.response.status !== 200) throw new Error(`stock IN failed: HTTP ${r.response.status}`);
    return request_key;
  };
  const stock = (w, p) => Number(sqlOne(`select quantity from sales.inventory where warehouse_id=${uuid(w.id)} and product_id=${uuid(p.id)}`));
  const ledger = (orderId) => sqlRows(`select movement_type||':'||product_id||':'||quantity_delta||':'||request_key from sales.stock_movements where order_id=${uuid(orderId)} order by occurred_at, movement_type`);
  const draft = (w, c, items, extra = {}) => post("orders", sales.token, { request_key: randomUUID(), code: code("KO"), customer_id: c.id, warehouse_id: w.id, items, ...extra });
  const command = (order, action, key = randomUUID()) => post(`orders/${order.id}/${action}`, sales.token, { request_key: key });
  const get = async (order) => (await bff(`orders/${order.id}`, { token: sales.token })).data;

  const k1 = await warehouseRow(); const k2 = await warehouseRow();
  const a = await product(100000); const b = await product(250000);
  const x = await customer("Khach X"); const y = await customer("Khach Y");

  // KT02: simultaneous creates with one code store one row; the loser gets a clear duplicate error.
  const raceCode = code("KR");
  for (const [path, column, token, body] of [
    ["categories", "code", manager.token, () => ({ code: raceCode, name: "KT race" })],
    ["products", "sku", manager.token, () => ({ sku: raceCode, category_id: category.id, name: "KT race", unit: "cái", current_price: 1000 })],
    ["warehouses", "code", manager.token, () => ({ code: raceCode, name: "KT race", address: "Local test fixture" })],
    // Different phones, so only the code can collide.
    ["customers", "code", sales.token, (i) => ({ code: raceCode, full_name: "KT race", phone: `+847${i}${String(Date.now()).slice(-7)}`, email: "", address: "Local test fixture" })],
  ]) {
    const pair = await Promise.all([1, 2].map((i) => post(path, token, body(i))));
    const statuses = pair.map((r) => r.response.status).sort();
    const loser = pair.find((r) => r.response.status !== 201);
    const rows = sqlOne(`select count(*) from sales.${path} where ${column}='${raceCode}'`);
    for (const r of pair) if (r.response.status === 201 && made[path]) made[path].push(r.data.id);
    check(`KT02 two simultaneous ${path} creates with one code store one row`,
      statuses.join() === "201,409" && loser?.data?.error?.code === "DUPLICATE" && rows === "1", `HTTP ${statuses.join("/")} ${loser?.data?.error?.code} rows=${rows}`);
  }
  for (const [length, status] of [[40, 201], [41, 422]]) {
    const r = await post("products", manager.token, { sku: code("KL").padEnd(length, "X"), category_id: category.id, name: "KT sku length", unit: "cái", current_price: 1000 });
    if (r.response.status === 201) made.products.push(r.data.id);
    expect(`KT02 SKU of ${length} characters`, r, status);
  }

  // KT06: invalid quantity and price are refused before anything is stored.
  await stockIn(k1, a, 10);
  for (const quantity of [0, -1, 1.5]) {
    const orderCode = code("KO");
    const r = await post("orders", sales.token, { request_key: randomUUID(), code: orderCode, customer_id: x.id, warehouse_id: k1.id, items: [{ product_id: a.id, quantity }] });
    check(`KT06 rejects order quantity ${quantity} and stores nothing`, r.response.status === 422 &&
      sqlOne(`select count(*) from sales.orders where code='${orderCode}'`) === "0", `HTTP ${r.response.status}`);
  }
  for (const price of [-1, 1.5, 100000000000000]) {
    expect(`KT06 rejects product price ${price}`, await post("products", manager.token, { sku: code("KB"), category_id: category.id, name: "Bad price", unit: "cái", current_price: price }), 422, "VALIDATION_ERROR");
  }

  // KT07: draft keeps no stock, a repeated product is refused, the line becomes 4.
  const o7 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }])).data;
  expect("KT07 refuses the same product twice in one order", await put(`orders/${o7.id}`, sales.token, { request_key: randomUUID(), items: [{ product_id: a.id, quantity: 3 }, { product_id: a.id, quantity: 1 }] }), 422, "VALIDATION_ERROR");
  await put(`orders/${o7.id}`, sales.token, { request_key: randomUUID(), items: [{ product_id: a.id, quantity: 4 }] });
  const d7 = await get(o7);
  check("KT07 draft has one line A=4, stock stays 10, no SALE", d7.items.length === 1 && d7.items[0].quantity === 4 && stock(k1, a) === 10 && ledger(o7.id).length === 0,
    `lines=${d7.items.length} qty=${d7.items[0]?.quantity} stock=${stock(k1, a)}`);

  // KT08: an order can never be saved without lines.
  expect("KT08 refuses a new order without lines", await draft(k1, x, []), 422, "VALIDATION_ERROR");
  expect("KT08 refuses removing the last line", await put(`orders/${o7.id}`, sales.token, { request_key: randomUUID(), items: [] }), 422, "VALIDATION_ERROR");
  check("KT08 saved draft still has its line", (await get(o7)).items.length === 1, "lines=1");

  // KT12: cancelling a draft touches no stock.
  expect("KT12 cancel draft", await command(o7, "cancel"), 200);
  const d12 = await get(o7);
  check("KT12 cancelled draft: cancelled_at set, confirmed_at empty, stock 10, no ledger",
    d12.status === "CANCELLED" && d12.cancelled_at && !d12.confirmed_at && stock(k1, a) === 10 && ledger(o7.id).length === 0, `status=${d12.status}`);

  // KT09: confirm deducts only from the order's warehouse.
  await stockIn(k2, a, 20);
  const o9 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }])).data;
  expect("KT09 confirm at K1", await command(o9, "confirm"), 200);
  const d9 = await get(o9); const l9 = ledger(o9.id);
  check("KT09 K1=7, K2=20, one SALE -3 at K1, confirmed_at set",
    d9.status === "CONFIRMED" && d9.confirmed_at && stock(k1, a) === 7 && stock(k2, a) === 20 && l9.length === 1 && l9[0].startsWith(`SALE:${a.id}:-3`),
    `K1=${stock(k1, a)} K2=${stock(k2, a)} ledger=${l9.length}`);

  // KT13: cancelling a confirmed order returns stock exactly once.
  expect("KT13 cancel confirmed order", await command(o9, "cancel"), 200);
  await command(o9, "cancel");
  const d13 = await get(o9); const l13 = ledger(o9.id);
  check("KT13 stock back to 10 once, one CANCEL +3, confirmed_at kept",
    stock(k1, a) === 10 && l13.filter((r) => r.startsWith("CANCEL")).length === 1 && l13.some((r) => r.startsWith(`CANCEL:${a.id}:3`)) && d13.confirmed_at && d13.cancelled_at,
    `stock=${stock(k1, a)} ledger=${l13.join(",").replace(/:[0-9a-f-]{36}/g, "")}`);

  const o13 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }])).data;
  await command(o13, "confirm");
  const cancels = await Promise.all([command(o13, "cancel"), command(o13, "cancel")]);
  await command(o13, "cancel");
  check("KT13 concurrent and repeated cancel: stock 10, exactly one CANCEL",
    cancels.some((r) => r.response.status === 200) && stock(k1, a) === 10 && ledger(o13.id).filter((r) => r.startsWith("CANCEL")).length === 1,
    `HTTP ${cancels.map((r) => r.response.status).join("/")} stock=${stock(k1, a)}`);

  // KT10: one short line keeps the whole order as a draft.
  await stockIn(k1, b, 1);
  const o10 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }, { product_id: b.id, quantity: 2 }])).data;
  expect("KT10 confirm with one short line is refused", await command(o10, "confirm"), 409, "INSUFFICIENT_STOCK");
  check("KT10 order stays DRAFT, A=10 and B=1 unchanged, no SALE", (await get(o10)).status === "DRAFT" && stock(k1, a) === 10 && stock(k1, b) === 1 && ledger(o10.id).length === 0,
    `A=${stock(k1, a)} B=${stock(k1, b)}`);

  // Screen support: refusals name the product, lists carry names, ledger filters by order, staff see their own role.
  const short = await command(o10, "confirm");
  check("KT10 refusal names only the short product", short.data?.error?.message.includes(b.sku) && !short.data.error.message.includes(a.sku), short.data?.error?.message.replaceAll(tag, "…"));
  const listed = (await bff(`orders?customer_id=${x.id}&code=${o9.code}&from=${encodeURIComponent(new Date(Date.now() - 3600000).toISOString())}`, { token: sales.token })).data;
  check("order list filters by customer, code and date and names customer and warehouse",
    listed.total === 1 && listed.items[0].customer_name === "Khach X" && listed.items[0].warehouse_code === k1.code, `total=${listed.total}`);
  const byOrder = (await bff(`inventory/movements?order_code=${o9.code}`, { token: warehouse.token })).data;
  check("ledger filters by order code", byOrder.total === 2 && byOrder.items.every((r) => r.order_code === o9.code), `total=${byOrder.total}`);
  for (const [role, actor] of Object.entries({ manager, sales, warehouse })) {
    const me = await bff("me", { token: actor.token });
    check(`${role} reads own role`, me.response.status === 200 && me.data.role === role, `HTTP ${me.response.status} ${me.data?.role}`);
  }
  const dupPhone = await post("customers", sales.token, { code: code("KU"), full_name: "Dup", phone: x.phone, email: "", address: "Local test fixture" });
  check("duplicate phone is named", dupPhone.data?.error?.code === "DUPLICATE" && dupPhone.data.error.message.startsWith("Số điện thoại"), `HTTP ${dupPhone.response.status}`);
  const padded = await post("categories", manager.token, { code: `  ${code("KZ").padEnd(20, "X")}  `, name: "KT padded code" });
  check("20-character code with outer spaces is accepted", padded.response.status === 201 && padded.data.code.length === 20, `HTTP ${padded.response.status}`);
  const usedCustomer = await bff(`customers/${x.id}`, { method: "DELETE", token: sales.token });
  check("KT21 deleting a customer with orders suggests deactivating", usedCustomer.response.status === 409 && usedCustomer.data.error.message.includes("Ngừng"), `HTTP ${usedCustomer.response.status}`);

  // KT21 / KT22: referenced rows cannot be deleted; an empty warehouse stays active while an order is CONFIRMED.
  for (const [what, row] of [["products", a], ["warehouses", k1]]) {
    const r = await bff(`${what}/${row.id}`, { method: "DELETE", token: manager.token });
    check(`KT21 deleting referenced ${what} suggests deactivating and keeps the row`, r.response.status === 409 && r.data.error.message.includes("Ngừng") &&
      sqlOne(`select count(*) from sales.${what} where id=${uuid(row.id)}`) === "1", `HTTP ${r.response.status}`);
  }
  const k3 = await warehouseRow();
  await stockIn(k3, a, 1);
  const o22 = (await draft(k3, x, [{ product_id: a.id, quantity: 1 }])).data;
  expect("KT22 confirm the last unit", await command(o22, "confirm"), 200);
  const stop = () => bff(`warehouses/${k3.id}/active`, { method: "PATCH", token: manager.token, body: { is_active: false } });
  const refused = await stop();
  check("KT22 empty warehouse with a CONFIRMED order cannot be stopped", stock(k3, a) === 0 && refused.response.status === 409 &&
    sqlOne(`select is_active from sales.warehouses where id=${uuid(k3.id)}`) === "t", `stock=${stock(k3, a)} HTTP ${refused.response.status} ${refused.data?.error?.code}`);
  await command(o22, "complete");
  expect("KT22 the warehouse can be stopped once the order is completed", await stop(), 200);

  expect("text PostgreSQL cannot store is a validation error", await post("categories", manager.token, { code: code("KN"), name: "a\u0000b" }), 422, "VALIDATION_ERROR");

  // KT14 + KT17: multi-line totals, then one SALE and one CANCEL per product.
  await stockIn(k1, b, 4);
  const d17 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }, { product_id: b.id, quantity: 2 }])).data;
  const lines = Object.fromEntries(d17.items.map((i) => [i.product_id, i.line_total]));
  check("KT17 line totals 300000 and 500000, order total 800000", lines[a.id] === "300000" && lines[b.id] === "500000" && d17.total === "800000",
    `A=${lines[a.id]} B=${lines[b.id]} total=${d17.total}`);
  await command(d17, "confirm"); await command(d17, "cancel");
  const l14 = ledger(d17.id); const keys = new Set(l14.map((r) => r.split(":")[3]));
  check("KT14 each product has one SALE and one CANCEL with its own request_key, stock restored",
    l14.length === 4 && keys.size === 4 && ["SALE", "CANCEL"].every((t) => [a.id, b.id].every((p) => l14.filter((r) => r.startsWith(`${t}:${p}:`)).length === 1)) && stock(k1, a) === 10 && stock(k1, b) === 5,
    `rows=${l14.length} keys=${keys.size} A=${stock(k1, a)} B=${stock(k1, b)}`);

  // KT11: two simultaneous confirms and a later repeat deduct once.
  const o11 = (await draft(k1, x, [{ product_id: a.id, quantity: 3 }])).data;
  const both = await Promise.all([command(o11, "confirm"), command(o11, "confirm")]);
  await command(o11, "confirm");
  check("KT11 concurrent and repeated confirm: stock 7, exactly one SALE",
    both.some((r) => r.response.status === 200) && stock(k1, a) === 7 && ledger(o11.id).filter((r) => r.startsWith("SALE")).length === 1,
    `HTTP ${both.map((r) => r.response.status).join("/")} stock=${stock(k1, a)}`);

  // KT15: a confirmed order is locked; completing changes no stock and is final.
  for (const [what, patch] of [["items", { items: [{ product_id: a.id, quantity: 1 }] }], ["warehouse", { warehouse_id: k2.id }], ["customer", { customer_id: y.id }],
    ["recipient", { recipient: { name: "Other", phone: "+84911111111", address: "Other" } }]]) {
    expect(`KT15 confirmed order refuses editing ${what}`, await put(`orders/${o11.id}`, sales.token, { request_key: randomUUID(), ...patch }), 409, "ORDER_LOCKED");
  }
  const priced = await put(`orders/${o11.id}`, sales.token, { request_key: randomUUID(), items: [{ product_id: a.id, quantity: 3, unit_price: 1 }] });
  check("KT15 confirmed order refuses a client-sent price", priced.response.status === 422 && String((await get(o11)).items[0].unit_price) === "100000", `HTTP ${priced.response.status}`);
  expect("KT15 confirmed order refuses a price refresh", await command(o11, "refresh-prices"), 409, "ORDER_LOCKED");
  expect("KT15 complete", await command(o11, "complete"), 200);
  expect("KT15 completed order cannot be cancelled", await command(o11, "cancel"), 409, "INVALID_TRANSITION");
  await command(o11, "complete");
  const d15 = await get(o11);
  check("KT15 completion: stock still 7, ledger unchanged, completed_at not before confirmed_at",
    stock(k1, a) === 7 && ledger(o11.id).length === 1 && Date.parse(d15.completed_at) >= Date.parse(d15.confirmed_at), `stock=${stock(k1, a)} status=${d15.status}`);

  // KT16: the draft keeps its price until an explicit refresh; confirmed snapshots ignore source edits.
  const c16 = await product(100000); await stockIn(k1, c16, 5);
  const o16 = (await draft(k1, x, [{ product_id: c16.id, quantity: 1 }])).data;
  await put(`products/${c16.id}`, manager.token, { sku: c16.sku, category_id: category.id, name: c16.name, unit: "cái", current_price: 120000 });
  const kept = String((await get(o16)).items[0].unit_price);
  check("KT16 draft keeps 100000 after the price change", kept === "100000", `price=${kept}`);
  await command(o16, "refresh-prices");
  check("KT16 explicit refresh takes 120000", String((await get(o16)).items[0].unit_price) === "120000", `price=${(await get(o16)).items[0].unit_price}`);
  await command(o16, "confirm");
  await put(`products/${c16.id}`, manager.token, { sku: c16.sku, category_id: category.id, name: "Renamed product", unit: "cái", current_price: 130000 });
  await put(`customers/${x.id}`, sales.token, { code: x.code, full_name: "Khach X doi ten", phone: x.phone, email: "", address: "Dia chi moi" });
  const d16 = await get(o16);
  check("KT16 confirmed order keeps price, product name and recipient",
    String(d16.items[0].unit_price) === "120000" && d16.items[0].product_name_at_order === c16.name && d16.recipient_name === "Khach X" && d16.shipping_address === "Khach X address",
    `price=${d16.items[0].unit_price} recipient=${d16.recipient_name}`);

  // KT26: recipient snapshot, custom recipient, source edit, explicit customer change.
  const x2 = await customer("Khach X2");
  const o26 = (await draft(k1, x2, [{ product_id: a.id, quantity: 1 }])).data;
  check("KT26 draft copies recipient from customer", o26.recipient_name === "Khach X2" && o26.recipient_phone === x2.phone, `recipient=${o26.recipient_name}`);
  await put(`orders/${o26.id}`, sales.token, { request_key: randomUUID(), recipient: { name: "Nguoi nhan rieng", phone: "+84922222222", address: "Dia chi giao rieng" } });
  const x2After = (await bff(`customers/${x2.id}`, { token: sales.token })).data;
  check("KT26 custom recipient does not change the customer profile", (await get(o26)).recipient_name === "Nguoi nhan rieng" && x2After.full_name === "Khach X2" && x2After.phone === x2.phone, `customer=${x2After.full_name}`);
  await put(`customers/${x2.id}`, sales.token, { code: x2.code, full_name: "Khach X2 sua", phone: x2.phone, email: "", address: "Sua dia chi" });
  check("KT26 editing the customer leaves the order", (await get(o26)).recipient_name === "Nguoi nhan rieng", `recipient=${(await get(o26)).recipient_name}`);
  await put(`orders/${o26.id}`, sales.token, { request_key: randomUUID(), customer_id: y.id });
  const d26 = await get(o26);
  check("KT26 switching customer takes Y's recipient", d26.customer_id === y.id && d26.recipient_name === "Khach Y" && d26.recipient_phone === y.phone, `recipient=${d26.recipient_name}`);

  // KT18: two orders compete for A=5 with 4 each.
  const e = await product(50000); await stockIn(k1, e, 5);
  const r1 = (await draft(k1, x, [{ product_id: e.id, quantity: 4 }])).data;
  const r2 = (await draft(k1, y, [{ product_id: e.id, quantity: 4 }])).data;
  const race = await Promise.all([command(r1, "confirm"), command(r2, "confirm")]);
  const loser = race[0].response.status === 200 ? r2 : r1;
  check("KT18 one confirm wins, stock 1, loser has no SALE and gets INSUFFICIENT_STOCK",
    race.filter((r) => r.response.status === 200).length === 1 && race.some((r) => r.data?.error?.code === "INSUFFICIENT_STOCK") && stock(k1, e) === 1 && ledger(loser.id).length === 0 && (await get(loser)).status === "DRAFT",
    `HTTP ${race.map((r) => r.response.status).join("/")} stock=${stock(k1, e)}`);

  // KT19: a failure while writing the ledger rolls back the whole confirm.
  const f = await product(50000); await stockIn(k1, f, 5);
  const o19 = (await draft(k1, x, [{ product_id: f.id, quantity: 2 }])).data;
  const trigger = `kt19_${tag.toLowerCase()}`;
  psql(`create function sales.${trigger}_fn() returns trigger language plpgsql as $$ begin if new.order_id = ${uuid(o19.id)} then raise exception using errcode='P0001', message='KT19_FAULT'; end if; return new; end $$; create trigger ${trigger} before insert on sales.stock_movements for each row execute function sales.${trigger}_fn();`);
  let failed;
  try { failed = await command(o19, "confirm"); }
  finally { psql(`drop trigger if exists ${trigger} on sales.stock_movements; drop function if exists sales.${trigger}_fn();`); }
  check("KT19 injected ledger failure: order DRAFT, stock 5, no ledger",
    failed.response.status >= 400 && (await get(o19)).status === "DRAFT" && stock(k1, f) === 5 && ledger(o19.id).length === 0, `HTTP ${failed.response.status} stock=${stock(k1, f)}`);
  expect("KT19 the same confirm succeeds once the fault is gone", await command(o19, "confirm"), 200);

  // KT28: a manual OUT races a confirm for the same 5 units; a reused key with other content conflicts.
  const g = await product(50000); const inKey = await stockIn(k1, g, 5);
  const o28 = (await draft(k1, x, [{ product_id: g.id, quantity: 4 }])).data;
  const pair = await Promise.all([
    post("inventory/movements", warehouse.token, { warehouse_id: k1.id, product_id: g.id, movement_type: "OUT", quantity_delta: -4, reason: `KT28 ${tag}`, request_key: randomUUID() }),
    command(o28, "confirm"),
  ]);
  const decreases = sqlOne(`select count(*) from sales.stock_movements where warehouse_id=${uuid(k1.id)} and product_id=${uuid(g.id)} and quantity_delta<0`);
  check("KT28 exactly one of OUT/confirm succeeds, stock 1, one decrease in the ledger",
    pair.filter((r) => r.response.status === 200).length === 1 && stock(k1, g) === 1 && decreases === "1", `HTTP ${pair.map((r) => r.response.status).join("/")} stock=${stock(k1, g)}`);
  const reused = await post("inventory/movements", warehouse.token, { warehouse_id: k1.id, product_id: g.id, movement_type: "IN", quantity_delta: 7, reason: `KT stock ${tag}`, request_key: inKey });
  check("KT28 reused request_key with other quantity conflicts and stock stays 1", reused.response.status === 409 && reused.data?.error?.code === "IDEMPOTENCY_CONFLICT" && stock(k1, g) === 1, `HTTP ${reused.response.status} ${reused.data?.error?.code}`);

  // KT01: a SKU differing only in case and outer spaces is the same SKU.
  const sku = code("SP-");
  const skuBody = (value) => ({ sku: value, category_id: category.id, name: "KT01", unit: "cái", current_price: 1000 });
  const upper = await post("products", manager.token, skuBody(` ${sku.toLowerCase()} `));
  if (upper.response.status === 201) made.products.push(upper.data.id);
  check("KT01 a valid SKU is trimmed and stored in upper case", upper.response.status === 201 && upper.data.sku === sku, `HTTP ${upper.response.status}`);
  expect("KT01 the same SKU in lower case with spaces is a duplicate", await post("products", manager.token, skuBody(` ${sku.toLowerCase()} `)), 409, "DUPLICATE");
  check("KT01 only one product is stored", sqlOne(`select count(*) from sales.products where upper(trim(sku))='${sku}'`) === "1", "rows=1");

  // KT20: A=5, then +3, -2, -1 with their own keys; a resend changes nothing; the ledger cannot be edited.
  const move = (w, p, movement_type, quantity_delta, request_key = randomUUID()) => post("inventory/movements", warehouse.token,
    { warehouse_id: w.id, product_id: p.id, movement_type, quantity_delta, reason: `KT move ${movement_type}`, request_key });
  const moves = (p) => sqlRows(`select movement_type||':'||quantity_delta||':'||reason from sales.stock_movements where product_id=${uuid(p.id)} order by occurred_at`);
  const h = await product(1000); await stockIn(k1, h, 5);
  const outKey = randomUUID(); const seen = [];
  for (const [type, delta, key] of [["IN", 3], ["OUT", -2, outKey], ["ADJUSTMENT", -1]]) { await move(k1, h, type, delta, key); seen.push(stock(k1, h)); }
  check("KT20 stock goes 8, 6, 5 with three signed movements and reasons", seen.join() === "8,6,5" &&
    moves(h).slice(1).join() === "IN:3:KT move IN,OUT:-2:KT move OUT,ADJUSTMENT:-1:KT move ADJUSTMENT", `stock=${seen.join()}`);
  const again = await move(k1, h, "OUT", -2, outKey);
  check("KT20 resending one movement returns the old result", again.response.status === 200 && again.data.replayed === true && stock(k1, h) === 5 && moves(h).length === 4, `HTTP ${again.response.status} stock=${stock(k1, h)}`);
  for (const type of ["OUT", "ADJUSTMENT"]) expect(`KT20 ${type} below zero is refused`, await move(k1, h, type, -6), 409, "INSUFFICIENT_STOCK");
  for (const sql of ["update sales.stock_movements set reason='x'", "delete from sales.stock_movements"]) {
    const r = psql(`${sql} where product_id=${uuid(h.id)}`, true);
    check(`KT20 ledger refuses ${sql.split(" ")[0]}`, r.status !== 0 && r.stderr.includes("STOCK_MOVEMENTS_IMMUTABLE") && moves(h).length === 4, "STOCK_MOVEMENTS_IMMUTABLE");
  }

  // KT21: allocation with history stays; deleting a draft removes the order and its lines only.
  expect("KT21 refuses deleting inventory with movements", await bff("inventory", { method: "DELETE", token: warehouse.token, body: { warehouse_id: k1.id, product_id: h.id } }), 409);
  const o21 = (await draft(k1, x, [{ product_id: h.id, quantity: 1 }])).data;
  const gone = await bff(`orders/${o21.id}`, { method: "DELETE", token: sales.token, body: { request_key: randomUUID() } });
  const left = sqlOne(`select (select count(*) from sales.orders where id=${uuid(o21.id)})+(select count(*) from sales.order_items where order_id=${uuid(o21.id)})`);
  check("KT21 deleting a draft removes order and lines, stock unchanged", gone.response.status === 200 && left === "0" && stock(k1, h) === 5, `HTTP ${gone.response.status} rows=${left} stock=${stock(k1, h)}`);

  // KT22: each inactive reference blocks a new confirm; a warehouse in use cannot stop; a stopped one takes no movements.
  const setActive = (path, row, is_active) => bff(`${path}/${row.id}/active`, { method: "PATCH", token: manager.token, body: { is_active } });
  const o22b = (await draft(k1, x, [{ product_id: h.id, quantity: 1 }])).data;
  for (const [path, row, error] of [["customers", x, "CUSTOMER_INACTIVE"], ["products", h, "PRODUCT_INACTIVE"], ["categories", category, "CATEGORY_INACTIVE"]]) {
    await setActive(path, row, false);
    const r = await command(o22b, "confirm");
    await setActive(path, row, true);
    check(`KT22 inactive ${path} blocks confirm`, r.response.status === 409 && r.data?.error?.code === error && (await get(o22b)).status === "DRAFT" && stock(k1, h) === 5, `HTTP ${r.response.status} ${r.data?.error?.code}`);
  }
  const k4 = await warehouseRow(); await stockIn(k4, h, 1);
  expect("KT22 a warehouse with stock cannot be stopped", await setActive("warehouses", k4, false), 409, "WAREHOUSE_IN_USE");
  await move(k4, h, "OUT", -1);
  const o22c = (await draft(k4, x, [{ product_id: h.id, quantity: 1 }])).data;
  expect("KT22 an empty warehouse with a draft cannot be stopped", await setActive("warehouses", k4, false), 409, "WAREHOUSE_IN_USE");
  await command(o22c, "cancel");
  expect("KT22 the warehouse stops once empty and unused", await setActive("warehouses", k4, false), 200);
  for (const [type, delta] of [["IN", 1], ["OUT", -1], ["ADJUSTMENT", 1]]) expect(`KT22 a stopped warehouse refuses ${type}`, await move(k4, h, type, delta), 409, "WAREHOUSE_INACTIVE");

  // KT27: a failure between the stock update and the ledger insert undoes both.
  for (const [type, delta] of [["IN", 3], ["ADJUSTMENT", -1]]) {
    const key = randomUUID(); let r;
    addFaultTrigger(key);
    try { r = await move(k1, h, type, delta, key); } finally { removeFaultTrigger(); }
    check(`KT27 injected ${type} failure: stock stays 5, no movement`, r.response.status >= 400 && stock(k1, h) === 5 &&
      sqlOne(`select count(*) from sales.stock_movements where request_key='${key}'`) === "0", `HTTP ${r.response.status} stock=${stock(k1, h)}`);
  }

  // Ledger rows are immutable, so fixtures are only deactivated.
  for (const id of made.products) await bff(`products/${id}/active`, { method: "PATCH", token: manager.token, body: { is_active: false } });
  for (const id of made.customers) await bff(`customers/${id}/active`, { method: "PATCH", token: manager.token, body: { is_active: false } });
}

async function main() {
  getLocalStatus();
  const manager = await createAccount("manager", "manager");
  const sales = await createAccount("sales", "sales");
  const warehouse = await createAccount("warehouse", "warehouse");
  const unstaffed = await createAccount("unstaffed", "sales", true, { role: "manager" });
  const inactive = await createAccount("inactive", "sales", false);
  insertStaffRows([manager, sales, warehouse, inactive]);
  await startWeb();

  const unauthenticated = await bff("categories");
  check("BFF rejects missing JWT", unauthenticated.response.status === 401 && unauthenticated.data?.error?.code === "UNAUTHENTICATED",
    `HTTP ${unauthenticated.response.status} ${unauthenticated.data?.error?.code ?? ""}`);

  const badOrigin = await bff("categories", { token: manager.token, origin: "http://localhost:5175" });
  check("BFF rejects a foreign Origin", badOrigin.response.status === 403 && badOrigin.data?.error?.code === "FORBIDDEN",
    `HTTP ${badOrigin.response.status} ${badOrigin.data?.error?.code ?? ""}`);

  const category = await bff("categories", {
    method: "POST", token: manager.token,
    body: { code: `AUTH${tag}`, name: `Local Auth ${tag}`, description: "Synthetic local JWT verification fixture" },
  });
  check("Manager creates C1 category through BFF → PostgREST", category.response.status === 201 && typeof category.data?.id === "string",
    `HTTP ${category.response.status}`);
  fixture.categoryId = category.data.id;

  // Rows are ordered by creation time, so the new category sits on the last page.
  const { total: categoryTotal } = (await bff("categories?page=1&page_size=20", { token: sales.token })).data;
  const categoryList = await bff(`categories?page=${Math.max(1, Math.ceil(categoryTotal / 20))}&page_size=20`, { token: sales.token });
  check("Active staff list C1 through authenticated JWT", categoryList.response.ok && categoryList.data?.items?.some((row) => row.id === fixture.categoryId),
    `HTTP ${categoryList.response.status}`);

  const product = await bff("products", {
    method: "POST", token: manager.token,
    body: { sku: `AUTHSKU${tag}`, category_id: fixture.categoryId, name: `Local Auth Product ${tag}`, unit: "each", current_price: 12000 },
  });
  check("Manager creates C1 product through BFF → PostgREST", product.response.status === 201 && typeof product.data?.id === "string",
    `HTTP ${product.response.status}`);
  fixture.productId = product.data.id;

  const warehouseRow = await bff("warehouses", {
    method: "POST", token: manager.token,
    body: { code: `AUTHWH${tag}`, name: `Local Auth Warehouse ${tag}`, address: "Local test fixture" },
  });
  check("Manager creates C1 warehouse through BFF → PostgREST", warehouseRow.response.status === 201 && typeof warehouseRow.data?.id === "string",
    `HTTP ${warehouseRow.response.status}`);
  fixture.warehouseId = warehouseRow.data.id;

  const customer = await bff("customers", {
    method: "POST", token: sales.token,
    body: { code: `AUTHCU${tag}`, full_name: `Local Auth Customer ${tag}`, phone: `+84${String(Math.floor(Math.random() * 900000000) + 100000000)}`, email: "", address: "Local test fixture" },
  });
  check("Sales role creates customer through BFF → PostgREST", customer.response.status === 201 && typeof customer.data?.id === "string",
    `HTTP ${customer.response.status}`);
  fixture.customerId = customer.data.id;

  for (const table of ["categories", "products", "customers", "warehouses"]) {
    const page = await bff(`${table}?page=1&page_size=1`, { token: manager.token });
    check(`List ${table} returns total for paging`, page.response.ok && Number.isInteger(page.data?.total) && page.data.total >= 1, `total=${page.data?.total}`);
  }

  const salesWrite = await bff("categories", {
    method: "POST", token: sales.token,
    body: { code: `DENY${tag}`, name: "Must be denied" },
  });
  check("Sales role cannot write categories", salesWrite.response.status === 403 && salesWrite.data?.error?.code === "FORBIDDEN",
    `HTTP ${salesWrite.response.status} ${salesWrite.data?.error?.code ?? ""}`);

  const warehouseWrite = await bff("categories", {
    method: "POST", token: warehouse.token,
    body: { code: `DENYW${tag}`, name: "Must be denied" },
  });
  check("Warehouse role cannot write categories", warehouseWrite.response.status === 403 && warehouseWrite.data?.error?.code === "FORBIDDEN",
    `HTTP ${warehouseWrite.response.status} ${warehouseWrite.data?.error?.code ?? ""}`);

  const unstaffedRead = await bff("categories", { token: unstaffed.token });
  check("User metadata cannot grant staff access", unstaffedRead.response.status === 403 && unstaffedRead.data?.error?.code === "FORBIDDEN",
    `HTTP ${unstaffedRead.response.status} ${unstaffedRead.data?.error?.code ?? ""}`);

  const inactiveRead = await bff("categories", { token: inactive.token });
  check("Inactive staff JWT is denied", inactiveRead.response.status === 403 && inactiveRead.data?.error?.code === "FORBIDDEN",
    `HTTP ${inactiveRead.response.status} ${inactiveRead.data?.error?.code ?? ""}`);

  const allocation = await bff("inventory", {
    method: "POST", token: warehouse.token,
    body: { warehouse_id: fixture.warehouseId, product_id: fixture.productId },
  });
  check("Warehouse role allocates C2 inventory", allocation.response.status === 201 && allocation.data?.created === true,
    `HTTP ${allocation.response.status}`);
  fixture.inventory = true;

  const requestKey = randomUUID();
  const movementBody = {
    warehouse_id: fixture.warehouseId,
    product_id: fixture.productId,
    movement_type: "IN",
    quantity_delta: 5,
    reason: `LOCAL_VERIFY_IN_${tag}`,
    request_key: requestKey,
  };
  const movement = await bff("inventory/movements", { method: "POST", token: warehouse.token, body: movementBody });
  check("Warehouse posts C2 movement", movement.response.status === 200 && movement.data?.replayed === false,
    `HTTP ${movement.response.status}`);

  const replay = await bff("inventory/movements", { method: "POST", token: warehouse.token, body: movementBody });
  check("C2 retry with same request key replays", replay.response.status === 200 && replay.data?.replayed === true,
    `HTTP ${replay.response.status}`);

  const conflict = await bff("inventory/movements", {
    method: "POST", token: warehouse.token,
    body: { ...movementBody, reason: `LOCAL_VERIFY_CHANGED_${tag}` },
  });
  check("C2 retry with changed payload conflicts", conflict.response.status === 409 && conflict.data?.error?.code === "IDEMPOTENCY_CONFLICT",
    `HTTP ${conflict.response.status} ${conflict.data?.error?.code ?? ""}`);

  const insufficient = await bff("inventory/movements", {
    method: "POST", token: warehouse.token,
    body: { ...movementBody, movement_type: "OUT", quantity_delta: -6, reason: `LOCAL_VERIFY_OUT_${tag}`, request_key: randomUUID() },
  });
  check("C2 prevents stock from going negative", insufficient.response.status === 409 && insufficient.data?.error?.code === "INSUFFICIENT_STOCK",
    `HTTP ${insufficient.response.status} ${insufficient.data?.error?.code ?? ""}`);

  const out = await bff("inventory/movements", {
    method: "POST", token: warehouse.token,
    body: { ...movementBody, movement_type: "OUT", quantity_delta: -5, reason: `LOCAL_VERIFY_OUT_${tag}`, request_key: randomUUID() },
  });
  check("Warehouse posts C2 OUT movement", out.response.status === 200 && out.data?.replayed === false,
    `HTTP ${out.response.status}`);

  const inventoryList = await bff(`inventory?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: sales.token });
  check("Active sales staff can read C2 inventory", inventoryList.response.ok && inventoryList.data?.items?.[0]?.quantity === 0,
    `HTTP ${inventoryList.response.status}, quantity=${inventoryList.data?.items?.[0]?.quantity ?? "missing"}`);

  const movementList = await bff(`inventory/movements?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: manager.token });
  check("Manager reads C2 movement ledger", movementList.response.ok && movementList.data?.total === 2,
    `HTTP ${movementList.response.status}, total=${movementList.data?.total ?? "missing"}`);

  const salesMove = await bff("inventory/movements", {
    method: "POST", token: sales.token,
    body: { ...movementBody, request_key: randomUUID() },
  });
  check("Sales role cannot mutate C2 inventory", salesMove.response.status === 403 && salesMove.data?.error?.code === "FORBIDDEN",
    `HTTP ${salesMove.response.status} ${salesMove.data?.error?.code ?? ""}`);

  const deleteWithHistory = await bff("inventory", {
    method: "DELETE", token: warehouse.token,
    body: { warehouse_id: fixture.warehouseId, product_id: fixture.productId },
  });
  check("C2 refuses to delete inventory with ledger history", deleteWithHistory.response.status === 409 && deleteWithHistory.data?.error?.code === "INVENTORY_HAS_HISTORY",
    `HTTP ${deleteWithHistory.response.status} ${deleteWithHistory.data?.error?.code ?? ""}`);

  const rpcManager = await postgrestRpc("sales_api", manager.token, { table: "categories", op: "list", data: { page: 1, page_size: 20 } });
  check("Supabase PostgREST accepts manager JWT RPC", rpcManager.response.ok,
    `HTTP ${rpcManager.response.status}`);

  const rpcAnon = await postgrestRpc("sales_api", undefined, { table: "categories", op: "list", data: { page: 1, page_size: 20 } });
  check("Supabase PostgREST denies anon RPC", !rpcAnon.response.ok,
    `HTTP ${rpcAnon.response.status} ${errorCode(rpcAnon.data) ?? ""}`);

  const rpcUnstaffed = await postgrestRpc("sales_api", unstaffed.token, { table: "categories", op: "list", data: { page: 1, page_size: 20 } });
  check("Supabase PostgREST denies nonstaff JWT despite role metadata", !rpcUnstaffed.response.ok,
    `HTTP ${rpcUnstaffed.response.status} ${errorCode(rpcUnstaffed.data) ?? ""}`);

  const rpcInactive = await postgrestRpc("sales_inventory_api", inactive.token, { table: "inventory", op: "list", data: { page: 1, page_size: 20 } });
  check("Supabase PostgREST denies inactive staff JWT", !rpcInactive.response.ok,
    `HTTP ${rpcInactive.response.status} ${errorCode(rpcInactive.data) ?? ""}`);

  const directRead = await requestJson(`${restUrl}/categories?select=id`, {
    token: manager.token,
    headers: { "accept-profile": "sales" },
  });
  check("PostgREST does not expose sales base tables directly", directRead.response.status === 406 && errorCode(directRead.data) === "PGRST106",
    `HTTP ${directRead.response.status} ${errorCode(directRead.data) ?? ""}`);

  const directWrite = await requestJson(`${restUrl}/categories`, {
    method: "POST", token: manager.token,
    body: { code: `DIRECT${tag}`, name: "Must not be directly inserted" },
    headers: { "content-profile": "sales" },
  });
  check("PostgREST rejects direct sales table DML", directWrite.response.status === 406 && errorCode(directWrite.data) === "PGRST106",
    `HTTP ${directWrite.response.status} ${errorCode(directWrite.data) ?? ""}`);

  const managerRls = rlsCount(manager.id);
  const salesRls = rlsCount(sales.id);
  const warehouseRls = rlsCount(warehouse.id);
  const unstaffedRls = rlsCount(unstaffed.id);
  const inactiveRls = rlsCount(inactive.id);
  check("PostgreSQL RLS allows active manager/sales/warehouse reads", managerRls > 0 && salesRls > 0 && warehouseRls > 0,
    `manager=${managerRls}, sales=${salesRls}, warehouse=${warehouseRls}`);
  check("PostgreSQL RLS hides rows from nonstaff and inactive staff", unstaffedRls === 0 && inactiveRls === 0,
    `nonstaff=${unstaffedRls}, inactive=${inactiveRls}`);

  const directInsert = directInsertDenied(manager.id,
    `insert into sales.categories(code,name) values ('DIRECT${tag}','Direct write must fail')`);
  check("PostgreSQL denies direct table INSERT to manager JWT role", directInsert, directInsert ? "SQLSTATE 42501" : "unexpectedly permitted");
  const directInventoryWrite = directInsertDenied(warehouse.id,
    `update sales.inventory set quantity=quantity+1 where warehouse_id='${fixture.warehouseId}'::uuid and product_id='${fixture.productId}'::uuid`);
  check("PostgreSQL denies direct inventory UPDATE to warehouse JWT role", directInventoryWrite, directInventoryWrite ? "SQLSTATE 42501" : "unexpectedly permitted");

  const faultKey = randomUUID();
  addFaultTrigger(faultKey);
  const beforeFault = await bff(`inventory?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: manager.token });
  const failedMovement = await bff("inventory/movements", {
    method: "POST", token: manager.token,
    body: { ...movementBody, movement_type: "IN", quantity_delta: 2, reason: `LOCAL_VERIFY_FAULT_${tag}`, request_key: faultKey },
  });
  removeFaultTrigger();
  const afterFault = await bff(`inventory?warehouse_id=${fixture.warehouseId}&product_id=${fixture.productId}`, { token: manager.token });
  check("PostgreSQL fault injection rejects ledger insert", failedMovement.response.status === 409,
    `HTTP ${failedMovement.response.status} ${failedMovement.data?.error?.code ?? ""}`);
  check("PostgreSQL transaction rolls back inventory with ledger failure",
    beforeFault.response.ok && afterFault.response.ok &&
      beforeFault.data?.items?.[0]?.quantity === afterFault.data?.items?.[0]?.quantity &&
      afterFault.data?.items?.[0]?.quantity === 0,
    `quantity before=${beforeFault.data?.items?.[0]?.quantity ?? "missing"}, after=${afterFault.data?.items?.[0]?.quantity ?? "missing"}`);

  await verifyInputRules({ manager, sales });
  await verifyOrders({ manager, sales, warehouse, unstaffed });
  await verifyOrderCases({ manager, sales, warehouse });

  console.log(`RESULT ${results.length}/${results.length} local Auth/JWT/PostgREST checks passed.`);
  console.log("Synthetic ledger and referenced inventory/product/warehouse rows remain in this local-only database because the stock ledger is immutable; they are tagged and deactivated.");
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${results.length} passed; ${error instanceof Error ? error.message : "unexpected local verification failure"}`);
  process.exitCode = 1;
} finally {
  removeFaultTrigger();
  const managerToken = accounts.find((account) => account.name === "manager")?.token;
  if (managerToken && fixture.categoryId) {
    try { await markFixtureInactive(managerToken); }
    catch {
      process.exitCode = 1;
      console.error("CLEANUP could not deactivate all synthetic sales fixtures.");
    }
  }
  await stopWeb();
  if (accounts.length) {
    const ids = idListSql(accounts.map((account) => account.id));
    // Immutable order receipts keep their actor: revoke every staff grant, delete only unreferenced users.
    const free = `id in (${ids}) and id not in (select actor_id from sales.order_requests)`;
    const freeIds = `select id from auth.users where ${free}`;
    const cleanup = psql(`delete from sales.staff where user_id in (${ids}); delete from public.addresses where user_id in (${freeIds}); delete from public.user_roles where user_id in (${freeIds}) or granted_by in (${freeIds}); delete from public.profiles where user_id in (${freeIds}); delete from auth.users where ${free};`, true);
    if (cleanup.status !== 0) {
      process.exitCode = 1;
      console.error("CLEANUP local Auth test accounts could not be removed.");
    }
    else console.log(`CLEANUP revoked ${accounts.length} synthetic staff grants; users without order receipts removed.`);
  }
}
