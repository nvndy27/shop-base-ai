import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { z } from '@shop/contracts';
import { AppError } from '@shop/domain';
import {
  normalizeSearchCode,
  normalizeSearchPhone,
  type SalesSearchQuery,
  type SearchGroup,
} from './contracts';
import definitions from './indices.json';

export const SALES_INDEX_NAMES: Record<SearchGroup, string> = {
  products: 'sales-products',
  customers: 'sales-customers',
  orders: 'sales-orders',
};

export const SALES_INDEX_DEFINITIONS: Record<SearchGroup, Record<string, unknown>> = definitions;

export function buildSalesSearchQuery(q: SalesSearchQuery, excludeIds: string[] = []): Record<string, unknown> {
  const filters: Record<string, unknown>[] = [];
  if (q.group === 'products') {
    if (q.is_active !== undefined) filters.push({ term: { is_active: q.is_active } });
    if (q.category_id) filters.push({ term: { category_id: q.category_id } });
  } else if (q.group === 'customers') {
    if (q.is_active !== undefined) filters.push({ term: { is_active: q.is_active } });
  } else if (q.group === 'orders') {
    if (q.status) filters.push({ term: { status: q.status } });
  }

  const text = q.q?.trim() ?? '';
  let queryClause: Record<string, unknown> = { match_all: {} };

  if (text.length > 0) {
    const should: Record<string, unknown>[] = [];
    const exactCode = normalizeSearchCode(text);
    const exactPhone = normalizeSearchPhone(text);

    if (q.group === 'products') {
      // Prefix scores low: an exact code stays first.
      if (exactCode) should.push({ term: { sku: { value: exactCode, boost: 25 } } }, { prefix: { sku: { value: exactCode } } });
      should.push({
        multi_match: {
          query: text,
          type: 'best_fields',
          operator: 'and',
          fields: ['name^5', 'name.folded^4', 'category_name^2', 'category_name.folded^1.5', 'description', 'description.folded'],
        },
      });
    } else if (q.group === 'customers') {
      if (exactCode) should.push({ term: { code: { value: exactCode, boost: 25 } } }, { prefix: { code: { value: exactCode } } });
      if (exactPhone) should.push({ term: { phone: { value: exactPhone, boost: 25 } } });
      should.push({
        multi_match: {
          query: text,
          type: 'best_fields',
          operator: 'and',
          fields: ['full_name^5', 'full_name.folded^4', 'address^2', 'address.folded^1.5', 'email'],
        },
      });
    } else {
      if (exactCode) should.push({ term: { code: { value: exactCode, boost: 25 } } }, { prefix: { code: { value: exactCode } } });
      if (exactPhone) should.push({ term: { recipient_phone: { value: exactPhone, boost: 20 } } });
      should.push({
        multi_match: {
          query: text,
          type: 'best_fields',
          operator: 'and',
          fields: [
            'customer_name^4',
            'customer_name.folded^3',
            'recipient_name^4',
            'recipient_name.folded^3',
            'product_names^3',
            'product_names.folded^2',
          ],
        },
      });
    }

    queryClause = { bool: { should, minimum_should_match: 1 } };
  }

  const sort =
    text.length > 0
      ? ['_score', { updated_at: { order: 'desc', missing: '_last' } }, { id: 'asc' }]
      : [{ updated_at: { order: 'desc', missing: '_last' } }, { id: 'asc' }];

  return {
    size: q.page_size,
    from: (q.page - 1) * q.page_size,
    timeout: '2s',
    track_total_hits: true,
    _source: false,
    sort,
    query: {
      bool: {
        must: [queryClause],
        filter: filters,
        ...(excludeIds.length ? { must_not: [{ ids: { values: excludeIds } }] } : {}),
      },
    },
  };
}

const searchResponseSchema = z.object({
  took: z.number().nonnegative().optional(),
  timed_out: z.boolean(),
  hits: z.object({
    total: z.object({
      value: z.number().int().nonnegative(),
      relation: z.literal('eq'),
    }),
    hits: z.array(z.object({ _id: z.uuid() })),
  }),
});

export type SalesElasticConfig = {
  url?: string | undefined;
  keyFile?: string | undefined;
  caFile?: string | undefined;
  timeoutMs?: number | undefined;
};

export type SalesSearchHits = {
  ids: string[];
  total: number;
  took_ms: number;
};

export type SalesElasticDocument = {
  id: string;
  [key: string]: unknown;
};

