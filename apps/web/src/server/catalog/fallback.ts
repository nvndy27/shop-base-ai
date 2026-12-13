import 'server-only';
import type { CatalogQuery, CatalogRepository, Product, SearchAdapter, SearchResult } from './contracts';

const pageSize = 40;
const cacheMilliseconds = 5 * 60 * 1000;
let cachedProducts: Product[] | null = null;
let cacheExpires = 0;
let loadingProducts: Promise<Product[]> | null = null;

export function normalize(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLocaleLowerCase('vi');
}

async function loadCatalog(repository: CatalogRepository): Promise<Product[]> {
  if (cachedProducts && Date.now() < cacheExpires) return cachedProducts;
  if (loadingProducts) return loadingProducts;
  loadingProducts = (async () => {
    const categories = await repository.categories();
    const groups = await Promise.all(categories.map(async ({ id }) => {
      const rows: Product[] = [];
      let after = '';
      for (let page = 0; page < 100; page += 1) {
        const batch = await repository.read({ category: id, after, limit: pageSize });
        rows.push(...batch);
        if (batch.length < pageSize) break;
        const nextAfter = batch.at(-1)?.id;
        if (!nextAfter || nextAfter === after) throw new Error('Catalog pagination did not advance');
        after = nextAfter;
      }
      return rows;
    }));
    const products = groups.flat();
    cachedProducts = products;
    cacheExpires = Date.now() + cacheMilliseconds;
    return products;
  })();
  try {
    return await loadingProducts;
  } finally {
    loadingProducts = null;
  }
}

function scoreProduct(product: Product, terms: string[], translated = '') {
  // Vietnamese UI: the translated title is searched too, so Vietnamese keywords find English-titled products.
  const title = normalize(`${product.title} ${translated}`);
  const category = normalize(product.category_name_vi);
  const description = normalize(product.description);
  const features = normalize(product.features.join(' '));
  if (!terms.every(term => `${title} ${category} ${description} ${features}`.includes(term))) return null;
  // A whole-phrase hit in the title outranks scattered word hits ("tai nghe" vs "re-tai-l ... nghe").
  return (terms.length > 1 && title.includes(terms.join(' ')) ? 20 : 0) + terms.reduce((score, term) => score + (title.includes(term) ? 5 : 0) + (category.includes(term) ? 3 : 0)
    + (description.includes(term) ? 1 : 0) + (features.includes(term) ? 1 : 0), 0);
}

function comparePrice(a: Product, b: Product, direction: 1 | -1) {
  if (a.price_usd === null) return b.price_usd === null ? a.id.localeCompare(b.id) : 1;
  if (b.price_usd === null) return -1;
  return direction * (a.price_usd - b.price_usd) || a.id.localeCompare(b.id);
}

type TitleReader = () => Promise<Map<string, { original: string; vi: string }>>;

export function createCatalogFallbackSearch(repository: () => CatalogRepository, titles?: TitleReader): SearchAdapter {
  return {
    async search(query: CatalogQuery, suggest: boolean): Promise<SearchResult> {
      const products = await loadCatalog(repository());
      const terms = normalize(query.q).trim().split(/\s+/).filter(Boolean);
      const translations = query.language === 'vi' && titles ? await titles() : null;
      const matches = products
        .filter(product => !query.category || product.category === query.category)
        .flatMap(product => {
          const translated = translations?.get(product.id);
          const score = terms.length ? scoreProduct(product, terms, translated?.original === product.title ? translated.vi : '') : 0;
          return score === null ? [] : [{ product, score }];
        });
      matches.sort((a, b) => {
        if (query.sort === 'price_asc') return comparePrice(a.product, b.product, 1);
        if (query.sort === 'price_desc') return comparePrice(a.product, b.product, -1);
        if (query.sort === 'rating') return (b.product.average_rating ?? -1) - (a.product.average_rating ?? -1) || a.product.id.localeCompare(b.product.id);
        return b.score - a.score || a.product.id.localeCompare(b.product.id);
      });
      const start = suggest ? 0 : (query.page - 1) * query.limit;
      const limit = suggest ? 6 : query.limit;
      return { ids: matches.slice(start, start + limit).map(match => match.product.id), total: matches.length, engine: 'catalog-fallback' };
    },
  };
}
