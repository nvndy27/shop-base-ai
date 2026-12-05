#!/usr/bin/env python3
"""Real concurrent PostgreSQL connections, synthetic data, no hosted endpoints.

Run with --container shopbase-orders-validation-YYYYMMDD. The container must
have --network none. Each run creates a fresh database, never resets existing
data, and records migration hashes in test_harness (not Supabase history).
Auth is stubbed: this does not verify JWT/Auth/PostgREST.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--container', required=True)
container = parser.parse_args().container
if not container.startswith('shopbase-orders-validation-'):
    raise SystemExit('Refusing container outside dedicated validation namespace')
inspection = json.loads(subprocess.check_output(['podman', 'inspect', container]))[0]
if inspection['HostConfig']['NetworkMode'] != 'none':
    raise SystemExit('Validation container must use --network none')
root = Path(__file__).resolve().parents[1]
database = 'sales_orders_' + uuid.uuid4().hex[:12]
base = ['podman', 'exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-U', 'postgres']
results = []


def run(statement, db=database, check=True):
    completed = subprocess.run(base + ['-d', db], input=statement, text=True, capture_output=True, timeout=30)
    if check and completed.returncode:
        # Never print full rows, recipient data, credentials or SQL payloads.
        error = next((line for line in completed.stderr.splitlines() if 'ERROR:' in line), 'SQL failed')
        raise RuntimeError(error)
    return completed


def sql(statement):
    return run(statement).stdout.strip()


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def uid():
    return str(uuid.uuid4())


def check(name, condition):
    if not condition:
        raise AssertionError(name)
    results.append(name)
    print('PASS', name, flush=True)


run(f'create database {database}', db='postgres')
check('new empty database; no previous migration history', sql("select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')") == '0')
bootstrap = (root / 'supabase/tests/bootstrap.sql').read_text()
# Roles are cluster-wide while every test database is fresh. Reuse only the
# non-login roles created by this harness in its isolated container.
for role in ('anon', 'authenticated', 'service_role'):
    existing = sql(
        "select rolcanlogin::int::text || ':' || rolsuper::int::text from pg_roles where rolname=" + literal(role))
    if existing:
        if existing != '0:0':
            raise SystemExit('Refusing unexpected validation role privileges')
        declaration = 'create role ' + role + ' nologin' + (' bypassrls' if role == 'service_role' else '') + ';'
        bootstrap = bootstrap.replace(declaration, '')
run(bootstrap)
run("""create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text);
alter table storage.objects enable row level security;
create schema realtime;
create table realtime.messages(id uuid default gen_random_uuid(),extension text,payload jsonb);
alter table realtime.messages enable row level security;
grant usage on schema realtime to anon,authenticated;
grant select,insert on realtime.messages to anon,authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic',true) $$;
create publication supabase_realtime;
create schema test_harness;
create table test_harness.migration_history(name text primary key,sha256 text not null);""")
migrations = sorted((root / 'supabase/migrations').glob('*.sql'))
for migration in migrations:
    content = migration.read_text()
    run(content)
    run('insert into test_harness.migration_history values(' + literal(migration.name) + ',' + literal(hashlib.sha256(content.encode()).hexdigest()) + ')')
check('complete chain applied with local hash receipts', int(sql('select count(*) from test_harness.migration_history')) == len(migrations))
manager, sales, warehouse, outsider, inactive = [uid() for _ in range(5)]
for actor, role, active in [(manager, 'manager', True), (sales, 'sales', True), (warehouse, 'warehouse', True), (inactive, 'sales', False), (outsider, None, False)]:
    run(f'insert into auth.users(id) values({literal(actor)})')
    if role:
        run(f'insert into sales.staff values({literal(actor)},{literal(role)},{str(active).lower()})')


def auth(actor=sales):
    return "set role authenticated; set request.jwt.claims=" + literal(json.dumps({'sub': actor})) + '; '


def call(op, oid=None, data=None, key=None):
    payload = {'op': op, 'data': data or {}}
    if oid:
        payload['id'] = oid
    if op not in ('list', 'get'):
        payload['request_key'] = key or uid()
    return 'select public.sales_order_api(' + literal(json.dumps(payload)) + '::jsonb);'


def api(op, oid=None, data=None, key=None):
    return json.loads(sql(auth() + call(op, oid, data, key)))


def movement(wh, pid, delta, key=None):
    payload = {'table': 'stock_movements', 'op': 'move', 'data': {'warehouse_id': wh, 'product_id': pid,
        'movement_type': 'IN' if delta > 0 else 'OUT', 'quantity_delta': delta,
        'reason': 'Synthetic PG fixture', 'request_key': key or uid()}}
    return 'select public.sales_inventory_api(' + literal(json.dumps(payload)) + '::jsonb);'


phone_counter = 100000000


def fixture(stock=10, quantity=3):
    category, customer, wh, p1, p2 = [uid() for _ in range(5)]
    tag = uuid.uuid4().hex[:10].upper()
    global phone_counter
    phone_counter += 1
    run(f"""insert into sales.categories(id,code,name) values({literal(category)},{literal(tag)},'Synthetic category');
