// Real browser + real Supabase local. No mocked Auth/API or credentials on disk.
// PLAYWRIGHT_MODULE_PATH follows the existing chat-race harness convention.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const appOrigin = 'http://localhost:5175';
const supabaseOrigin = 'http://127.0.0.1:54321';
const require = createRequire(process.env.PLAYWRIGHT_MODULE_PATH ?? import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', () => errors.push('Unexpected browser runtime error'));
await page.route(/\/auth\/v1\//, route => new URL(route.request().url()).origin === supabaseOrigin
  ? route.continue() : route.abort());

class PasswordPage {
  constructor(page) { this.page = page; }
  async open() {
    await this.page.goto(`${appOrigin}/auth`);
    await this.page.getByRole('heading', { name: 'Chào mừng trở lại' }).waitFor();
  }
  async submit(email, password, action) {
    await this.page.getByLabel('Email', { exact: true }).fill(email);
    await this.page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await this.page.getByRole('button', { name: action, exact: true }).click();
  }
  async logout() {
    await this.page.goto(`${appOrigin}/settings`);
    await this.page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await this.page.waitForURL('**/auth');
    await this.page.getByRole('heading', { name: 'Chào mừng trở lại' }).waitFor();
  }
}

let stage = 'initial login';
try {
  const auth = new PasswordPage(page);
  const email = `browser-${randomUUID()}@example.test`, password = randomUUID();
  await auth.open();
  stage = 'invalid signup email';
  await page.getByRole('button', { name: 'Đăng ký Tự tạo tài khoản' }).click();
  await auth.submit('student@localhost', password, 'Tạo tài khoản');
  const invalidEmail = page.getByRole('alert').filter({ hasText: 'Vui lòng nhập địa chỉ email hợp lệ.' });
  await invalidEmail.waitFor();
  stage = 'real signup';
  const [signup] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/auth/v1/signup'),
    auth.submit(email, password, 'Tạo tài khoản'),
  ]);
  assert.ok(signup.ok());
  const { access_token: token, user } = await signup.json();
  assert.ok(token && user?.id);
  await page.waitForURL('**/profile', { timeout: 20000 });
  await page.getByText(email, { exact: true }).waitFor();
  stage = 'server authorization';
  const authorization = `Bearer ${token}`;
  const me = await fetch(`${appOrigin}/api/v1/me`, { headers: { authorization } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user_id, user.id);
  const sales = await fetch(`${appOrigin}/api/v1/sales/categories`, { headers: { authorization } });
  assert.equal(sales.status, 403);
  const guest = await fetch(`${appOrigin}/api/v1/me`);
  assert.equal(guest.status, 401);
  stage = 'profile row isolation';
  const apikey = signup.request().headers().apikey;
  const secondSignup = await fetch(`${supabaseOrigin}/auth/v1/signup`, {
    method: 'POST', headers: { apikey, 'content-type': 'application/json' },
    body: JSON.stringify({ email: `browser-${randomUUID()}@example.test`, password: randomUUID() }),
  });
  assert.ok(secondSignup.ok);
  const second = await secondSignup.json();
  assert.ok(second.access_token && second.user?.id);
  assert.notEqual(user.id, second.user.id);
  const profilesUrl = `${supabaseOrigin}/rest/v1/profiles?select=user_id&user_id=in.(${user.id},${second.user.id})`;
  for (const actor of [{ access_token: token, user }, second]) {
    const profiles = await fetch(profilesUrl, { headers: { apikey, authorization: `Bearer ${actor.access_token}` } });
    assert.equal(profiles.status, 200);
    assert.deepEqual(await profiles.json(), [{ user_id: actor.user.id }]);
  }
  stage = 'persistent session';
  await page.reload();
  await page.getByText(email, { exact: true }).waitFor();
  stage = 'duplicate signup after logout';
  await auth.logout();
  await page.getByRole('button', { name: 'Đăng ký Tự tạo tài khoản' }).click();
  await auth.submit(email, randomUUID(), 'Tạo tài khoản');
  await page.getByRole('alert').filter({ hasText: 'Không thể tạo tài khoản với email này.' }).waitFor();
  assert.equal(page.url(), `${appOrigin}/auth`);
  stage = 'guest access denied';
  const salesPage = `${appOrigin}/internal/sales?source=test#catalog`;
  await page.goto(salesPage);
  await page.waitForURL('**/auth');
  stage = 'invalid login email';
  await auth.submit('student@localhost', password, 'Đăng nhập');
  await invalidEmail.waitFor();
  stage = 'invalid credentials';
  await auth.submit(email, 'wrong-password', 'Đăng nhập');
  await page.getByRole('alert').filter({ hasText: 'Email hoặc mật khẩu không đúng.' }).waitFor();
  stage = 'real password login and protected route return';
  await auth.submit(email.toUpperCase(), password, 'Đăng nhập');
  await page.waitForURL(salesPage, { timeout: 20000 });
  await page.getByRole('alert').filter({ hasText: 'Bạn không có quyền thực hiện thao tác này.' }).waitFor();
  stage = 'direct login';
  await auth.logout();
  await auth.submit(email, password, 'Đăng nhập');
  await page.waitForURL('**/profile', { timeout: 20000 });
  await page.getByText(email, { exact: true }).waitFor();
  stage = 'service failure';
  await auth.logout();
  // Verify the error state when the password grant cannot reach Supabase.
  await page.route('**/auth/v1/token?**', route => route.abort('failed'));
  await auth.submit(email, password, 'Đăng nhập');
  await page.getByRole('alert').waitFor({ timeout: 20000 });
  assert.ok(page.url().endsWith('/auth'));
  assert.deepEqual(errors, []);
  console.log('PASS browser password: email validation, immediate signup session, server authorization, profile RLS, reload, logout, duplicate signup, wrong password, protected route return, direct login, service failure.');
} catch {
  console.error(`FAIL browser password at ${stage}; no credential or page payload logged.`);
  process.exitCode = 1;
} finally { await browser.close(); }
