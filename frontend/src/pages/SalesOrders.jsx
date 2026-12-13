import { useEffect, useRef, useState } from 'react';
import { client } from '../auth/client';
import { createApi } from '../auth/api';
import SalesSearch from './SalesSearch.jsx';
import { createRequestKeys, dayBound, getListViewState, hasMoreRows, loadNextSalesPage, salesPageUrl } from './internalSalesState.ts';

const api = createApi(client);
const statusLabels = { DRAFT: 'Nháp', CONFIRMED: 'Đã xác nhận', COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy' };
const emptyDraft = () => ({
  code: '', customer_id: '', warehouse_id: '', note: '', custom: false,
  recipient: { name: '', phone: '', address: '' }, items: [{ product_id: '', quantity: '1' }],
});
const draftOf = order => ({
  code: order.code, customer_id: order.customer_id, warehouse_id: order.warehouse_id, note: order.note ?? '', custom: false,
  recipient: { name: order.recipient_name, phone: order.recipient_phone, address: order.shipping_address },
  items: order.items.map(item => ({ product_id: item.product_id, quantity: String(item.quantity) })),
});
const noFilters = { code: '', status: '', from: '', to: '' };
const time = value => new Date(value).toLocaleString('vi-VN');
const vnd = value => `${BigInt(value).toLocaleString('vi-VN')} ₫`;

function useOptions(resource, onError, query = '', keyFor) {
  const [state, setState] = useState({ items: [], total: 0, page: 1, ready: false });
  useEffect(() => {
    let current = true;
    setState({ items: [], total: 0, page: 1, ready: false });
    if (query !== null) {
      api(`${salesPageUrl(resource, 1)}${query}`)
        .then(result => { if (current) setState({ items: result.items, total: result.total, page: 1, ready: true }); })
        .catch(reason => { if (current) onError(reason.message); });
    }
    return () => { current = false; };
  }, [resource, query, onError]);
  const more = async () => {
    try {
      const pagedApi = path => api(`${path}${query}`);
      const result = await loadNextSalesPage(pagedApi, resource, state.page, state.items, keyFor);
      setState({ items: result.items, total: result.total, page: result.page, ready: true });
    } catch (reason) { onError(reason.message); }
  };
  return { ...state, more: hasMoreRows(state.items.length, state.total) ? more : null };
}

export default function SalesOrders({ customer, onClearCustomer, writable, onError, onNotice }) {
  const [send] = useState(() => createRequestKeys());
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(noFilters);
  const [codeText, setCodeText] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState(null);
  const [draft, setDraft] = useState(emptyDraft);

  const customers = useOptions('customers', onError);
  const warehouses = useOptions('warehouses', onError);
  // Rows chosen from search may not be on the loaded option pages.
  const [found, setFound] = useState({ customers: [], products: [] });
  const stock = useOptions('inventory', onError, draft.warehouse_id ? `&warehouse_id=${draft.warehouse_id}` : null, row => row.product_id);

  useEffect(() => {
    let current = true;
    setLoading(true); setFailed(false); setRows([]); onError('');
    const query = new URLSearchParams({ page: String(page), page_size: '20', ...(filters.status ? { status: filters.status } : {}), ...(filters.code ? { code: filters.code } : {}),
      ...(filters.from ? { from: dayBound(filters.from, 'from') } : {}), ...(filters.to ? { to: dayBound(filters.to, 'to') } : {}),
      ...(customer ? { customer_id: customer.id } : {}) });
    api(`/api/v1/sales/orders?${query}`)
      .then(result => { if (current) { setRows(result.items); setTotal(result.total); } })
      .catch(reason => { if (current) { setFailed(true); setTotal(0); onError(reason.message); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, filters, customer, refresh, onError]);

  // Live stock beside each line shows that a draft has not taken anything out.
  const [lineStock, setLineStock] = useState({});
  useEffect(() => {
    let current = true;
    setLineStock({});
    // shortcut: first 50 lines only, one request each; add a bulk read when orders get that long.
    Promise.all((order?.items ?? []).slice(0, 50).map(item =>
      api(`/api/v1/sales/inventory?${new URLSearchParams({ warehouse_id: order.warehouse_id, product_id: item.product_id, page: '1', page_size: '1' })}`)
        .then(result => [item.product_id, result.items[0]?.quantity ?? 0])))
      .then(entries => { if (current) setLineStock(Object.fromEntries(entries)); })
      .catch(() => {}); // cells stay "—", for example for a role that cannot read inventory
    return () => { current = false; };
  }, [order]);

  async function run(action) {
    setBusy(true); onError(''); onNotice('');
    try { await action(); } catch (reason) { onError(reason.message); }
    finally { setBusy(false); }
  }

  function pickCustomer(row) {
    setFound(value => ({ ...value, customers: [...value.customers.filter(other => other.id !== row.id), row] }));
    set({ customer_id: row.id, custom: false });
  }

  function pickProduct(row) {
    setFound(value => ({ ...value, products: [...value.products.filter(other => other.id !== row.id), row] }));
    setDraft(value => {
      if (value.items.some(item => item.product_id === row.id)) return value;
      const empty = value.items.findIndex(item => !item.product_id);
      return { ...value, items: empty >= 0 ? value.items.map((item, i) => i === empty ? { ...item, product_id: row.id } : item)
        : [...value.items, { product_id: row.id, quantity: '1' }] };
    });
  }

  function show(next) {
    setOrder(next);
    setFound({ customers: [], products: [] });
    setDraft(!next || next.status !== 'DRAFT' ? emptyDraft() : draftOf(next));
  }

  const detail = useRef(null);
  // On narrow screens the detail sits below the whole list, so bring it into view.
  const open = id => run(async () => {
    show(await api(`/api/v1/sales/orders/${id}`));
    detail.current?.scrollIntoView({ block: 'nearest' });
  });

  function mutate(method, path, body, notice) {
    return run(async () => {
      const result = await send(JSON.stringify([method, path, body]),
        request_key => api(path, { method, body: { ...body, request_key } }));
      show(result.deleted ? null : result);
      onNotice(notice);
      setRefresh(value => value + 1);
    });
  }

  function save(event) {
    event.preventDefault();
    const body = {
      customer_id: draft.customer_id, warehouse_id: draft.warehouse_id, note: draft.note || null,
      items: draft.items.map(item => ({ product_id: item.product_id, quantity: Number(item.quantity) })),
      ...(draft.custom ? { recipient: draft.recipient } : {}),
    };
    return order
      ? mutate('PUT', `/api/v1/sales/orders/${order.id}`, body, 'Đã lưu đơn nháp.')
      : mutate('POST', '/api/v1/sales/orders', { code: draft.code, ...body }, 'Đã tạo đơn nháp.');
  }

  function command(action, label, question) {
    if (question && !window.confirm(question)) return;
    const base = `/api/v1/sales/orders/${order.id}`;
    mutate(action === 'delete' ? 'DELETE' : 'POST', action === 'delete' ? base : `${base}/${action}`, {}, label);
  }

  const set = patch => setDraft(value => ({ ...value, ...patch }));
  const setItem = (index, patch) => set({ items: draft.items.map((item, i) => i === index ? { ...item, ...patch } : item) });
  // Lines already on the draft stay selectable even if their product is on an unloaded page.
  const productOptions = new Map([
    ...(order?.items ?? []).map(item => [item.product_id, { label: item.product_name_at_order }]),
    ...found.products.map(row => [row.id, { label: `${row.sku} · ${row.name} · tồn ${row.stock_quantity ?? 0}` }]),
    ...stock.items.map(row => [row.product_id, { label: `${row.sku} · ${row.product_name} · ${row.is_sellable === false ? 'đã ngừng' : `tồn ${row.quantity}`}`, stopped: row.is_sellable === false }]),
  ]);
  const customerOptions = [...new Map([...customers.items, ...found.customers].map(row => [row.id, row])).values()];
  const view = getListViewState({ loading, failed, rows });
  const editable = writable && (!order || order.status === 'DRAFT');
  // Confirm and price refresh act on the saved order, not on what is typed in the form.
  const dirty = order?.status === 'DRAFT' && JSON.stringify(draft) !== JSON.stringify(draftOf(order));
  const picked = customerOptions.find(row => row.id === draft.customer_id);
  const recipient = order && draft.customer_id === order.customer_id ? draftOf(order).recipient
    : picked && { name: picked.full_name, phone: picked.phone, address: picked.address };
  // shortcut: warns once all stock rows of the warehouse are loaded; confirm still checks on the server.
  const notInWarehouse = id => id && stock.ready && !stock.more && !stock.items.some(row => row.product_id === id);
  const filter = patch => { setPage(1); setFilters(value => ({ ...value, ...patch })); };

  return <div className="internal-sales__grid">
    <section className="internal-sales__panel" aria-labelledby="sales-orders-title">
      <div className="internal-sales__list-heading"><h2 id="sales-orders-title">Đơn hàng</h2>
        {writable && <button type="button" disabled={busy} onClick={() => show(null)}>Đơn mới</button>}</div>
      {customer && <p className="internal-sales__callout">Đơn của khách {customer.label}. <button type="button" onClick={onClearCustomer}>Xem tất cả</button></p>}
      <SalesSearch group="orders" label="Tìm đơn (mã, người nhận, sản phẩm)" action="Mở" onPick={row => open(row.id)} />
      <div className="internal-sales__filters">
        <label><span>Trạng thái</span>
          <select value={filters.status} onChange={event => filter({ status: event.target.value })}>
            <option value="">Tất cả</option>
            {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
        <label><span>Từ ngày</span><input type="date" value={filters.from} onChange={event => filter({ from: event.target.value })} /></label>
        <label><span>Đến ngày</span><input type="date" value={filters.to} onChange={event => filter({ to: event.target.value })} /></label>
        <form className="internal-sales__option-controls" onSubmit={event => { event.preventDefault(); filter({ code: codeText.trim() }); }}>
          <label className="internal-sales__field"><span>Đúng mã đơn</span><input value={codeText} onChange={event => setCodeText(event.target.value)} /></label>
          <button disabled={loading}>Lọc mã</button>
        </form>
        <button type="button" disabled={loading} onClick={() => { setCodeText(''); filter(noFilters); }}>Xóa lọc</button>
      </div>
      {view === 'loading' ? <p role="status">Đang tải đơn hàng…</p> :
        view === 'error' ? <p role="status">Không tải được đơn hàng. Thử tải lại.</p> :
        view === 'empty' ? <p>Chưa có đơn hàng ở trang này.</p> :
        <ul className="internal-sales__records">{rows.map(row => <li key={row.id}>
          <div><h3>{row.code}</h3><p>{row.customer_name ?? row.recipient_name} · {vnd(row.total)}</p>
            <p>{row.warehouse_code ? `Kho ${row.warehouse_code} · ` : ''}{time(row.placed_at)}</p>
            <span className={`internal-sales__status is-${row.status}`}>{statusLabels[row.status]}</span></div>
          <div className="internal-sales__row-actions"><button type="button" disabled={busy} onClick={() => open(row.id)}>Mở</button></div>
        </li>)}</ul>}
      <div className="internal-sales__pagination">
        <button type="button" disabled={loading || page <= 1} onClick={() => setPage(value => value - 1)}>Trang trước</button>
        <span>Trang {page} · {total} đơn</span>
        <button type="button" disabled={loading || page * 20 >= total} onClick={() => setPage(value => value + 1)}>Trang sau</button>
        <button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      </div>
    </section>

    <section ref={detail} className="internal-sales__panel internal-sales__form">
      <div className="internal-sales__order-head">
        <h2>{order ? `Đơn ${order.code}` : writable ? 'Tạo đơn nháp' : 'Chọn một đơn để xem'}</h2>
        {order && <span className={`internal-sales__status is-${order.status}`}>{statusLabels[order.status]}</span>}
      </div>
      {order && <>
        {order.status === 'DRAFT' && <p className="internal-sales__callout">Đơn nháp chưa giữ và chưa trừ tồn. Tồn chỉ giảm khi xác nhận.</p>}
        {order.customer_name && <p>Khách: {order.customer_code} · {order.customer_name}<br />Kho xuất: {order.warehouse_code} · {order.warehouse_name}</p>}
        <p>Người nhận: {order.recipient_name} · {order.recipient_phone}<br />{order.shipping_address}</p>
        <p className="internal-sales__hint">{[['Tạo', order.placed_at], ['Xác nhận', order.confirmed_at], ['Hoàn tất', order.completed_at], ['Hủy', order.cancelled_at]]
          .filter(([, value]) => value).map(([label, value]) => `${label} ${time(value)}`).join(' · ')}</p>
        <div className="internal-sales__table-wrap"><table>
          <thead><tr><th>Sản phẩm</th><th className="is-number">SL</th><th className="is-number">Tồn tại kho</th><th className="is-number">Đơn giá</th><th className="is-number">Thành tiền</th></tr></thead>
          <tbody>{order.items.map(item => <tr key={item.product_id}><td>{item.product_name_at_order}</td>
            <td className="is-number">{item.quantity}</td><td className="is-number">{lineStock[item.product_id] ?? '—'}</td>
            <td className="is-number">{vnd(item.unit_price)}</td><td className="is-number">{vnd(item.line_total)}</td></tr>)}</tbody>
        </table></div>
        <p className="internal-sales__total"><span>Tổng đơn</span><strong>{vnd(order.total)}</strong></p>
        {dirty && <p className="internal-sales__callout" role="status">Có thay đổi chưa lưu. Lưu đơn nháp trước khi xác nhận hoặc lấy giá mới.</p>}
        {writable && <div className="internal-sales__actions">
          {order.status === 'DRAFT' && <>
            <button type="button" className="internal-sales__primary" disabled={busy || dirty} onClick={() => command('confirm', 'Đã xác nhận đơn và trừ tồn.', 'Xác nhận đơn đã lưu và trừ tồn kho?')}>Xác nhận</button>
            <button type="button" disabled={busy || dirty} onClick={() => command('refresh-prices', 'Đã lấy giá hiện tại.')}>Lấy giá mới</button>
            <button type="button" disabled={busy} onClick={() => command('delete', 'Đã xóa đơn nháp.', 'Xóa đơn nháp?')}>Xóa nháp</button>
          </>}
          {order.status === 'CONFIRMED' && <button type="button" className="internal-sales__primary" disabled={busy} onClick={() => command('complete', 'Đã hoàn tất đơn.', 'Hoàn tất đơn? Không thể hủy sau đó.')}>Hoàn tất</button>}
          {(order.status === 'DRAFT' || order.status === 'CONFIRMED') && <button type="button" disabled={busy} onClick={() => command('cancel', 'Đã hủy đơn.', 'Hủy đơn? Không thể mở lại.')}>Hủy đơn</button>}
        </div>}
      </>}

      {editable && <>
        <SalesSearch group="customers" label="Tìm khách (mã, tên, điện thoại)" action="Chọn" params="&is_active=true" onPick={pickCustomer} />
        {draft.warehouse_id
          ? <SalesSearch key={draft.warehouse_id} group="products" label="Tìm sản phẩm (SKU, tên)" action="Thêm vào đơn"
            params={`&is_active=true&warehouse_id=${draft.warehouse_id}`} onPick={pickProduct} />
          : <p className="internal-sales__hint">Chọn kho xuất để tìm sản phẩm.</p>}
      </>}

      {editable && <form className="internal-sales__form" noValidate onSubmit={save}>
        {order && <h3>Sửa đơn nháp</h3>}
        {!order && <label className="internal-sales__field"><span>Mã đơn</span>
          <input required value={draft.code} disabled={busy} onChange={event => set({ code: event.target.value })} /></label>}
        <label className="internal-sales__field"><span>Khách hàng</span>
          <select required value={draft.customer_id} disabled={busy} onChange={event => set({ customer_id: event.target.value, custom: false })}>
            <option value="">Chọn khách hàng</option>
            {order && !customerOptions.some(row => row.id === order.customer_id) && <option value={order.customer_id}>{order.customer_name ? `${order.customer_code} · ${order.customer_name}` : 'Khách hiện tại của đơn'}</option>}
            {customerOptions.map(row => <option key={row.id} value={row.id} disabled={!row.is_active}>{row.code} · {row.full_name}</option>)}
          </select></label>
        {customers.more && <button type="button" onClick={customers.more}>Tải thêm khách hàng</button>}
        <label className="internal-sales__field"><span>Kho xuất</span>
          <select required value={draft.warehouse_id} disabled={busy} onChange={event => set({ warehouse_id: event.target.value,
            // Selections from another warehouse would stay in state but vanish from the list.
            items: draft.items.map(item => order?.items.some(saved => saved.product_id === item.product_id) ? item : { ...item, product_id: '' }) })}>
            <option value="">Chọn kho</option>
            {order && !warehouses.items.some(row => row.id === order.warehouse_id) && <option value={order.warehouse_id}>{order.warehouse_name ? `${order.warehouse_code} · ${order.warehouse_name}` : 'Kho hiện tại của đơn'}</option>}
            {warehouses.items.map(row => <option key={row.id} value={row.id} disabled={!row.is_active}>{row.code} · {row.name}</option>)}
          </select></label>
        {warehouses.more && <button type="button" onClick={warehouses.more}>Tải thêm kho</button>}
        {draft.items.map((item, index) => <div className="internal-sales__option-controls" key={index}>
          <label className="internal-sales__field"><span>Sản phẩm dòng {index + 1}</span>
            <select required value={item.product_id} disabled={busy || !draft.warehouse_id} onChange={event => setItem(index, { product_id: event.target.value })}>
              <option value="">Chọn sản phẩm</option>
              {[...productOptions].map(([id, { label, stopped }]) => <option key={id} value={id}
                disabled={stopped || draft.items.some((other, i) => i !== index && other.product_id === id)}>{label}</option>)}
            </select>
            {notInWarehouse(item.product_id) && <small>Chưa phân bổ ở kho này: lưu nháp được nhưng không xác nhận được.</small>}</label>
          <label className="internal-sales__field"><span>Số lượng</span>
            <input type="number" required min="1" max="1000000" step="1" value={item.quantity} disabled={busy} onChange={event => setItem(index, { quantity: event.target.value })} /></label>
          <button type="button" disabled={busy || draft.items.length === 1} onClick={() => set({ items: draft.items.filter((_, i) => i !== index) })}>Bỏ dòng</button>
        </div>)}
        <div className="internal-sales__actions">
          <button type="button" disabled={busy || draft.items.length >= 1000} onClick={() => set({ items: [...draft.items, { product_id: '', quantity: '1' }] })}>Thêm dòng</button>
          {stock.more && <button type="button" onClick={stock.more}>Tải thêm sản phẩm trong kho ({stock.items.length}/{stock.total})</button>}
        </div>
        <label><input type="checkbox" checked={draft.custom} disabled={busy} onChange={event => set({ custom: event.target.checked,
          ...(event.target.checked && recipient ? { recipient } : {}) })} /> Nhập người nhận khác</label>
        {!draft.custom && <p className="internal-sales__hint">{recipient
          ? <>Người nhận sau khi lưu: {recipient.name} · {recipient.phone}<br />{recipient.address}</> : 'Người nhận lấy theo hồ sơ khách.'}</p>}
        {draft.custom && [['name', 'Tên người nhận'], ['phone', 'Điện thoại nhận'], ['address', 'Địa chỉ nhận']].map(([key, label]) =>
          <label className="internal-sales__field" key={key}><span>{label}</span>
            <input required value={draft.recipient[key]} disabled={busy} onChange={event => set({ recipient: { ...draft.recipient, [key]: event.target.value } })} /></label>)}
        <label className="internal-sales__field"><span>Ghi chú</span>
          <textarea value={draft.note} disabled={busy} onChange={event => set({ note: event.target.value })} /></label>
        <p className="internal-sales__hint">Đơn nháp không giữ hoặc trừ tồn. Giá lấy từ máy chủ. Hãy lưu trước khi xác nhận.</p>
        <button className="internal-sales__primary" disabled={busy}>{busy ? 'Đang xử lý…' : 'Lưu đơn nháp'}</button>
      </form>}
    </section>
  </div>;
}
