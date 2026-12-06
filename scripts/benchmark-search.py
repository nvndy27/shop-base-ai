#!/usr/bin/env python3
"""Search benchmark: PostgreSQL (ILIKE, full-text + GIN) vs Elasticsearch on the real catalog titles.

Data: the 7,803 priced Amazon titles with their machine-translated Vietnamese titles. The larger scale
repeats the same rows (new ids) up to 50,000. Needs `psycopg[binary]` in a throwaway venv, a PostgreSQL
database named `bench` (tables are dropped and recreated) and an Elasticsearch without security.
Env: BENCH_PG_DSN, BENCH_ES_URL. Usage: python scripts/benchmark-search.py [--rounds 3] [--runs 60] > result.json
"""
import argparse
import http.client
import json
import os
import pathlib
import statistics
import sys
import time
import urllib.parse

import psycopg

ROOT = pathlib.Path(__file__).resolve().parents[1]
DSN = os.environ.get('BENCH_PG_DSN', 'postgresql://postgres:postgres@127.0.0.1:54322/bench')
ES = urllib.parse.urlparse(os.environ.get('BENCH_ES_URL', 'http://127.0.0.1:59200'))
CASES = [
    ('code', 'Mã sản phẩm chính xác', 'B07G9GWFSM'),
    ('vi_broad', 'Tiếng Việt, khớp rộng', 'tai nghe'),
    ('vi_accent', 'Tiếng Việt có dấu', 'nồi cơm'),
    ('vi_plain', 'Tiếng Việt không dấu', 'noi com'),
    ('en_broad', 'Tiếng Anh, khớp rộng', 'kitchen'),
    ('none', 'Không có kết quả', 'xyzabc999'),
]
parser = argparse.ArgumentParser()
parser.add_argument('--rounds', type=int, default=3)
parser.add_argument('--runs', type=int, default=60)
parser.add_argument('--warmup', type=int, default=10)
args = parser.parse_args()
if not DSN.rstrip('/').endswith('/bench'):
    sys.exit('Refusing to run: the database must be named bench')


def load_rows():
    titles = {row['id']: row['vi'] for row in json.loads((ROOT / 'data/amazon-2023/titles-vi.json').read_text())}
    rows = []
    for line in (ROOT / 'data/amazon-2023/products.jsonl').open():
        item = json.loads(line)
        if item['price'] is not None and item['id'] in titles:
            rows.append((item['id'], item['title'], titles[item['id']], item['category'], item['price']))
    return rows


def scaled(rows, size):
    if size <= len(rows):
        return rows
    # Copies get a new id suffix so the primary key stays unique.
    return [(row[0] if i < len(rows) else f'{row[0]}-{i // len(rows)}', *row[1:]) for i, row in ((i, rows[i % len(rows)]) for i in range(size))]


class Elastic:
    def __init__(self):
        self.conn = http.client.HTTPConnection(ES.hostname, ES.port, timeout=60)

    def call(self, method, path, body=None, raw=None):
        payload = raw if raw is not None else (json.dumps(body) if body is not None else None)
        kind = 'application/x-ndjson' if raw is not None else 'application/json'
        self.conn.request(method, path, body=payload, headers={'Content-Type': kind})
        response = self.conn.getresponse()
        data = response.read()
        if response.status >= 300 and not (method == 'DELETE' and response.status == 404):
            raise RuntimeError(f'{method} {path}: {response.status} {data[:200]!r}')
        return json.loads(data)

    def load(self, rows):
        self.call('DELETE', '/bench')
        self.call('PUT', '/bench', {'settings': {'number_of_shards': 1, 'number_of_replicas': 0, 'analysis': {'analyzer': {
            'folded': {'tokenizer': 'standard', 'filter': ['lowercase', 'asciifolding']}}}}, 'mappings': {'properties': {
            'id': {'type': 'keyword'}, 'title_vi': {'type': 'text', 'analyzer': 'folded'}, 'title_en': {'type': 'text', 'analyzer': 'folded'}}}})
        for start in range(0, len(rows), 5000):
            lines = []
            for r in rows[start:start + 5000]:
                lines += [json.dumps({'index': {'_index': 'bench', '_id': r[0]}}), json.dumps({'id': r[0], 'title_vi': r[2], 'title_en': r[1]})]
            if self.call('POST', '/_bulk', raw='\n'.join(lines) + '\n')['errors']:
                raise RuntimeError('bulk failed')
        self.call('POST', '/bench/_refresh')

    def search(self, q):
        return self.call('POST', '/bench/_search', {'size': 20, '_source': False, 'track_total_hits': True, 'query': {'bool': {'minimum_should_match': 1, 'should': [
            {'term': {'id': {'value': q, 'boost': 25}}},
            {'multi_match': {'query': q, 'fields': ['title_vi^2', 'title_en'], 'operator': 'and'}}]}}})


