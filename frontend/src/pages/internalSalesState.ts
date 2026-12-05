export const SALES_OPTION_PAGE_SIZE = 100;

export type ListViewState = 'loading' | 'error' | 'empty' | 'ready';
export type SalesPage<T> = { items: T[]; total: number; page?: number; page_size?: number };
export type SalesApi = <T>(path: string) => Promise<T>;

export function getListViewState<T>({ loading, failed, rows }: {
  loading: boolean;
  failed: boolean;
  rows: T[];
}): ListViewState {
  if (loading) return 'loading';
  if (failed) return 'error';
  return rows.length === 0 ? 'empty' : 'ready';
}

export function hasMoreRows(loaded: number, total: number): boolean {
  return loaded < total;
}

export type SalesRequestResult<T extends unknown[]> =
  | { status: 'success'; values: T }
  | { status: 'error'; message: string };

export async function requestSalesData<const T extends unknown[]>(
  requests: { [Index in keyof T]: Promise<T[Index]> },
): Promise<SalesRequestResult<T>> {
  try {
    const values = await Promise.all(requests) as unknown as T;
    return { status: 'success', values };
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'Không tải được dữ liệu.' };
  }
}

type RowKey = string | number;

export function appendUniqueRows<T>(
  currentRows: T[],
  nextRows: T[],
  keyFor: (row: T) => RowKey = row => String((row as { id?: RowKey }).id ?? ''),
): T[] {
  const seen = new Set(currentRows.map(keyFor));
  return [...currentRows, ...nextRows.filter(row => {
    const key = keyFor(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })];
}

export function salesPageUrl(resource: string, page: number, pageSize = SALES_OPTION_PAGE_SIZE): string {
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  return `/api/v1/sales/${resource}?${query}`;
}

export async function loadNextSalesPage<T>(
  api: SalesApi,
  resource: string,
  currentPage: number,
  currentRows: T[],
  keyFor?: (row: T) => RowKey,
): Promise<SalesPage<T>> {
  const page = currentPage + 1;
  const result = await api<SalesPage<T>>(salesPageUrl(resource, page));
  return {
    ...result,
    items: appendUniqueRows(currentRows, result.items, keyFor),
    page,
  };
}

// Same operation + same payload keeps its request_key until it succeeds, so a
// retry after a lost response cannot apply the order mutation twice.
export function createRequestKeys(newKey: () => string = () => crypto.randomUUID()) {
  const pending = new Map<string, string>();
  return async function send<T>(signature: string, run: (requestKey: string) => Promise<T>): Promise<T> {
    const key = pending.get(signature) ?? newKey();
    pending.set(signature, key);
    const result = await run(key);
    pending.delete(signature);
    return result;
  };
}
