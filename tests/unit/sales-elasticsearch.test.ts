import { describe, expect, it } from 'vitest';
import { AppError } from '@shop/domain';
import {
  normalizeSearchCode,
  normalizeSearchPhone,
  searchQuery,
} from '../../apps/web/src/server/sales/contracts';
import {
  SALES_INDEX_NAMES,
  buildSalesSearchQuery,
} from '../../apps/web/src/server/sales/elasticsearch';
import { createSalesHandler } from '../../apps/web/src/server/sales/http';

describe('sales elasticsearch contracts & query builder', () => {
  it('normalizes codes, SKUs and Vietnamese phone numbers for exact search', () => {
    expect(normalizeSearchCode(' sp-001 ')).toBe('SP-001');
    expect(normalizeSearchCode('tai nghe')).toBeNull();
    expect(normalizeSearchPhone('0912 345 678')).toBe('+84912345678');
    expect(normalizeSearchPhone('+84 912-345-678')).toBe('+84912345678');
    expect(normalizeSearchPhone('abc')).toBeNull();
  });

  it('excludes deleted-but-unsynced ids inside the query so totals match on every page', () => {
    const query = searchQuery.parse({ group: 'customers', q: 'an' });
    expect(JSON.stringify(buildSalesSearchQuery(query, ['x']))).toContain('"must_not":[{"ids":{"values":["x"]}}]');
    expect(JSON.stringify(buildSalesSearchQuery(query))).not.toContain('must_not');
  });

  it('builds private index queries with _source=false, exact boosts and folded Vietnamese fields', () => {
    expect(Object.values(SALES_INDEX_NAMES)).toEqual([
      'sales-products',
      'sales-customers',
      'sales-orders',
    ]);

    const parsedProduct = searchQuery.parse({
      group: 'products',
      q: '  sp-001 ',
      page: '1',
      page_size: '20',
      is_active: 'true',
    });
    const productDsl = buildSalesSearchQuery(parsedProduct) as {
      _source: boolean;
      query: { bool: { must: Array<{ bool?: { should?: unknown[] } }>; filter: unknown[] } };
    };
    expect(productDsl._source).toBe(false);
    expect(productDsl.query.bool.filter).toEqual([{ term: { is_active: true } }]);
    expect(JSON.stringify(productDsl.query.bool.must)).toContain('"sku":{"value":"SP-001","boost":25}');
    expect(JSON.stringify(productDsl.query.bool.must)).toContain('"prefix":{"sku":{"value":"SP-001"}}');

    const parsedCustomer = searchQuery.parse({
      group: 'customers',
      q: '0912 345 678',
    });
    const customerDsl = buildSalesSearchQuery(parsedCustomer);
    expect(JSON.stringify(customerDsl)).toContain('"phone":{"value":"+84912345678","boost":25}');
    expect(JSON.stringify(customerDsl)).toContain('full_name.folded');
  });

  it('routes /api/v1/sales/search with auth, validation and explicit 503 when search is unavailable', async () => {
    const handler = createSalesHandler({
      authenticate: async () => ({ id: 'staff-1' }),
      appOrigin: () => 'http://localhost',
      rpc: async () => ({ ok: true }),
      search: async () => {
        throw new AppError(503, 'SEARCH_UNAVAILABLE', 'Tìm kiếm tạm thời không khả dụng.');
      },
    });

    const bad = await handler(new Request('http://localhost/api/v1/sales/search?group=unknown'));
    expect(bad.status).toBe(422);

    const unavailable = await handler(new Request('http://localhost/api/v1/sales/search?group=products&q=tai+nghe'));
    expect(unavailable.status).toBe(503);
    const body = (await unavailable.json()) as { error: { code: string } };
    expect(body.error.code).toBe('SEARCH_UNAVAILABLE');

    const crudStillWorks = await handler(new Request('http://localhost/api/v1/sales/categories'));
    expect(crudStillWorks.status).toBe(200);
  });
});
