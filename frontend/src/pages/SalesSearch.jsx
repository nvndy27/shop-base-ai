import { useState } from 'react';
import { client } from '../auth/client';
import { createApi } from '../auth/api';

const api = createApi(client);
const pageSize = 10;

function describe(group, row) {
  if (group === 'products') return `${row.sku} · ${row.name} · ${Number(row.current_price).toLocaleString('vi-VN')} ₫${row.stock_quantity === undefined ? '' : ` · tồn ${row.stock_quantity}`}`;
  if (group === 'customers') return `${row.code} · ${row.full_name} · ${row.phone}`;
  return `${row.code} · ${row.customer_name ?? row.recipient_name} · ${BigInt(row.total).toLocaleString('vi-VN')} ₫`;
}

// Search failure is reported as an error, never as an empty result.
export default function SalesSearch({ group, label, action, onPick, params = '' }) {
  const [text, setText] = useState('');
  const [state, setState] = useState({ status: 'idle' });

  async function search(page) {
    const q = text.trim();
    if (!q) return setState({ status: 'idle' });
    setState({ status: 'loading' });
    // URLSearchParams leaves `*` bare, which the API client rejects.
    const query = new URLSearchParams({ group, q, page: String(page), page_size: String(pageSize) }).toString().replaceAll('*', '%2A');
    try {
      setState({ status: 'ready', ...await api(`/api/v1/sales/search?${query}${params}`) });
    } catch (reason) { setState({ status: 'error', message: reason.message }); }
  }

  return <div className="internal-sales__form">
    <form className="internal-sales__option-controls" role="search" onSubmit={event => { event.preventDefault(); search(1); }}>
      <label className="internal-sales__field"><span>{label}</span>
        <input type="search" maxLength={120} value={text} onChange={event => setText(event.target.value)} /></label>
      <button disabled={state.status === 'loading'}>Tìm</button>
    </form>
    {state.status === 'loading' && <p role="status">Đang tìm…</p>}
    {state.status === 'error' && <p className="internal-sales__error" role="alert">{state.message}</p>}
    {state.status === 'ready' && (state.items.length === 0 ? <p role="status">Không tìm thấy kết quả. Dữ liệu vừa lưu có thể cần ít phút mới tìm được; xem ngay ở danh sách.</p> : <>
      <ul className="internal-sales__records">{state.items.map(row => <li key={row.id}>
        <p>{describe(group, row)}</p>
        <div className="internal-sales__row-actions"><button type="button" onClick={() => onPick(row)}>{action}</button></div>
      </li>)}</ul>
      <div className="internal-sales__pagination">
        <button type="button" disabled={state.page <= 1} onClick={() => search(state.page - 1)}>Trang trước</button>
        <span>Trang {state.page} · {state.total} kết quả</span>
        <button type="button" disabled={state.page * pageSize >= state.total} onClick={() => search(state.page + 1)}>Trang sau</button>
      </div>
    </>)}
  </div>;
}
