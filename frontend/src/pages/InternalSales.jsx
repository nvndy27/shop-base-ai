import { useEffect, useRef, useState } from 'react';
import { client } from '../auth/client';
import { createApi } from '../auth/api';
import { useSalesRole } from '../auth/useSalesRole';
import { canWrite, dayBound, getListViewState, hasMoreRows, loadNextSalesPage, requestSalesData, SALES_OPTION_PAGE_SIZE } from './internalSalesState.ts';
import SalesOrders from './SalesOrders.jsx';
import SalesSearch from './SalesSearch.jsx';
import './InternalSales.css';

const api = createApi(client);
const sections = {
  categories: ['Danh mục', 'Nhóm sản phẩm. Mã danh mục không trùng, kể cả khi đã ngừng.'],
  products: ['Sản phẩm', 'SKU, đơn vị và giá bán. Số tồn được quản lý riêng theo từng kho.'],
  customers: ['Khách hàng', 'Hồ sơ người mua, không cần tài khoản đăng nhập.'],
  warehouses: ['Kho', 'Nơi xuất hàng. Mỗi đơn chỉ xuất từ một kho.'],
  inventory: ['Tồn kho', 'Phân bổ, nhập, xuất, điều chỉnh. Mọi thay đổi đều có lịch sử.'],
  orders: ['Đơn hàng', 'Lập đơn nháp, xác nhận để trừ tồn, hoàn tất hoặc hủy.'],
};
const navGroups = [
  ['Dữ liệu nền', ['categories', 'products', 'customers', 'warehouses']],
  ['Vận hành', ['inventory', 'orders']],
];
const movementLabels = { IN: 'Nhập', OUT: 'Xuất', ADJUSTMENT: 'Điều chỉnh', SALE: 'Bán', CANCEL: 'Hoàn do hủy' };

function emptyForm(resource) {
  return {
    categories: { code: '', name: '', description: '' },
    products: { sku: '', category_id: '', name: '', description: '', unit: '', current_price: '0' },
    customers: { code: '', full_name: '', phone: '', email: '', address: '' },
    warehouses: { code: '', name: '', address: '' },
  }[resource];
}

function fieldsFor(resource) {
  return {
    categories: [
      ['code', 'Mã danh mục', 'text'], ['name', 'Tên danh mục', 'text'],
      ['description', 'Mô tả', 'textarea'],
    ],
    products: [
      ['sku', 'SKU', 'text'], ['category_id', 'Danh mục', 'category'],
      ['name', 'Tên sản phẩm', 'text'], ['description', 'Mô tả', 'textarea'],
      ['unit', 'Đơn vị tính', 'text'], ['current_price', 'Giá bán (VND)', 'number'],
    ],
    customers: [
      ['code', 'Mã khách hàng', 'text'], ['full_name', 'Họ tên', 'text'],
      ['phone', 'Điện thoại', 'tel'], ['email', 'Email', 'email'], ['address', 'Địa chỉ', 'text'],
    ],
    warehouses: [
      ['code', 'Mã kho', 'text'], ['name', 'Tên kho', 'text'], ['address', 'Địa chỉ', 'text'],
    ],
  }[resource];
}

function primaryLabel(resource, row) {
  if (resource === 'products') return `${row.sku} · ${row.name}`;
  if (resource === 'customers') return `${row.code} · ${row.full_name}`;
  return `${row.code} · ${row.name}`;
}

export default function InternalSales() {
  const { role, loading } = useSalesRole();
  if (loading) return <div className="container"><p role="status">Đang kiểm tra quyền…</p></div>;
  if (role === null) return <div className="container internal-sales__denied">
    <h1>Bán hàng nội bộ</h1>
    <p role="alert">Tài khoản này không có quyền vào phần bán hàng nội bộ. Nhờ quản lý cấp quyền, hoặc đăng nhập bằng tài khoản nhân viên.</p>
  </div>;
  return <SalesWorkspace role={role} />;
}

