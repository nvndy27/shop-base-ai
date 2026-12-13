import { normalize } from '../catalog/fallback';
import { inputs, outputs, type Operation } from './contracts';

type Rpc = (request: Request | null, operation: Operation, input: unknown) => Promise<unknown>;
type Item = { id: string; title: string; description: string; variants: { price_vnd: number; active: boolean }[] };
const pageSize = 24;
const maxPages = 80;

const words = (value: string) => new Set(normalize(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
const price = (item: Item) => Math.min(...item.variants.filter(variant => variant.active).map(variant => variant.price_vnd));

// Used when Elasticsearch is absent or down. Same rules as the index: every word must be in the title or in the description.
// shortcut: reads every published product (at most 1920) per search; give the hosted BFF a marketplace index when shops outgrow that.
export function createMarketplaceFallbackSearch(rpc: Rpc) {
  return async (input: unknown): Promise<{ ids: string[]; total: number }> => {
    const query = inputs.search.parse(input);
    const items: Item[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const batch = outputs.products.parse(await rpc(null, 'products', { category: query.category, page })) as { items: Item[]; total: number };
      items.push(...batch.items);
      if (batch.items.length < pageSize || items.length >= batch.total) break;
    }
    const terms = [...words(query.q)];
    const has = (text: string) => { const found = words(text); return terms.every(term => found.has(term)); };
    const matches = items.filter(item => item.variants.some(variant => variant.active)).flatMap(item => {
      if (!terms.length) return query.q ? [] : [{ item, score: 0 }];
      const score = has(item.title) ? 2 : has(item.description) ? 1 : 0;
      return score ? [{ item, score }] : [];
    });
    matches.sort((a, b) => (query.sort === 'price_asc' ? price(a.item) - price(b.item)
      : query.sort === 'price_desc' ? price(b.item) - price(a.item) : b.score - a.score) || a.item.id.localeCompare(b.item.id));
    const start = (query.page - 1) * pageSize;
    return { ids: matches.slice(start, start + pageSize).map(match => match.item.id), total: matches.length };
  };
}
