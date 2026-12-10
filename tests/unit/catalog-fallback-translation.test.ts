import { expect, it } from 'vitest';
import { createCatalogFallbackSearch } from '../../apps/web/src/server/catalog/fallback';
import type { CatalogQuery, CatalogRepository, Product } from '../../apps/web/src/server/catalog/contracts';
const make = (id: string, title: string): Product => ({ id, title, category: 'Electronics', category_name_vi: 'Điện tử', description: '', features: [], image_urls: ['https://m.media-amazon.com/x.jpg'], price_usd: 10, currency: 'USD', store_name: 'S', average_rating: null });
const products = [make('B000000000', 'Retail Box'), make('B000000001', 'Bluetooth Headphones X100'), make('B000000002', 'Practical Modern Basketball')];
const repository: CatalogRepository = {
  categories: async () => [{ id: 'Electronics', name: 'Điện tử', products: 3 }],
  read: async ({ after = '' }) => products.filter(p => p.id > after),
};
const titles = async () => new Map([['B000000000', { original: 'Retail Box', vi: 'Hộp nghe bán lẻ' }], ['B000000001', { original: 'Bluetooth Headphones X100', vi: 'Tai nghe Bluetooth X100' }],
  ['B000000002', { original: 'Old title', vi: 'Bóng rổ hiện đại' }]]);
const query = (q: string, language: 'vi' | 'en'): CatalogQuery => ({ language, q, category: '', after: '', page: 1, limit: 24, sort: 'relevance' });
const search = createCatalogFallbackSearch(() => repository, titles);
it('finds English-titled products by Vietnamese words (with or without accents) only in Vietnamese mode', async () => {
  // B000000000 only matches the scattered words (re-tai-l, nghe), so the exact phrase ranks first.
  expect((await search.search(query('tai nghe', 'vi'), false)).ids).toEqual(['B000000001', 'B000000000']);
  expect((await search.search(query('TAI NGHE bluetooth', 'vi'), false)).ids).toEqual(['B000000001']);
  expect((await search.search(query('tai nghe', 'en'), false)).total).toBe(0);
  expect((await search.search(query('headphones', 'vi'), false)).ids).toEqual(['B000000001']);
});
it('ignores a translation whose original title no longer matches the product', async () => {
  expect((await search.search(query('bóng rổ', 'vi'), false)).total).toBe(0);
});