function SalesWorkspace({ role }) {
  const [resource, setResource] = useState('categories');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState([]);
  const [categoryPage, setCategoryPage] = useState(1);
  const [categoryTotal, setCategoryTotal] = useState(0);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [categoryLoadError, setCategoryLoadError] = useState('');
  const [categoryMoreError, setCategoryMoreError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm('categories'));
  const [orderCustomer, setOrderCustomer] = useState(null);

  // The form sits above a list that can be several screens long.
  const formPanel = useRef(null);
  useEffect(() => { if (editing) formPanel.current?.scrollIntoView({ block: 'start' }); }, [editing]);

  // An old "Đã lưu" beside a newer action reads as that action's result.
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (resource === 'inventory' || resource === 'orders') return undefined;
    let current = true;
    setLoading(true);
    setLoadFailed(false);
    setRows([]);
    setError('');
    const query = new URLSearchParams({ page: String(page), page_size: '20' });
    requestSalesData([api(`/api/v1/sales/${resource}?${query}`)])
      .then(result => {
        if (!current) return;
        if (result.status === 'error') { setLoadFailed(true); setError(result.message); return; }
        setRows(result.values[0].items);
        setTotal(result.values[0].total ?? null);
      })
      .finally(() => { if (current) setLoading(false); });
    if (resource === 'products') {
      setCategories([]);
      setCategoryPage(1);
      setCategoryTotal(0);
      setCategoryLoading(true);
      setCategoryLoadError('');
      setCategoryMoreError('');
      api(`/api/v1/sales/categories?page=1&page_size=${SALES_OPTION_PAGE_SIZE}`)
        .then(result => { if (current) { setCategories(result.items); setCategoryTotal(result.total); } })
        .catch(reason => { if (current) { setCategoryLoadError(reason.message); setError(reason.message); } })
        .finally(() => { if (current) setCategoryLoading(false); });
    }
    return () => { current = false; };
  }, [resource, page, refresh]);

  async function loadMoreCategories() {
    setCategoryLoading(true);
    setCategoryMoreError('');
    try {
      const result = await loadNextSalesPage(api, 'categories', categoryPage, categories);
      setCategories(result.items);
      setCategoryPage(result.page);
      setCategoryTotal(result.total);
    } catch (reason) {
      setCategoryMoreError(reason.message);
      setError(reason.message);
    } finally {
      setCategoryLoading(false);
    }
  }

  function chooseResource(next) {
    setResource(next);
    setOrderCustomer(null);
    setPage(1);
    setEditing(null);
    setForm(emptyForm(next) ?? {});
    setError('');
    setNotice('');
  }

  function showOrdersOf(row) {
    chooseResource('orders');
    setOrderCustomer({ id: row.id, label: primaryLabel('customers', row) });
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const payload = { ...form };
    if (resource === 'products') payload.current_price = payload.current_price === '' ? null : Number(payload.current_price);
    if (resource === 'categories') payload.description = payload.description || null;
    if (resource === 'products') payload.description = payload.description || null;
    if (resource === 'customers') payload.email = payload.email || null;
    try {
      await api(`/api/v1/sales/${resource}${editing ? `/${editing.id}` : ''}`, {
        method: editing ? 'PUT' : 'POST', body: payload,
      });
      // Lists run oldest first, so a new row is on the last page.
      if (!editing && total !== null) setPage(Math.ceil((total + 1) / 20));
      setEditing(null);
      setForm(emptyForm(resource));
      setNotice('Đã lưu dữ liệu.');
      setRefresh(value => value + 1);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(row) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/v1/sales/${resource}/${row.id}/active`, {
        method: 'PATCH', body: { is_active: !row.is_active },
      });
      setNotice('Đã cập nhật trạng thái.');
      setRefresh(value => value + 1);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  async function remove(row) {
    if (!window.confirm(`Xóa ${primaryLabel(resource, row)}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/v1/sales/${resource}/${row.id}`, { method: 'DELETE' });
      setNotice('Đã xóa dữ liệu.');
      setRefresh(value => value + 1);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  function edit(row) {
    setEditing(row);
    setForm(Object.fromEntries(fieldsFor(resource).filter(([key]) => key !== 'category_id' || resource === 'products')
      .map(([key]) => [key, row[key] ?? ''])));
    if (resource === 'products') setForm({
      sku: row.sku, category_id: row.category_id, name: row.name,
      description: row.description ?? '', unit: row.unit, current_price: String(row.current_price),
    });
    setError(''); setNotice('');
  }

  const title = sections[resource][0];
  const writable = canWrite(role, resource);
  const locked = busy || !writable;
  const recordsState = getListViewState({ loading, failed: loadFailed, rows });
  return <div className="internal-sales container">
    <aside className="internal-sales__side">
      <p className="internal-sales__side-title">Bán hàng nội bộ</p>
      <nav className="internal-sales__tabs" aria-label="Nhóm dữ liệu bán hàng">
        {navGroups.map(([group, keys]) => <div key={group} role="group" aria-label={group}>
          <p aria-hidden="true">{group}</p>
          {keys.map(key => <button key={key} type="button" aria-pressed={resource === key}
            className={resource === key ? 'is-selected' : ''} onClick={() => chooseResource(key)}>{sections[key][0]}</button>)}
        </div>)}
      </nav>
    </aside>

    <div className="internal-sales__content" onSubmitCapture={() => setNotice('')}>
    <header className="internal-sales__header">
      <h1>{title}</h1>
      <p>{sections[resource][1]}</p>
    </header>

    <div className="internal-sales__messages" aria-live="polite">
      {error && <p className="internal-sales__error" role="alert">{error} <button type="button" onClick={() => setError('')}>Đóng</button></p>}
      {notice && <p className="internal-sales__notice" role="status">{notice}</p>}
    </div>

    {(resource === 'products' || resource === 'customers') && <section className="internal-sales__panel">
      <SalesSearch key={resource} group={resource} label={`Tìm ${title.toLowerCase()}`} action="Mở chi tiết" onPick={edit} />
    </section>}

    {resource === 'orders' ? <SalesOrders key={orderCustomer?.id ?? 'all'} customer={orderCustomer} onClearCustomer={() => setOrderCustomer(null)}
      writable={writable} onError={setError} onNotice={setNotice} /> :
    resource === 'inventory' ? <InventoryPanel writable={writable} onError={setError} onNotice={setNotice} /> : <div className="internal-sales__grid">
      {(writable || editing) && <form ref={formPanel} className="internal-sales__panel internal-sales__form" noValidate onSubmit={save}>
        <h2>{!writable ? `Chi tiết ${title.toLowerCase()}` : editing ? `Sửa ${title.toLowerCase()}` : `Thêm ${title.toLowerCase()}`}</h2>
        {fieldsFor(resource).map(([key, label, type]) => <label className="internal-sales__field" key={key}>
          <span>{label}</span>
          {type === 'textarea' ? <textarea value={form[key] ?? ''} disabled={locked}
            onChange={event => setForm(value => ({ ...value, [key]: event.target.value }))} /> :
          type === 'category' ? <select required value={form[key] ?? ''} disabled={locked || categoryLoading || Boolean(categoryLoadError) || categories.length === 0}
            onChange={event => setForm(value => ({ ...value, [key]: event.target.value }))}>
            <option value="">Chọn danh mục</option>{categories.map(category => <option key={category.id} value={category.id}
              disabled={!category.is_active && category.id !== form.category_id}>{category.code} · {category.name}{category.is_active ? '' : ' · Ngừng'}
            </option>)}
          </select> : <input required={key !== 'description' && key !== 'email'} type={type}
            min={type === 'number' ? '0' : undefined} step={type === 'number' ? '1' : undefined}
            value={form[key] ?? ''} disabled={locked || (editing && resource === 'customers' && key === 'code')}
            onChange={event => setForm(value => ({ ...value, [key]: event.target.value }))} />}
        </label>)}
        {resource === 'products' && categoryLoadError && <p className="internal-sales__error" role="alert">Không tải được danh sách danh mục.</p>}
        {resource === 'products' && categoryMoreError && <p className="internal-sales__error" role="alert">Không tải thêm được danh mục. Có thể thử lại.</p>}
        {resource === 'products' && !categoryLoadError && categories.length === 0 && !categoryLoading &&
          <p className="internal-sales__hint">Tạo danh mục đang hoạt động trước khi thêm sản phẩm.</p>}
        {resource === 'products' && hasMoreRows(categories.length, categoryTotal) &&
          <div className="internal-sales__option-controls"><span>Đã tải {categories.length} / {categoryTotal} danh mục</span>
            <button type="button" disabled={categoryLoading || busy} onClick={loadMoreCategories}>
              {categoryLoading ? 'Đang tải…' : 'Tải thêm danh mục'}
            </button>
          </div>}
        <div className="internal-sales__actions">
          {writable && <button className="internal-sales__primary" disabled={busy || (resource === 'products' && (categories.length === 0 || categoryLoading || Boolean(categoryLoadError)))}>{busy ? 'Đang lưu…' : 'Lưu'}</button>}
          {editing && <button type="button" disabled={busy} onClick={() => { setEditing(null); setForm(emptyForm(resource)); }}>{writable ? 'Hủy sửa' : 'Đóng'}</button>}
        </div>
      </form>}

      <section className="internal-sales__panel" aria-labelledby="sales-records-title">
        <div className="internal-sales__list-heading"><h2 id="sales-records-title">{title}</h2>
          <button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>Tải lại</button></div>
        {recordsState === 'loading' ? <p role="status">Đang tải dữ liệu…</p> :
          recordsState === 'error' ? <p role="status">Không tải được danh sách. Thử tải lại.</p> :
          recordsState === 'empty' ? <p>Chưa có dữ liệu ở trang này.</p> :
          <ul className="internal-sales__records">{rows.map(row => <li key={row.id}>
            <div><h3>{primaryLabel(resource, row)}</h3>
              <p>{resource === 'products' ? `${row.unit} · ${Number(row.current_price).toLocaleString('vi-VN')} ₫` :
                resource === 'customers' ? `${row.phone}${row.email ? ` · ${row.email}` : ''}` : row.address ?? row.description ?? '—'}</p>
              <span className={`internal-sales__badge ${row.is_active ? 'is-active' : ''}`}>{row.is_active ? 'Đang hoạt động' : 'Ngừng hoạt động'}</span>
            </div>
            <div className="internal-sales__row-actions">
              <button type="button" disabled={busy} onClick={() => edit(row)}>{writable ? 'Sửa' : 'Xem'}</button>
              {resource === 'customers' && <button type="button" disabled={busy} onClick={() => showOrdersOf(row)}>Xem đơn</button>}
              {writable && <>
                <button type="button" disabled={busy} onClick={() => toggleActive(row)}>{row.is_active ? 'Ngừng' : 'Kích hoạt'}</button>
                <button type="button" disabled={busy} onClick={() => remove(row)}>Xóa</button>
              </>}
            </div>
          </li>)}</ul>}
        <div className="internal-sales__pagination">
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Trang trước</button>
          <span>Trang {page}{total === null ? '' : ` · ${total} dòng`}</span>
          <button type="button" disabled={loading || (total === null ? rows.length < 20 : page * 20 >= total)} onClick={() => setPage(value => value + 1)}>Trang sau</button>
        </div>
      </section>
    </div>}
    </div>
  </div>;
}

function InventoryPanel({ writable, onError, onNotice }) {
  const [inventory, setInventory] = useState([]);
  const [movements, setMovements] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [movementOptions, setMovementOptions] = useState([]);
  const [inventoryTotal, setInventoryTotal] = useState(0);
  const [movementTotal, setMovementTotal] = useState(0);
  const [warehouseTotal, setWarehouseTotal] = useState(0);
  const [productTotal, setProductTotal] = useState(0);
  const [movementOptionsTotal, setMovementOptionsTotal] = useState(0);
  const [inventoryPage, setInventoryPage] = useState(1);
  const [movementPage, setMovementPage] = useState(1);
  const [warehousePage, setWarehousePage] = useState(1);
  const [productPage, setProductPage] = useState(1);
  const [movementOptionsPage, setMovementOptionsPage] = useState(1);
  const [filters, setFilters] = useState({ warehouse_id: '', product_id: '', from: '', to: '', order_code: '' });
  const [orderCode, setOrderCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [optionsMoreError, setOptionsMoreError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [allocation, setAllocation] = useState({ warehouse_id: '', product_id: '' });
  const [movement, setMovement] = useState({ warehouse_id: '', product_id: '', movement_type: 'IN', quantity_delta: '1', reason: '', request_key: crypto.randomUUID() });

  useEffect(() => {
    let current = true;
    setLoading(true); setLoadFailed(false); setLoadError('');
    setInventory([]); setInventoryTotal(0); setMovements([]); setMovementTotal(0);
    const inventoryParams = new URLSearchParams({ page: String(inventoryPage), page_size: '100' });
    const movementParams = new URLSearchParams({ page: String(movementPage), page_size: '20' });
    for (const [key,value] of Object.entries(filters)) {
      if (!value) continue;
      if (key === 'from' || key === 'to') {
        movementParams.set(key, dayBound(value, key));
      } else if (key === 'order_code') {
        movementParams.set(key, value);
      } else {
        inventoryParams.set(key, value);
        movementParams.set(key, value);
      }
    }
    requestSalesData([
      api(`/api/v1/sales/inventory?${inventoryParams}`),
      api(`/api/v1/sales/inventory/movements?${movementParams}`),
    ]).then(result => {
      if (!current) return;
      if (result.status === 'error') { setLoadFailed(true); setLoadError(result.message); return; }
      const [stock, ledger] = result.values;
      setInventory(stock.items); setInventoryTotal(stock.total); setMovements(ledger.items); setMovementTotal(ledger.total);
    })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [refresh, filters, inventoryPage, movementPage]);

  useEffect(() => {
    let current = true;
    setOptionsLoading(true); setOptionsError(''); setOptionsMoreError('');
    setWarehouses([]); setProducts([]); setMovementOptions([]);
    setWarehousePage(1); setProductPage(1); setMovementOptionsPage(1);
    setWarehouseTotal(0); setProductTotal(0); setMovementOptionsTotal(0);
    Promise.all([
      api(`/api/v1/sales/warehouses?page=1&page_size=${SALES_OPTION_PAGE_SIZE}`),
      api(`/api/v1/sales/products?page=1&page_size=${SALES_OPTION_PAGE_SIZE}`),
      api(`/api/v1/sales/inventory?page=1&page_size=${SALES_OPTION_PAGE_SIZE}`),
    ]).then(([warehouseRows, productRows, inventoryRows]) => {
      if (!current) return;
      setWarehouses(warehouseRows.items); setWarehouseTotal(warehouseRows.total);
      setProducts(productRows.items); setProductTotal(productRows.total);
      setMovementOptions(inventoryRows.items); setMovementOptionsTotal(inventoryRows.total);
    }).catch(reason => { if (current) setOptionsError(reason.message); })
      .finally(() => { if (current) setOptionsLoading(false); });
    return () => { current = false; };
  }, [refresh]);

  async function loadMoreOptions(kind) {
    setOptionsLoading(true); setOptionsMoreError('');
    try {
      if (kind === 'warehouses') {
        const result = await loadNextSalesPage(api, 'warehouses', warehousePage, warehouses);
        setWarehouses(result.items); setWarehousePage(result.page); setWarehouseTotal(result.total);
      } else if (kind === 'products') {
        const result = await loadNextSalesPage(api, 'products', productPage, products);
        setProducts(result.items); setProductPage(result.page); setProductTotal(result.total);
      } else {
        const keyFor = row => `${row.warehouse_id}:${row.product_id}`;
        const result = await loadNextSalesPage(api, 'inventory', movementOptionsPage, movementOptions, keyFor);
        setMovementOptions(result.items); setMovementOptionsPage(result.page); setMovementOptionsTotal(result.total);
      }
    } catch (reason) {
      setOptionsMoreError(reason.message);
    } finally {
      setOptionsLoading(false);
    }
  }

  async function allocate(event) {
    event.preventDefault(); setBusy(true); onError(''); onNotice('');
    try {
      const result = await api('/api/v1/sales/inventory', { method: 'POST', body: allocation });
      onNotice(result.created ? 'Đã phân bổ cặp kho–sản phẩm với tồn ban đầu bằng 0.' : 'Cặp kho–sản phẩm đã được phân bổ trước đó.');
      setRefresh(value => value + 1);
    } catch (reason) { onError(reason.message); }
    finally { setBusy(false); }
  }

  async function recordMovement(event) {
    event.preventDefault(); setBusy(true); onError(''); onNotice('');
    const rawDelta = Number(movement.quantity_delta);
    const payload = {
      ...movement,
      quantity_delta: movement.movement_type === 'OUT' ? -Math.abs(rawDelta) : rawDelta,
    };
    try {
      const result = await api('/api/v1/sales/inventory/movements', { method: 'POST', body: payload });
      onNotice(result.replayed ? 'Yêu cầu đã được ghi nhận trước đó; không thay đổi tồn.' : 'Đã ghi biến động kho.');
      setMovement(value => ({ ...value, quantity_delta: '1', reason: '', request_key: crypto.randomUUID() }));
      setRefresh(value => value + 1);
    } catch (reason) {
      if (reason.code === 'IDEMPOTENCY_CONFLICT') {
        // The earlier slip was stored although its response was lost; a new key lets the next one through.
        setMovement(value => ({ ...value, request_key: crypto.randomUUID() }));
        setRefresh(value => value + 1);
        onError('Phiếu trước đã được ghi dù mất phản hồi, nội dung vừa sửa chưa được ghi. Xem lịch sử bên dưới; nếu vẫn cần phiếu mới thì bấm ghi lại.');
      } else onError(reason.message);
    }
    finally { setBusy(false); }
  }

  const activeWarehouses = warehouses.filter(row => row.is_active);
  const activeProducts = products.filter(row => row.is_active);
  const inventoryView = getListViewState({ loading, failed: loadFailed, rows: inventory });
  const movementView = getListViewState({ loading, failed: loadFailed, rows: movements });

  async function removeAllocation(row) {
    if (!window.confirm(`Bỏ phân bổ ${row.sku} khỏi kho ${row.warehouse_code}?`)) return;
    setBusy(true); onError(''); onNotice('');
    try {
      await api('/api/v1/sales/inventory', { method: 'DELETE', body: { warehouse_id: row.warehouse_id, product_id: row.product_id } });
      setRefresh(value => value + 1);
      onNotice('Đã bỏ phân bổ.');
    } catch (reason) { onError(reason.message); }
    finally { setBusy(false); }
  }

  return <div className="internal-sales__inventory">
    {loadError && <p className="internal-sales__error" role="alert">Không tải được tồn kho hoặc lịch sử. {loadError}</p>}
    {optionsError && <p className="internal-sales__error" role="alert">Không tải được danh sách lựa chọn. Thử tải lại để tải lại trang đầu.</p>}
    {optionsMoreError && <p className="internal-sales__error" role="alert">Không tải thêm được danh sách lựa chọn. Có thể thử lại.</p>}
    {writable && <div className="internal-sales__grid">
      <form className="internal-sales__panel internal-sales__form" noValidate onSubmit={allocate}>
        <h2>Phân bổ sản phẩm vào kho</h2>
        <label className="internal-sales__field"><span>Kho</span><select required value={allocation.warehouse_id}
          disabled={optionsLoading || Boolean(optionsError) || loadFailed}
          onChange={event => setAllocation(value => ({ ...value, warehouse_id: event.target.value }))}>
          <option value="">Chọn kho</option>{activeWarehouses.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
        </select></label>
        <div className="internal-sales__option-controls"><span>Đã tải {warehouses.length} / {warehouseTotal} kho</span>
          {hasMoreRows(warehouses.length, warehouseTotal) && <button type="button" disabled={optionsLoading || Boolean(optionsError)} onClick={() => loadMoreOptions('warehouses')}>
            {optionsLoading ? 'Đang tải…' : 'Tải thêm kho'}
          </button>}
        </div>
        <label className="internal-sales__field"><span>Sản phẩm</span><select required value={allocation.product_id}
          disabled={optionsLoading || Boolean(optionsError) || loadFailed}
          onChange={event => setAllocation(value => ({ ...value, product_id: event.target.value }))}>
          <option value="">Chọn sản phẩm</option>{activeProducts.map(row => <option key={row.id} value={row.id}>{row.sku} · {row.name}</option>)}
        </select></label>
        <div className="internal-sales__option-controls"><span>Đã tải {products.length} / {productTotal} sản phẩm</span>
          {hasMoreRows(products.length, productTotal) && <button type="button" disabled={optionsLoading || Boolean(optionsError)} onClick={() => loadMoreOptions('products')}>
            {optionsLoading ? 'Đang tải…' : 'Tải thêm sản phẩm'}
          </button>}
        </div>
        <p className="internal-sales__hint">Sản phẩm mới phân bổ có tồn bằng 0. Ghi phiếu nhập kho để tăng tồn.</p>
        <button className="internal-sales__primary" disabled={busy || loading || optionsLoading || Boolean(optionsError) || loadFailed || !activeWarehouses.length || !activeProducts.length}>Phân bổ</button>
      </form>

      <form className="internal-sales__panel internal-sales__form" noValidate onSubmit={recordMovement}>
        <h2>Ghi biến động kho</h2>
        <label className="internal-sales__field"><span>Kho–sản phẩm đã phân bổ</span><select required
          disabled={optionsLoading || Boolean(optionsError) || loadFailed}
          value={`${movement.warehouse_id}|${movement.product_id}`}
          onChange={event => { const [warehouse_id, product_id] = event.target.value.split('|'); setMovement(value => ({ ...value, warehouse_id, product_id })); }}>
          <option value="|">Chọn cặp kho–sản phẩm</option>{movementOptions.filter(row => row.warehouse_is_active !== false).map(row => <option key={`${row.warehouse_id}:${row.product_id}`}
            value={`${row.warehouse_id}|${row.product_id}`}>{row.warehouse_code} · {row.sku} · tồn {row.quantity}</option>)}
        </select></label>
        <div className="internal-sales__option-controls"><span>Đã tải {movementOptions.length} / {movementOptionsTotal} cặp kho–sản phẩm</span>
          {hasMoreRows(movementOptions.length, movementOptionsTotal) && <button type="button" disabled={optionsLoading || Boolean(optionsError)} onClick={() => loadMoreOptions('inventory')}>
            {optionsLoading ? 'Đang tải…' : 'Tải thêm cặp'}
          </button>}
        </div>
        <label className="internal-sales__field"><span>Loại biến động</span><select value={movement.movement_type}
          onChange={event => setMovement(value => ({ ...value, movement_type: event.target.value }))}>
          <option value="IN">Nhập kho</option><option value="OUT">Xuất thủ công</option><option value="ADJUSTMENT">Điều chỉnh kiểm kê</option>
        </select></label>
        <label className="internal-sales__field"><span>{movement.movement_type === 'ADJUSTMENT' ? 'Chênh lệch (+/−)' : 'Số lượng dương'}</span>
          <input type="number" required step="1" min={movement.movement_type === 'ADJUSTMENT' ? '-2147483647' : '1'} max="2147483647"
            value={movement.movement_type === 'OUT' ? String(Math.abs(Number(movement.quantity_delta))) : movement.quantity_delta}
            onChange={event => setMovement(value => ({ ...value, quantity_delta: event.target.value }))} />
          <small>{movement.movement_type === 'OUT' ? 'Tồn sẽ giảm đúng số này.' : movement.movement_type === 'IN' ? 'Tồn sẽ tăng đúng số này.' : 'Số dương để tăng, số âm để giảm; không nhập 0.'}</small>
        </label>
        <label className="internal-sales__field"><span>Lý do</span><textarea required value={movement.reason}
          onChange={event => setMovement(value => ({ ...value, reason: event.target.value }))} /></label>
        <p className="internal-sales__hint">Nếu mạng lỗi, bấm ghi lại: cùng một phiếu sẽ không bị ghi hai lần.</p>
        <button className="internal-sales__primary" disabled={busy || loading || optionsLoading || Boolean(optionsError) || loadFailed || !movementOptions.length}>Ghi biến động</button>
      </form>
    </div>}

    <section className="internal-sales__panel">
      <div className="internal-sales__list-heading"><h2>Tồn theo kho</h2><div className="internal-sales__pagination">
        <button type="button" disabled={loading || inventoryPage <= 1} onClick={() => setInventoryPage(value => value - 1)}>Trang trước</button>
        <span>Trang {inventoryPage} · {inventoryTotal} dòng</span>
        <button type="button" disabled={loading || inventoryPage * 100 >= inventoryTotal} onClick={() => setInventoryPage(value => value + 1)}>Trang sau</button>
        <button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      </div></div>
      {inventoryView === 'loading' ? <p role="status">Đang tải tồn kho…</p> : inventoryView === 'error' ? <p role="status">Không tải được tồn kho.</p> : inventoryView === 'empty' ? <p>Chưa phân bổ sản phẩm vào kho.</p> :
        <div className="internal-sales__table-wrap"><table><thead><tr><th>Kho</th><th>Sản phẩm</th><th>Đơn vị</th><th className="is-number">Tồn</th><th></th></tr></thead>
          <tbody>{inventory.map(row => <tr key={`${row.warehouse_id}:${row.product_id}`}>
            <td>{row.warehouse_code} · {row.warehouse_name}</td><td>{row.sku} · {row.product_name}</td><td>{row.unit}</td><td className="is-number"><strong className={row.quantity === 0 ? 'is-zero' : ''}>{row.quantity}</strong></td>
            <td>{writable && <button type="button" disabled={busy || row.quantity !== 0 || row.has_history}
              title={row.quantity !== 0 ? 'Tồn phải bằng 0' : row.has_history ? 'Đã có lịch sử kho nên không bỏ được' : 'Bỏ phân bổ'}
              onClick={() => removeAllocation(row)}>Bỏ phân bổ</button>}</td>
          </tr>)}</tbody></table></div>}
    </section>

    <section className="internal-sales__panel">
      <div className="internal-sales__list-heading"><h2>Lịch sử biến động kho</h2><span>{movementTotal} dòng</span></div>
      <div className="internal-sales__filters">
        <label><span>Kho</span><select disabled={optionsLoading || Boolean(optionsError)} value={filters.warehouse_id} onChange={event => { setMovementPage(1); setInventoryPage(1); setFilters(value => ({ ...value, warehouse_id: event.target.value })); }}>
          <option value="">Tất cả kho</option>{warehouses.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
        </select></label>
        <label><span>Sản phẩm</span><select disabled={optionsLoading || Boolean(optionsError)} value={filters.product_id} onChange={event => { setMovementPage(1); setInventoryPage(1); setFilters(value => ({ ...value, product_id: event.target.value })); }}>
          <option value="">Tất cả sản phẩm</option>{products.map(row => <option key={row.id} value={row.id}>{row.sku} · {row.name}</option>)}
        </select></label>
        <div className="internal-sales__option-controls">
          {hasMoreRows(warehouses.length, warehouseTotal) && <button type="button" disabled={optionsLoading || Boolean(optionsError)} onClick={() => loadMoreOptions('warehouses')}>Tải thêm kho</button>}
          {hasMoreRows(products.length, productTotal) && <button type="button" disabled={optionsLoading || Boolean(optionsError)} onClick={() => loadMoreOptions('products')}>Tải thêm sản phẩm</button>}
        </div>
        <label><span>Từ ngày</span><input type="date" value={filters.from} onChange={event => { setMovementPage(1); setFilters(value => ({ ...value, from: event.target.value })); }} /></label>
        <label><span>Đến ngày</span><input type="date" value={filters.to} onChange={event => { setMovementPage(1); setFilters(value => ({ ...value, to: event.target.value })); }} /></label>
        <form className="internal-sales__option-controls" onSubmit={event => { event.preventDefault(); setMovementPage(1); setFilters(value => ({ ...value, order_code: orderCode.trim() })); }}>
          <label className="internal-sales__field"><span>Mã đơn</span><input value={orderCode} onChange={event => setOrderCode(event.target.value)} /></label>
          <button disabled={loading}>Lọc đơn</button>
        </form>
        <button type="button" disabled={loading} onClick={() => { setMovementPage(1); setInventoryPage(1); setOrderCode(''); setFilters({ warehouse_id: '', product_id: '', from: '', to: '', order_code: '' }); }}>Xóa lọc</button>
      </div>
      {movementView === 'loading' ? <p role="status">Đang tải lịch sử…</p> : movementView === 'error' ? <p role="status">Không tải được lịch sử biến động kho.</p> : movementView === 'empty' ? <p>Chưa có biến động kho.</p> :
        <div className="internal-sales__table-wrap"><table><thead><tr><th>Thời gian</th><th>Kho</th><th>Sản phẩm</th><th>Loại</th><th className="is-number">Thay đổi</th><th>Đơn</th><th>Lý do</th></tr></thead>
          <tbody>{movements.map(row => <tr key={row.id}><td>{new Date(row.occurred_at).toLocaleString('vi-VN')}</td>
            <td>{row.warehouse_code}</td><td>{row.sku} · {row.product_name}</td><td>{movementLabels[row.movement_type] ?? row.movement_type}</td>
            <td className="is-number"><strong className={row.quantity_delta > 0 ? 'is-up' : 'is-down'}>{row.quantity_delta > 0 ? '+' : ''}{row.quantity_delta}</strong></td><td>{row.order_code ?? '—'}</td><td>{row.reason}</td></tr>)}</tbody></table></div>}
      <div className="internal-sales__pagination">
        <button type="button" disabled={loading || movementPage <= 1} onClick={() => setMovementPage(value => value - 1)}>Trang trước</button>
        <span>Trang {movementPage}</span>
        <button type="button" disabled={loading || movementPage * 20 >= movementTotal} onClick={() => setMovementPage(value => value + 1)}>Trang sau</button>
      </div>
    </section>
  </div>;
}