insert into sales.customers(id,code,full_name,phone,address) values({literal(customer)},{literal(tag)},'Synthetic customer',{literal('+84'+str(phone_counter))},'Synthetic address');
insert into sales.warehouses(id,code,name,address) values({literal(wh)},{literal(tag)},'Synthetic warehouse','Synthetic address');
insert into sales.products(id,sku,category_id,name,unit,current_price) values
({literal(p1)},{literal(tag+'A')},{literal(category)},'Synthetic A','unit',1000),
({literal(p2)},{literal(tag+'B')},{literal(category)},'Synthetic B','unit',1000);
insert into sales.inventory(warehouse_id,product_id) values({literal(wh)},{literal(p1)}),({literal(wh)},{literal(p2)});""")
    for pid in (p1, p2):
        if stock:
            run(auth(manager) + movement(wh, pid, stock))
    data = {'code': tag, 'customer_id': customer, 'warehouse_id': wh, 'items': [{'product_id': p1, 'quantity': quantity}]}
    return {'warehouse': wh, 'p1': p1, 'p2': p2, 'category': category, 'customer': customer, 'data': data}


def stock(f):
    return int(sql(f"select quantity from sales.inventory where warehouse_id={literal(f['warehouse'])} and product_id={literal(f['p1'])}"))


def count(oid, kind):
    return int(sql(f'select count(*) from sales.stock_movements where order_id={literal(oid)} and movement_type={literal(kind)}'))


def expect_error(statement, message):
    result = run(statement, check=False)
    return result.returncode != 0 and message in result.stderr


def overlap(first_sql, second_sql, lock_sql=''):
    """Hold transaction 1 until pg_blocking_pids proves connection 2 waits."""
    app1, app2 = 'order_first_' + uuid.uuid4().hex[:8], 'order_second_' + uuid.uuid4().hex[:8]
    first = subprocess.Popen(base + ['-d', database], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    second = None
    try:
        first.stdin.write('set application_name=' + literal(app1) + '; begin; ' + lock_sql + ' ' + first_sql + ';\n')
        first.stdin.flush()
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if sql('select state from pg_stat_activity where application_name=' + literal(app1)) == 'idle in transaction':
                break
            time.sleep(0.03)
        else:
            raise RuntimeError('First transaction did not reach lock barrier')
        second = subprocess.Popen(base + ['-d', database], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        second.stdin.write('set application_name=' + literal(app2) + '; ' + second_sql + ';\n')
        second.stdin.close()
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            blockers = sql('select cardinality(pg_blocking_pids(pid)) from pg_stat_activity where application_name=' + literal(app2))
            if blockers and int(blockers) > 0:
                break
            time.sleep(0.03)
        else:
            raise RuntimeError('Second connection did not demonstrate a lock wait')
        first.stdin.write('commit;\n')
        first.stdin.close()
        first.wait(timeout=15)
        second.wait(timeout=15)
        return first.returncode, second.returncode, first.stderr.read(), second.stderr.read()
    finally:
        for process in (first, second):
            if process and process.poll() is None:
                process.kill()
                process.wait()


f = fixture()
o = api('create', data=f['data'])
check('KT07 draft does not reserve stock', stock(f) == 10 and count(o['id'], 'SALE') == 0)
key = uid()
confirmed = api('confirm', o['id'], key=key)
check('KT09/11 confirmation and replay debit once', api('confirm', o['id'], key=key) == confirmed and stock(f) == 7 and count(o['id'], 'SALE') == 1)
api('complete', o['id'])
check('KT15 complete does not debit; completed cancel denied', stock(f) == 7 and expect_error(auth()+call('cancel', o['id']), 'INVALID_ORDER_TRANSITION'))
f = fixture()
o = api('create', data=f['data'])
api('confirm', o['id'])
run(f"update sales.customers set is_active=false where id={literal(f['customer'])}; update sales.products set is_active=false where id={literal(f['p1'])}")
api('cancel', o['id'])
api('cancel', o['id'])
check('KT13/22 cancel restores original stock once with inactive sources', stock(f) == 10 and count(o['id'], 'CANCEL') == 1)
f = fixture(stock=2)
f['data']['items'] = [{'product_id': pid, 'quantity': 1 if i == 0 else 3} for i, pid in enumerate(sorted([f['p1'], f['p2']]))]
o = api('create', data=f['data'])
check('KT10 later insufficient line rolls back earlier debits', expect_error(auth()+call('confirm', o['id']), 'INSUFFICIENT_STOCK') and stock(f) == 2 and count(o['id'], 'SALE') == 0 and api('get', o['id'])['status'] == 'DRAFT')

f = fixture(stock=5, quantity=4)
a = api('create', data=f['data'])
b = api('create', data={**f['data'], 'code': f['data']['code']+'B'})
lock = f"select 1 from sales.inventory where warehouse_id={literal(f['warehouse'])} and product_id={literal(f['p1'])} for update;"
a_rc, b_rc, _, error = overlap(auth()+call('confirm', a['id']), auth()+call('confirm', b['id']), lock)
check('KT18 concurrent confirmations cannot oversell; lock wait observed', a_rc == 0 and b_rc != 0 and 'INSUFFICIENT_STOCK' in error and stock(f) == 1 and api('get', b['id'])['status'] == 'DRAFT')

f = fixture()
o = api('create', data=f['data'])
key = uid()
a_rc, b_rc, _, _ = overlap(auth()+call('confirm', o['id'], key=key), auth()+call('confirm', o['id'], key=key))
check('KT11 simultaneous same-key confirm debits once', a_rc == b_rc == 0 and stock(f) == 7 and count(o['id'], 'SALE') == 1)
f = fixture()
o = api('create', data=f['data'])
api('confirm', o['id'])
a_rc, b_rc, _, error = overlap(auth()+call('cancel', o['id']), auth()+call('complete', o['id']))
check('KT15 cancel/complete race cannot double-credit stock', a_rc == 0 and b_rc != 0 and 'INVALID_ORDER_TRANSITION' in error and stock(f) == 10 and count(o['id'], 'CANCEL') == 1)

f = fixture(stock=5, quantity=4)
o = api('create', data=f['data'])
a_rc, b_rc, _, error = overlap(auth(warehouse)+movement(f['warehouse'], f['p1'], -4), auth()+call('confirm', o['id']))
check('KT28 manual OUT first shares inventory lock with confirm', a_rc == 0 and b_rc != 0 and 'INSUFFICIENT_STOCK' in error and stock(f) == 1 and count(o['id'], 'SALE') == 0)
f = fixture(stock=5, quantity=4)
o = api('create', data=f['data'])
a_rc, b_rc, _, error = overlap(auth()+call('confirm', o['id']), auth(warehouse)+movement(f['warehouse'], f['p1'], -4))
check('KT28 confirm first shares inventory lock with manual OUT', a_rc == 0 and b_rc != 0 and 'INSUFFICIENT_STOCK' in error and stock(f) == 1 and count(o['id'], 'SALE') == 1)
f = fixture(stock=5)
key = uid()
run(auth(warehouse)+movement(f['warehouse'], f['p1'], -4, key))
check('KT28 reused manual key with changed quantity conflicts', expect_error(
    auth(warehouse)+movement(f['warehouse'], f['p1'], -1, key), 'IDEMPOTENCY_CONFLICT') and stock(f) == 1)
f = fixture()
f['data']['items'] = [{'product_id': f['p1'], 'quantity': 3}, {'product_id': f['p2'], 'quantity': 2}]
o = api('create', data=f['data'])
api('confirm', o['id'])
api('cancel', o['id'])
check('KT14 all lines get one SALE/CANCEL each and unique request keys', count(o['id'], 'SALE') == count(o['id'], 'CANCEL') == 2
      and sql('select count(distinct request_key) from sales.stock_movements where order_id='+literal(o['id'])) == '4'
      and sql('select sum(quantity) from sales.inventory where warehouse_id='+literal(f['warehouse'])) == '20')

f = fixture()
o = api('create', data=f['data'])
key = uid()
run("""create function sales.test_pg_ledger_failure() returns trigger language plpgsql as $$
begin raise exception 'TEST_PG_LEDGER_FAILURE'; end $$;
create trigger test_pg_ledger_failure before insert on sales.stock_movements for each row execute function sales.test_pg_ledger_failure();""")
try:
    failed = expect_error(auth()+call('confirm', o['id'], key=key), 'TEST_PG_LEDGER_FAILURE')
finally:
    run('drop trigger test_pg_ledger_failure on sales.stock_movements; drop function sales.test_pg_ledger_failure()')
check('KT19 injected failure rolls back stock/status/receipt', failed and stock(f) == 10 and api('get', o['id'])['status'] == 'DRAFT' and sql('select count(*) from sales.order_requests where request_key='+literal(key)) == '0')
api('confirm', o['id'], key=key)
check('KT19 retry after rollback succeeds once', stock(f) == 7 and count(o['id'], 'SALE') == 1)
run("""create function sales.test_pg_cancel_failure() returns trigger language plpgsql as $$
begin if new.movement_type='CANCEL' then raise exception 'TEST_PG_CANCEL_FAILURE'; end if; return new; end $$;
create trigger test_pg_cancel_failure before insert on sales.stock_movements for each row execute function sales.test_pg_cancel_failure();""")
key = uid()
try:
    failed = expect_error(auth()+call('cancel', o['id'], key=key), 'TEST_PG_CANCEL_FAILURE')
finally:
    run('drop trigger test_pg_cancel_failure on sales.stock_movements; drop function sales.test_pg_cancel_failure()')
check('KT19 failed CANCEL rolls back credit/status/receipt', failed and stock(f) == 7 and api('get', o['id'])['status'] == 'CONFIRMED'
      and count(o['id'], 'CANCEL') == 0 and sql('select count(*) from sales.order_requests where request_key='+literal(key)) == '0')
api('cancel', o['id'], key=key)
check('KT19 CANCEL retry with the same key restores stock once', stock(f) == 10 and count(o['id'], 'CANCEL') == 1)
# A zero-stock warehouse still cannot stop while a draft is being committed.
f = fixture(stock=0)
a_rc, b_rc, _, error = overlap(auth()+call('create', data=f['data']),
    f"update sales.warehouses set is_active=false where id={literal(f['warehouse'])}")
check('KT22 draft creation holds warehouse lock against deactivation', a_rc == 0 and b_rc != 0 and 'WAREHOUSE_IN_USE' in error)
# Opposite ordering: a warehouse stopped by transaction 1 cannot receive a draft.
f = fixture(stock=0)
a_rc, b_rc, _, error = overlap(
    f"update sales.warehouses set is_active=false where id={literal(f['warehouse'])}", auth()+call('create', data=f['data']))
check('KT22 stopped warehouse rejects waiting draft creation', a_rc == 0 and b_rc != 0 and 'WAREHOUSE_INACTIVE' in error)
check('RLS enabled on every sales table', sql("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sales' and c.relkind='r' and not c.relrowsecurity") == '0')
check('RLS denies rows even with transient SELECT grant', sql(
    'begin; grant select on sales.orders,sales.order_requests to authenticated; ' + auth(warehouse)
    + 'select (select count(*) from sales.orders)::text || ' + literal(':')
    + ' || (select count(*) from sales.order_requests)::text; reset role; rollback;') == '0:0')
check('anon cannot execute order RPC', expect_error('set role anon; '+call('get', o['id']), '42501'))
check('outsider, inactive and warehouse mutations denied', all(expect_error(auth(actor)+call('confirm', o['id']), '42501') for actor in (outsider, inactive, warehouse)))
check('direct order/receipt writes and private helpers denied', all(expect_error(auth()+statement, '42501') for statement in [
    'select * from sales.order_requests;', 'update sales.orders set status=status;',
    'delete from sales.order_items;', 'select sales.order_detail('+literal(o['id'])+');']))
f = fixture()
o = api('create', data=f['data'])
check('deferred guard rejects state without matching ledger', expect_error(
    f"update sales.orders set status='CONFIRMED',confirmed_at=clock_timestamp() where id={literal(o['id'])}", 'ORDER_LEDGER_MISMATCH'))
run((root / 'supabase/tests/verify_sales_deployment.sql').read_text())
check('read-only deployment verifier: tables/RLS/grants/final ledger', True)
print(json.dumps({'result': f'{len(results)}/{len(results)}', 'database': database,
    'postgres': sql('show server_version'), 'container': container,
    'scope': 'Raw PostgreSQL; synthetic data; Auth stubbed; no hosted writes'}))