export function createSalesElasticClient(config: SalesElasticConfig = {}) {
  const timeoutMs = config.timeoutMs ?? 4000;

  async function requestJson(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    body?: string,
    contentType = 'application/json',
  ): Promise<{ status: number; data: unknown }> {
    const rawUrl = config.url ?? process.env.ELASTIC_SALES_URL ?? '';
    if (!rawUrl) throw new Error('Missing ELASTIC_SALES_URL');
    const url = new URL(rawUrl);
    const isLoopbackHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !isLoopbackHttp) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Invalid search configuration');
    }

    const keyPath = config.keyFile ?? process.env.ELASTIC_SALES_SEARCH_KEY_FILE;
    const caPath = config.caFile ?? process.env.ELASTIC_CA_FILE;
    const headers: Record<string, string | number> = {
      'Content-Type': contentType,
    };
    if (body !== undefined) headers['Content-Length'] = Buffer.byteLength(body);

    // Hosted: the key arrives as a server env value and TLS uses the system roots. Local: key and private CA files.
    const inlineKey = config.keyFile ? undefined : process.env.ELASTIC_SALES_SEARCH_KEY;
    const key = inlineKey || (keyPath ? await readFile(keyPath, 'utf8') : '');
    if (url.protocol === 'https:' && !key) throw new Error('Missing TLS search configuration');
    if (key) headers.Authorization = 'ApiKey ' + key.trim();
    const ca = url.protocol === 'https:' && caPath ? await readFile(caPath) : undefined;

    const target = new URL(path, url);
    return new Promise((resolve, reject) => {
      const fn = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = fn(
        target,
        {
          method,
          ...(ca ? { ca, rejectUnauthorized: true } : {}),
          signal: AbortSignal.timeout(timeoutMs),
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 2 * 1024 * 1024) {
              res.destroy();
              reject(new Error('Search response too large'));
            } else {
              chunks.push(chunk);
            }
          });
          res.on('error', reject);
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            try {
              resolve({ status: res.statusCode ?? 500, data: raw ? JSON.parse(raw) : null });
            } catch {
              reject(new Error('Invalid search response'));
            }
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error('Search timeout')));
      req.on('error', reject);
      if (body !== undefined) req.end(body);
      else req.end();
    });
  }

  return {
    async search(query: SalesSearchQuery, excludeIds: string[] = []): Promise<SalesSearchHits> {
      try {
        const index = SALES_INDEX_NAMES[query.group];
        const payload = JSON.stringify(buildSalesSearchQuery(query, excludeIds));
        const { status, data } = await requestJson(`/${index}/_search`, 'POST', payload);
        if (status !== 200) throw new Error(`Search status ${status}`);
        const parsed = searchResponseSchema.parse(data);
        if (parsed.timed_out) throw new Error('Search timeout');
        return {
          ids: parsed.hits.hits.map((h) => h._id),
          total: parsed.hits.total.value,
          took_ms: parsed.took ?? 0,
        };
      } catch {
        throw new AppError(503, 'SEARCH_UNAVAILABLE', 'Tìm kiếm tạm thời không khả dụng. Vui lòng thử lại.');
      }
    },

    async ensureIndices(): Promise<void> {
      for (const group of ['products', 'customers', 'orders'] as const) {
        const index = SALES_INDEX_NAMES[group];
        const { status, data } = await requestJson(`/${index}`, 'PUT', JSON.stringify(SALES_INDEX_DEFINITIONS[group]));
        if (status === 200 || status === 201) continue;
        const type = (data as { error?: { type?: string } } | null)?.error?.type;
        if (status === 400 && type === 'resource_already_exists_exception') continue;
        throw new Error(`Failed to ensure index ${index}: ${status}`);
      }
    },

    async reindexGroup(
      group: SearchGroup,
      docs: SalesElasticDocument[],
      options: { refresh?: boolean } = {},
    ): Promise<{ indexed: number; deleted: number }> {
      const index = SALES_INDEX_NAMES[group];
      const refreshParam = options.refresh ? '?refresh=wait_for' : '';
      let indexed = 0;

      if (docs.length > 0) {
        const lines: string[] = [];
        for (const doc of docs) {
          lines.push(JSON.stringify({ index: { _index: index, _id: doc.id } }));
          lines.push(JSON.stringify(doc));
        }
        const ndjson = lines.join('\n') + '\n';
        const { status, data } = await requestJson(`/_bulk${refreshParam}`, 'POST', ndjson, 'application/x-ndjson');
        if (status !== 200 || (data as { errors?: boolean } | null)?.errors) {
          throw new Error(`Bulk index failed for ${index}`);
        }
        indexed = docs.length;
      }

      const activeIds = new Set(docs.map((d) => d.id));
      const { status: searchStatus, data: existingData } = await requestJson(
        `/${index}/_search`,
        'POST',
        JSON.stringify({ size: 10000, _source: false, query: { match_all: {} } }),
      );
      if (searchStatus !== 200) throw new Error(`Failed to scan ${index} for stale docs`);
      const existingHits = (existingData as { hits?: { hits?: Array<{ _id: string }> } })?.hits?.hits ?? [];
      const staleIds = existingHits.map((h) => h._id).filter((id) => !activeIds.has(id));

      if (staleIds.length > 0) {
        const delLines = staleIds.map((id) => JSON.stringify({ delete: { _index: index, _id: id } }));
        const { status: delStatus, data: delData } = await requestJson(
          `/_bulk${refreshParam}`,
          'POST',
          delLines.join('\n') + '\n',
          'application/x-ndjson',
        );
        if (delStatus !== 200 || (delData as { errors?: boolean } | null)?.errors) {
          throw new Error(`Bulk delete failed for ${index}`);
        }
      }

      return { indexed, deleted: staleIds.length };
    },
  };
}
