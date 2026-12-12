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

  const categoryList = await bff("categories?page=1&page_size=20", { token: sales.token });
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