def load_pg(conn, rows):
    with conn.cursor() as cur:
        cur.execute('drop table if exists bench_products')
        cur.execute('create extension if not exists unaccent')
        cur.execute("create or replace function bench_unaccent(text) returns text language sql immutable parallel safe as "
                    "$$ select public.unaccent('public.unaccent', $1) $$")
        cur.execute('create table bench_products(id text primary key, title_en text not null, title_vi text not null, category text, price numeric)')
        with cur.copy('copy bench_products from stdin') as copy:
            for row in rows:
                copy.write_row(row)
        cur.execute("create index bench_fts on bench_products using gin (to_tsvector('simple', bench_unaccent(title_vi || ' ' || title_en)))")
        cur.execute('analyze bench_products')
    conn.commit()


VEC = "to_tsvector('simple', bench_unaccent(title_vi || ' ' || title_en))"
QRY = "websearch_to_tsquery('simple', bench_unaccent(%s))"


def methods(conn, es):
    cur = conn.cursor()

    def ilike(q):
        # Same contract as Elasticsearch: top 20 rows plus the total hit count (ILIKE has no ranking).
        cur.execute('select id, title_en, price, count(*) over() from bench_products where id = %s or title_vi ilike %s or title_en ilike %s limit 20', (q, f'%{q}%', f'%{q}%'))
        return cur.fetchall()

    def fts(q):
        cur.execute(f'select id, title_en, price, count(*) over() from bench_products where id = %s or {VEC} @@ {QRY} order by ts_rank_cd({VEC}, {QRY}) desc limit 20', (q, q, q))
        return cur.fetchall()

    def es_only(q):
        return [hit['_id'] for hit in es.search(q)['hits']['hits']]

    def es_then_pg(q):
        ids = es_only(q)
        if not ids:
            return []
        cur.execute('select id, title_en, price from bench_products where id = any(%s)', (ids,))
        return cur.fetchall()

    return {'ilike': ilike, 'fts': fts, 'es': es_only, 'es_pg': es_then_pg}


def hits(conn, es, q):
    cur = conn.cursor()
    cur.execute('select count(*) from bench_products where id = %s or title_vi ilike %s or title_en ilike %s', (q, f'%{q}%', f'%{q}%'))
    ilike = cur.fetchone()[0]
    cur.execute(f'select count(*) from bench_products where id = %s or {VEC} @@ {QRY}', (q, q))
    return {'ilike': ilike, 'fts': cur.fetchone()[0], 'es': es.search(q)['hits']['total']['value']}


def percentile(values, p):
    values = sorted(values)
    return values[min(len(values) - 1, round(p * (len(values) - 1)))]


def run(rows):
    es = Elastic()
    es.load(rows)
    with psycopg.connect(DSN) as conn:
        load_pg(conn, rows)
        fns = methods(conn, es)
        counts = {key: hits(conn, es, q) for key, _, q in CASES}
        samples = {(m, key): [] for m in fns for key, _, _ in CASES}
        for _ in range(args.rounds):
            for key, _, q in CASES:
                for name, fn in fns.items():
                    for _ in range(args.warmup):
                        fn(q)
                    times = []
                    for _ in range(args.runs):
                        start = time.perf_counter()
                        fn(q)
                        times.append((time.perf_counter() - start) * 1000)
                    samples[(name, key)].append((percentile(times, .5), percentile(times, .95)))
    out = {}
    for (name, key), rounds in samples.items():
        p50 = [r[0] for r in rounds]
        out.setdefault(key, {'hits': counts[key]})[name] = {'p50': round(statistics.median(p50), 2), 'p50_min': round(min(p50), 2),
            'p50_max': round(max(p50), 2), 'p95': round(statistics.median(r[1] for r in rounds), 2)}
    return out


base = load_rows()
result = {'products_real': len(base), 'rounds': args.rounds, 'runs_per_round': args.runs, 'cases': {k: [t, q] for k, t, q in CASES}, 'scales': {}}
for size in (len(base), 50000):
    print(f'scale {size}', file=sys.stderr, flush=True)
    result['scales'][str(size)] = run(scaled(base, size))
print(json.dumps(result, ensure_ascii=False, indent=1))
