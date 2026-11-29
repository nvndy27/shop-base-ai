import { describe, expect, it, vi } from 'vitest';
import {
  appendUniqueRows,
  getListViewState,
  hasMoreRows,
  loadNextSalesPage,
  requestSalesData,
} from '../../frontend/src/pages/internalSalesState';

describe('internal sales list state', () => {
  it('shows a load failure instead of an empty or stale list', () => {
    expect(getListViewState({ loading: false, failed: true, rows: [] })).toBe('error');
    expect(getListViewState({ loading: false, failed: true, rows: [{ id: 'old' }] })).toBe('error');
    expect(getListViewState({ loading: false, failed: false, rows: [] })).toBe('empty');
  });

  it('keeps initial and refresh 503 responses in the error state', async () => {
    const api = vi.fn()
      .mockRejectedValueOnce(new Error('503 unavailable'))
      .mockRejectedValueOnce(new Error('503 during refresh'));
    const initial = await requestSalesData([api('/api/v1/sales/categories?page=1&page_size=20')]);
    expect(initial.status).toBe('error');
    expect(getListViewState({ loading: false, failed: initial.status === 'error', rows: [] })).toBe('error');

    const refresh = await requestSalesData([api('/api/v1/sales/categories?page=1&page_size=20')]);
    expect(refresh.status).toBe('error');
    expect(getListViewState({ loading: false, failed: refresh.status === 'error', rows: [{ id: 'stale' }] })).toBe('error');
  });

  it('fetches and appends the page containing option 101', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({ id: `item-${index + 1}` }));
    const api = vi.fn().mockResolvedValue({ items: [{ id: 'item-101' }], total: 101 });

    const result = await loadNextSalesPage(api, 'products', 1, firstPage);

    expect(api).toHaveBeenCalledWith('/api/v1/sales/products?page=2&page_size=100');
    expect(result.items).toHaveLength(101);
    expect(result.items[100]).toEqual({ id: 'item-101' });
    expect(hasMoreRows(result.items.length, result.total)).toBe(false);
  });

  it('deduplicates rows when appending retried pages', () => {
    expect(appendUniqueRows([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }])).toEqual([
      { id: 'a' }, { id: 'b' },
    ]);
  });
});
