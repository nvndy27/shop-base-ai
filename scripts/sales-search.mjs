// Trusted sales search worker and admin tool. Never import into frontend or request handlers.
//   setup   (admin)  create the read/write API keys and write local config
//   reload  (admin)  rebuild all three indices from PostgreSQL, then swap aliases
//   sync    (worker) apply queued changes once
//   watch   (worker) apply queued changes every 5 seconds
//   status           queued and failed event counts
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const groups = ['products', 'customers', 'orders'];
const alias = group => `sales-${group}`;

function bulkLines(actions) {
  return actions.map(line => JSON.stringify(line)).join('\n') + '\n';
}

export async function drain({ rpc, es, limit = 200 }) {
  const { items, paused } = await rpc({ op: 'claim', limit });
  if (!items.length) return { indexed: 0, failed: 0, paused };
  const refs = list => list.map(({ group, id, version }) => ({ group, id, version }));
  let results;
  try {
    const lines = items.flatMap(item => {
      // external_gte: a slow worker can never overwrite a newer document with an older one.
      const meta = { _index: alias(item.group), _id: item.id, version: item.version, version_type: 'external_gte' };
      return item.doc ? [{ index: meta }, item.doc] : [{ delete: meta }];
    });
    const response = await es('POST', '/_bulk', bulkLines(lines));
    if (response.status !== 200 || response.data?.items?.length !== items.length) throw new Error('bulk');
    results = response.data.items.map(entry => entry.index ?? entry.delete);
  } catch {
    await rpc({ op: 'fail', items: refs(items), error: 'ES_UNAVAILABLE' });
    return { indexed: 0, failed: items.length, paused };
  }
  // 409 means a newer version is already indexed; removing a missing document is already done.
  const ok = (result, item) => result.status < 300 || result.status === 409 || (!item.doc && result.status === 404 && !result.error);
  const done = items.filter((item, i) => ok(results[i], item));
  const failed = items.filter((item, i) => !ok(results[i], item));
  if (done.length) await rpc({ op: 'ack', items: refs(done) });
  if (failed.length) await rpc({ op: 'fail', items: refs(failed), error: `ES_ITEM_${results[items.indexOf(failed[0])].status}` });
  return { indexed: done.length, failed: failed.length, paused };
}

export async function reload({ rpc, es, definitions, stamp = Date.now(), pageSize = 500 }) {
  const must = async (method, path, body, allow = []) => {
    const response = await es(method, path, body);
    if (response.status >= 300 && !allow.includes(response.status)) throw new Error(`Elasticsearch ${method} ${path.split('?')[0]}: ${response.status}`);
    return response;
  };
  const counts = {};
  const created = [];
  try {
    await rpc({ op: 'pause', seconds: 900 });
    const actions = [];
    for (const group of groups) {
      const index = `${alias(group)}-${stamp}`;
      await must('PUT', `/${index}`, JSON.stringify(definitions[group]));
      created.push(index);
      let after = null;
      let total = 0;
      for (;;) {
        await rpc({ op: 'pause', seconds: 900 });
        const { items } = await rpc({ op: 'export', group, after, limit: pageSize });
        if (!items.length) break;
        // Version 1 is below every queued event, so changes made during the rebuild always win.
        const { data } = await must('POST', '/_bulk', bulkLines(items.flatMap(doc =>
          [{ index: { _index: index, _id: doc.id, version: 1, version_type: 'external_gte' } }, doc])));
        if (data.errors) throw new Error(`Bulk load failed for ${group}`);
        total += items.length;
        after = items.at(-1).id;
        if (items.length < pageSize) break;
      }
      await must('POST', `/${index}/_refresh`);
      const { data } = await must('GET', `/${index}/_count`);
      if (data.count !== total) throw new Error(`Count mismatch for ${group}`);
      counts[group] = total;
      const current = await must('GET', `/_alias/${alias(group)}`, undefined, [404]);
      if (current.status === 200) {
        for (const old of Object.keys(current.data)) actions.push({ remove_index: { index: old } });
      } else if ((await es('GET', `/${alias(group)}`)).status === 200) {
        actions.push({ remove_index: { index: alias(group) } });
      }
      actions.push({ add: { index, alias: alias(group) } });
    }
    // One atomic swap: the live indices are replaced only after every new index is verified.
    await must('POST', '/_aliases', JSON.stringify({ actions }));
    created.length = 0;
    return counts;
  } finally {
    for (const index of created) await es('DELETE', `/${index}`).catch(() => {});
    await rpc({ op: 'pause', seconds: 0 });
  }
}

function localOrHttps(raw) {
  const url = new URL(raw || '');
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Insecure service URL');
  return url;
}

const secret = async name => {
  const file = process.env[name];
  if (!file) throw new Error(`Missing ${name}`);
  return (await readFile(resolve(root, file), 'utf8')).trim();
};

async function databaseRpc() {
  const url = localOrHttps(process.env.SUPABASE_URL);
  const key = await secret('SALES_WORKER_SERVICE_KEY_FILE');
  return async input => {
    const response = await fetch(new URL('/rest/v1/rpc/sales_search_worker', url), {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_input: input }),
    });
    if (!response.ok) throw new Error(`Search worker database call failed: ${response.status}`);
    return response.json();
  };
}

async function elastic(authorization) {
  const url = localOrHttps(process.env.ELASTIC_SALES_URL);
  // No CA file means a publicly trusted certificate (hosted cluster).
  const ca = url.protocol === 'https:' && process.env.ELASTIC_CA_FILE ? await readFile(resolve(root, process.env.ELASTIC_CA_FILE)) : undefined;
  return (method, path, body) => new Promise((done, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(new URL(path, url), {
      method, ...(ca ? { ca } : {}), signal: AbortSignal.timeout(30000),
      headers: { Authorization: authorization, 'Content-Type': path.startsWith('/_bulk') ? 'application/x-ndjson' : 'application/json',
        ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        try { done({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }); }
        catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

// Hosted Serverless has no `elastic` password: reload uses an API key limited to the sales-* indices.
const adminElastic = async () => elastic(process.env.ELASTIC_ADMIN_KEY_FILE
  ? 'ApiKey ' + await secret('ELASTIC_ADMIN_KEY_FILE')
  : 'Basic ' + Buffer.from(`elastic:${await secret('ELASTIC_ADMIN_PASSWORD_FILE')}`).toString('base64'));

async function setup() {
  const es = await adminElastic();
  // SALES_SEARCH_DIR keeps hosted keys apart from the local ones and leaves the local web config alone.
  const directory = resolve(root, process.env.SALES_SEARCH_DIR || 'data/sales-search');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const indices = groups.map(group => `${alias(group)}*`);
  for (const [kind, privileges] of [['search', ['read']], ['worker', ['write']]]) {
    const response = await es('POST', '/_security/api_key', JSON.stringify({
      name: `shopbase-sales-${kind}`, role_descriptors: { [kind]: { cluster: [], indices: [{ names: indices, privileges }] } },
    }));
    if (response.status !== 200) throw new Error(`Cannot create ${kind} key: ${response.status}`);
    const file = resolve(directory, `.${kind}.key`);
    await writeFile(file, response.data.encoded + '\n', { mode: 0o600 });
    await chmod(file, 0o600);
  }
  if (process.env.SALES_SEARCH_DIR) return console.log('Created read-only search key and write-only worker key in SALES_SEARCH_DIR.');
  const webEnv = resolve(root, 'apps/web/.env.local');
  const settings = {
    ELASTIC_SALES_URL: process.env.ELASTIC_SALES_URL,
    ELASTIC_SALES_SEARCH_KEY_FILE: resolve(directory, '.search.key'),
    ELASTIC_CA_FILE: resolve(root, process.env.ELASTIC_CA_FILE || ''),
  };
  const previous = await readFile(webEnv, 'utf8').catch(() => '');
  const kept = previous.split('\n').filter(line => line && !(line.split('=')[0] in settings));
  await writeFile(webEnv, [...kept, ...Object.entries(settings).map(([key, value]) => `${key}=${value}`)].join('\n') + '\n', { mode: 0o600 });
  console.log('Created read-only search key and write-only worker key; updated apps/web/.env.local.');
}

async function main(command) {
  if (command === 'setup') return setup();
  const rpc = await databaseRpc();
  if (command === 'status') return console.log(JSON.stringify(await rpc({ op: 'status' })));
  if (command === 'reload') {
    const definitions = JSON.parse(await readFile(resolve(root, 'apps/web/src/server/sales/indices.json'), 'utf8'));
    // Serverless manages shards itself and rejects these two settings.
    if (process.env.ELASTIC_SERVERLESS === 'true') {
      for (const { settings } of Object.values(definitions)) { delete settings.number_of_shards; delete settings.number_of_replicas; }
    }
    return console.log(JSON.stringify(await reload({ rpc, es: await adminElastic(), definitions })));
  }
  if (command !== 'sync' && command !== 'watch') throw new Error('Use: setup | reload | sync | watch | status');
  const es = await elastic('ApiKey ' + await secret('ELASTIC_SALES_WORKER_KEY_FILE'));
  for (;;) {
    const totals = { indexed: 0, failed: 0 };
    try {
      for (;;) {
        const step = await drain({ rpc, es });
        totals.indexed += step.indexed; totals.failed += step.failed;
        if (!step.indexed || step.failed) break;
      }
      if (command === 'sync' || totals.indexed || totals.failed) console.log(JSON.stringify(totals));
    } catch (error) {
      if (command === 'sync') throw error;
      console.error(error.message);
    }
    if (command === 'sync') { if (totals.failed) process.exitCode = 1; return; }
    await new Promise(next => setTimeout(next, 5000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
