import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { commerceApi, useCommerceResource, categories, vnd } from '../commerce/api';
import { catalogRequest } from '../catalog/api';
import ResourceStatus from '../commerce/ResourceStatus';
import { uploadProductImage } from '../commerce/upload';
import OrderCard from '../commerce/OrderCard';
import './Orders.css';
import '../commerce/Commerce.css';
import './Seller.css';

const blank = {
  title: '',
  description: '',
  category: 'Electronics',
  image_urls: '',
  sku: '',
  name: 'Mặc định',
  price_vnd: 100000,
  stock: 20,
};

const shopStatusLabels = {
  pending: 'Chờ duyệt',
  active: 'Đang hoạt động',
  rejected: 'Bị từ chối',
  suspended: 'Tạm ngưng',
  closed: 'Đã đóng',
};

const productStatusLabels = {
  draft: 'Nháp',
  pending: 'Chờ duyệt',
  published: 'Đang bán',
  rejected: 'Bị từ chối',
  archived: 'Đã ẩn',
};

const productStatusClass = {
  draft: 'status-pending',
  pending: 'status-confirmed',
  published: 'status-delivered',
  rejected: 'status-cancelled',
  archived: 'status-cancelled',
};

const orderFilterTabs = [
  { id: 'all', label: 'Tất cả' },
  { id: 'pending', label: 'Chờ xác nhận' },
  { id: 'confirmed', label: 'Đã xác nhận' },
  { id: 'shipped', label: 'Đang giao' },
  { id: 'delivered', label: 'Đã giao' },
  { id: 'cancelled', label: 'Đã hủy' },
];

const transitionLabels = {
  confirmed: 'Xác nhận đơn',
  shipped: 'Bắt đầu giao',
  delivered: 'Đã giao',
  cancelled: 'Hủy đơn',
};

const transitionReasons = {
  confirmed: 'Shop đã xác nhận đơn hàng',
  shipped: 'Shop đã bàn giao đơn vị vận chuyển',
  delivered: 'Đơn hàng đã giao thành công',
};

export default function Seller() {
  const shops = useCommerceResource('/api/v1/me/shops');
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get('shop') || '';
  const shop = shops.data?.items.find(s => s.id === selected) || shops.data?.items[0];

  function selectShop(shopId) {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('shop', shopId);
      return next;
    });
  }

  return (
    <div className="container account-page commerce-page">
      <Link to="/profile" className="page-back-link">← Về tài khoản</Link>
      <h1>Quản lý shop</h1>
      <ResourceStatus {...shops} />

      {shop ? (
        <>
          <div className="commerce-panel seller-header-bar">
            <label className="seller-shop-picker">
              <span>Shop đang quản lý</span>
              <select value={shop.id} onChange={e => selectShop(e.target.value)}>
                {shops.data.items.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <div className="seller-shop-meta">
              <span className="commerce-note">/{shop.slug}</span>
              <span className={`status-badge ${shop.status === 'active' ? 'status-delivered' : shop.status === 'suspended' ? 'status-cancelled' : 'status-pending'}`}>
                {shopStatusLabels[shop.status] || shop.status}
              </span>
              <Link className="button-outline" to="/profile#shop">Hồ sơ shop</Link>
            </div>
          </div>

          {shop.status === 'active' || shop.status === 'suspended' ? (
            <SellerShop key={shop.id} shop={shop} />
          ) : (
            <div className="commerce-panel">
              <p>Shop đang ở trạng thái <strong>{shopStatusLabels[shop.status] || shop.status}</strong>, chưa thể đăng bán hoặc xử lý đơn.</p>
            </div>
          )}
        </>
      ) : (
        !shops.loading && !shops.error && (
          <div className="commerce-panel">
            <p>Bạn chưa có shop. Đăng ký shop trong Tài khoản để bắt đầu bán hàng.</p>
            <div className="commerce-actions">
              <Link className="button-primary" to="/profile#shop">Đăng ký shop</Link>
            </div>
          </div>
        )
      )}
    </div>
  );
}

function SellerShop({ shop }) {
  const base = `/api/v1/seller/shops/${shop.id}`;
  const products = useCommerceResource(`${base}/products`);
  const orders = useCommerceResource(`${base}/orders`);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab') || 'products';
  const sectionTab = (rawTab === 'form' && shop.status === 'active') || rawTab === 'orders' ? rawTab : 'products';

  const rawOrderTab = searchParams.get('ostatus') || 'all';
  const orderTab = orderFilterTabs.some(t => t.id === rawOrderTab) ? rawOrderTab : 'all';

  const productQuery = searchParams.get('q') || '';
  const rawProductStatus = searchParams.get('pstatus') || 'all';
  const productStatusFilter = rawProductStatus in productStatusLabels ? rawProductStatus : 'all';
  const rawProductCategory = searchParams.get('pcat') || 'all';
  const productCategoryFilter = categories.some(c => c.value === rawProductCategory) ? rawProductCategory : 'all';

  function updateParam(key, value, defaultValue = '') {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (!value || value === defaultValue) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  function setSectionTab(nextTab) {
    updateParam('tab', nextTab, 'products');
  }

  function setOrderTab(nextTab) {
    updateParam('ostatus', nextTab, 'all');
  }

  function setProductQuery(q) {
    updateParam('q', q, '');
  }

  function setProductStatusFilter(status) {
    updateParam('pstatus', status, 'all');
  }

  function setProductCategoryFilter(category) {
    updateParam('pcat', category, 'all');
  }

  function clearProductFilters() {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('q');
      next.delete('pstatus');
      next.delete('pcat');
      return next;
    });
  }

  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState(null);
  const [asin, setAsin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Inline forms state (replaces window.prompt / instant archive)
  const [stockTarget, setStockTarget] = useState(null); // { productId, variant }
  const [stockDelta, setStockDelta] = useState('');
  const [stockReason, setStockReason] = useState('');

  const [priceTarget, setPriceTarget] = useState(null); // { productId, variant }
  const [priceValue, setPriceValue] = useState('');

  const [newVariantProductId, setNewVariantProductId] = useState(null);
  const [newVariantSku, setNewVariantSku] = useState('');
  const [newVariantName, setNewVariantName] = useState('');
  const [newVariantPrice, setNewVariantPrice] = useState('');

  const [archiveTargetId, setArchiveTargetId] = useState(null);

  const [cancelTarget, setCancelTarget] = useState(null); // shopOrder.id
  const [cancelReason, setCancelReason] = useState('');

  const productItems = products.data?.items || [];
  const previews = form.image_urls.split('\n').map(url => url.trim()).filter(Boolean);
  const orderItems = orders.data?.items || [];

  const normalizedQuery = productQuery.trim().toLowerCase();
  const filteredProducts = productItems.filter(p => {
    if (productStatusFilter !== 'all' && p.status !== productStatusFilter) return false;
    if (productCategoryFilter !== 'all' && p.category !== productCategoryFilter) return false;
    if (!normalizedQuery) return true;
    return p.title.toLowerCase().includes(normalizedQuery)
      || p.variants.some(v =>
        v.sku.toLowerCase().includes(normalizedQuery)
        || v.name.toLowerCase().includes(normalizedQuery)
      );
  });
  const hasProductFilter = Boolean(normalizedQuery || productStatusFilter !== 'all' || productCategoryFilter !== 'all');

  const filteredOrders = orderTab === 'all'
    ? orderItems
    : orderItems.filter(o => o.shops.some(s => s.status === orderTab));

  function countOrders(tabId) {
    if (tabId === 'all') return orderItems.length;
    return orderItems.filter(o => o.shops.some(s => s.status === tabId)).length;
  }

  async function action(path, body, method = 'POST', successMessage = 'Đã lưu thay đổi.') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await commerceApi(path, { method, body });
      products.reload();
      orders.reload();
      setNotice(successMessage);
      return data;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    const details = {
      title: form.title,
      description: form.description,
      category: form.category,
      image_urls: form.image_urls.split('\n').map(s => s.trim()).filter(Boolean),
    };
    const data = await action(
      editing ? `${base}/products/${editing.id}` : `${base}/products`,
      editing
        ? { ...details, version: editing.version }
        : {
          ...details,
          sku: form.sku,
          name: form.name,
          price_vnd: Number(form.price_vnd),
          stock: Number(form.stock),
        },
      editing ? 'PATCH' : 'POST',
      editing ? 'Đã cập nhật sản phẩm.' : 'Đã lưu nháp sản phẩm mới.',
    );
    if (data) {
      setEditing(null);
      setForm(blank);
      setSectionTab('products');
    }
  }

  async function importSource() {
    setBusy(true);
    setError('');
    try {
      const p = await catalogRequest(`products/${encodeURIComponent(asin.trim())}`);
      setForm(f => ({
        ...f,
        title: p.title.slice(0, 200),
        description: p.description.slice(0, 5000),
        category: p.category,
        image_urls: p.image_urls.join('\n'),
      }));
      setNotice('Đã lấy thông tin từ catalog nguồn.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function startEdit(p) {
    setEditing(p);
    setForm({ ...blank, ...p, image_urls: p.image_urls.join('\n') });
    setError('');
    setNotice('');
    setSectionTab('form');
  }

  async function upload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const url = await uploadProductImage(shop.id, file);
      setForm(f => ({ ...f, image_urls: [f.image_urls, url].filter(Boolean).join('\n') }));
      setNotice('Đã tải ảnh sản phẩm lên.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  }

  async function submitStock(e) {
    e.preventDefault();
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      setError('Số lượng điều chỉnh phải là số nguyên khác 0.');
      return;
    }
    if (stockReason.trim().length < 3) {
      setError('Lý do điều chỉnh kho tối thiểu 3 ký tự.');
      return;
    }
    const ok = await action(
      `${base}/inventory-adjustments`,
      {
        variant_id: stockTarget.variant.id,
        delta,
        reason: stockReason.trim(),
        request_key: crypto.randomUUID(),
      },
      'POST',
      'Đã điều chỉnh tồn kho.',
    );
    if (ok) {
      setStockTarget(null);
      setStockDelta('');
      setStockReason('');
    }
  }

  async function submitPrice(e) {
    e.preventDefault();
    const price = Number(priceValue);
    if (!Number.isInteger(price) || price < 1000 || price > 100000000) {
      setError('Giá bán VND phải từ 1.000 đến 100.000.000.');
      return;
    }
    const { productId, variant: v } = priceTarget;
    const ok = await action(
      `${base}/products/${productId}/variants`,
      {
        id: v.id,
        version: v.version,
        sku: v.sku,
        name: v.name,
        price_vnd: price,
        active: v.active,
      },
      'POST',
      'Đã cập nhật giá bán.',
    );
    if (ok) {
      setPriceTarget(null);
      setPriceValue('');
    }
  }

  async function submitNewVariant(e, productId) {
    e.preventDefault();
    const price = Number(newVariantPrice);
    if (!newVariantSku.trim() || !newVariantName.trim()) {
      setError('Vui lòng nhập đầy đủ mã SKU và tên biến thể.');
      return;
    }
    if (!Number.isInteger(price) || price < 1000 || price > 100000000) {
      setError('Giá bán VND phải từ 1.000 đến 100.000.000.');
      return;
    }
    const ok = await action(
      `${base}/products/${productId}/variants`,
      {
        sku: newVariantSku.trim(),
        name: newVariantName.trim(),
        price_vnd: price,
        active: true,
      },
      'POST',
      'Đã thêm biến thể mới.',
    );
    if (ok) {
      setNewVariantProductId(null);
      setNewVariantSku('');
      setNewVariantName('');
      setNewVariantPrice('');
    }
  }

  async function submitSellerCancel(e, shopOrder) {
    e.preventDefault();
    if (cancelReason.trim().length < 3) {
      setError('Lý do hủy đơn tối thiểu 3 ký tự.');
      return;
    }
    const ok = await action(
      `${base}/orders/${shopOrder.id}/transitions`,
      { status: 'cancelled', version: shopOrder.version, reason: cancelReason.trim() },
      'POST',
      'Đã hủy đơn hàng.',
    );
    if (ok) {
      setCancelTarget(null);
      setCancelReason('');
    }
  }

  return (
    <div className="commerce-stack">
      {shop.status === 'suspended' && (
        <p className="commerce-message" role="alert">
          Shop đang tạm ngưng: bạn vẫn có thể xử lý đơn hàng hiện có, nhưng không thể đăng sản phẩm mới.
        </p>
      )}
      {error && <p className="commerce-message" role="alert">{error}</p>}
      {notice && <p className="commerce-message" role="status">{notice}</p>}

      <div className="orders-tabs" role="group" aria-label="Khu vực quản lý shop">
        <button
          type="button"
          aria-pressed={sectionTab === 'products'}
          className={sectionTab === 'products' ? 'tab-active' : 'tab-inactive'}
          onClick={() => setSectionTab('products')}
        >
          Sản phẩm ({productItems.length})
        </button>
        {shop.status === 'active' && (
          <button
            type="button"
            aria-pressed={sectionTab === 'form'}
            className={sectionTab === 'form' ? 'tab-active' : 'tab-inactive'}
            onClick={() => setSectionTab('form')}
          >
            {editing ? 'Sửa sản phẩm' : 'Thêm sản phẩm'}
          </button>
        )}
        <button
          type="button"
          aria-pressed={sectionTab === 'orders'}
          className={sectionTab === 'orders' ? 'tab-active' : 'tab-inactive'}
          onClick={() => setSectionTab('orders')}
        >
          Đơn hàng ({orderItems.length})
        </button>
      </div>

      {sectionTab === 'form' && shop.status === 'active' && (
        <div className="seller-editor">
          <section className="commerce-panel commerce-form seller-upload">
            <h2>Ảnh sản phẩm</h2>
            <label className="seller-dropzone">
              <span>Tải ảnh sản phẩm</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={upload} />
              <span className="commerce-note">JPEG, PNG hoặc WebP tối đa 5 MB.</span>
            </label>
            {previews.length > 0 ? (
              <ul className="seller-previews" aria-label="Ảnh đã thêm">
                {previews.map((url, index) => <li key={`${index}-${url}`}><img src={url} alt={`Ảnh ${index + 1}`} /></li>)}
              </ul>
            ) : <p className="commerce-note">Chưa có ảnh nào.</p>}
          </section>

          <form className="commerce-panel commerce-form" onSubmit={save}>
            <h2>{editing ? 'Sửa sản phẩm' : 'Thêm sản phẩm'}</h2>
            <div className="seller-asin-row">
              <input
                aria-label="ASIN nguồn"
                placeholder="ASIN từ catalog (10 ký tự)"
                maxLength={10}
                value={asin}
                onChange={e => setAsin(e.target.value)}
              />
              <button
                type="button"
                className="button-outline"
                disabled={busy || asin.trim().length !== 10}
                onClick={importSource}
              >
                Lấy thông tin từ catalog
              </button>
            </div>
            <label>
              Tên sản phẩm
              <input
                required
                maxLength={200}
                value={form.title}
                onChange={e => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label>
              Mô tả
              <textarea
                maxLength={5000}
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
              />
            </label>
            <label>
              Danh mục
              <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                {categories.map(c => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </label>
            <label>
              Ảnh sản phẩm (mỗi URL một dòng)
              <textarea
                required
                value={form.image_urls}
                onChange={e => setForm({ ...form, image_urls: e.target.value })}
              />
            </label>
            <p className="commerce-note">
              Dùng ảnh đã tải lên hoặc ảnh từ catalog đã nhập. Giá VND và tồn kho được khai báo riêng cho dự án môn học.
            </p>
            {!editing && (
              <>
              <h3>Giá và tồn kho</h3>
              <div className="commerce-form-grid">
                {[
                  ['sku', 'Mã SKU'],
                  ['name', 'Tên biến thể'],
                  ['price_vnd', 'Giá VND'],
                  ['stock', 'Tồn kho ban đầu'],
                ].map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      required
                      type={['price_vnd', 'stock'].includes(k) ? 'number' : 'text'}
                      min={k === 'price_vnd' ? 1000 : 0}
                      max={k === 'price_vnd' ? 100000000 : k === 'stock' ? 1000000 : undefined}
                      value={form[k]}
                      onChange={e => setForm({ ...form, [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              </>
            )}
            <div className="commerce-actions">
              <button className="button-primary" disabled={busy}>
                {busy ? 'Đang lưu...' : editing ? 'Lưu cập nhật' : 'Lưu nháp'}
              </button>
              {editing && (
                <button
                  type="button"
                  className="button-outline"
                  onClick={() => { setEditing(null); setForm(blank); }}
                >
                  Hủy chỉnh sửa
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {sectionTab === 'products' && (
        <section className="commerce-stack">
          <ResourceStatus {...products} />
          {!products.loading && !products.error && productItems.length > 0 && (
            <div className="commerce-panel seller-filter-bar" role="search" aria-label="Tìm và lọc sản phẩm của shop">
              <label>
                <span>Tìm theo tên sản phẩm hoặc SKU</span>
                <input
                  type="search"
                  placeholder="Nhập tên sản phẩm, SKU, biến thể..."
                  value={productQuery}
                  onChange={e => setProductQuery(e.target.value)}
                />
              </label>
              <label>
                <span>Trạng thái</span>
                <select value={productStatusFilter} onChange={e => setProductStatusFilter(e.target.value)}>
                  <option value="all">Tất cả trạng thái</option>
                  {Object.entries(productStatusLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Danh mục</span>
                <select value={productCategoryFilter} onChange={e => setProductCategoryFilter(e.target.value)}>
                  <option value="all">Tất cả danh mục</option>
                  {categories.map(c => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {!products.loading && !products.error && productItems.length === 0 ? (
            <div className="commerce-panel">
              <p>Shop chưa có sản phẩm nào.</p>
              {shop.status === 'active' && (
                <div className="commerce-actions">
                  <button type="button" className="button-primary" onClick={() => setSectionTab('form')}>
                    Thêm sản phẩm đầu tiên
                  </button>
                </div>
              )}
            </div>
          ) : !products.loading && !products.error && filteredProducts.length === 0 ? (
            <div className="commerce-panel">
              <p>Không tìm thấy sản phẩm nào khớp bộ lọc hiện tại.</p>
              {hasProductFilter && (
                <div className="commerce-actions">
                  <button
                    type="button"
                    className="button-outline"
                    onClick={clearProductFilters}
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredProducts.map(p => (
              <article className="commerce-panel seller-product-card" key={p.id}>
                <div className="seller-product-head">
                  <div className="seller-product-summary">
                    {p.image_urls[0] ? (
                      <img className="seller-product-thumb" src={p.image_urls[0]} alt={p.title} />
                    ) : (
                      <div className="seller-product-thumb seller-product-thumb-empty" aria-hidden="true">SP</div>
                    )}
                    <div>
                      <h3 className="seller-product-title">{p.title}</h3>
                      <p className="commerce-note">
                        {categories.find(c => c.value === p.category)?.label || p.category} · {p.variants.length} biến thể
                      </p>
                    </div>
                  </div>
                  <span className={`status-badge ${productStatusClass[p.status] || 'status-pending'}`}>
                    {productStatusLabels[p.status] || p.status}
                  </span>
                </div>

                <div className="seller-variant-list">
                  {p.variants.map(v => {
                    const editingStock = stockTarget?.variant.id === v.id;
                    const editingPrice = priceTarget?.variant.id === v.id;
                    return (
                      <div className="seller-variant-row" key={v.id}>
                        <div className="seller-variant-main">
                          <div>
                            <strong>{v.name}</strong>{' '}
                            <span className="commerce-note">SKU: {v.sku}</span>
                            <p className="commerce-note">
                              {vnd(v.price_vnd)} · Có sẵn {v.available}/{v.on_hand ?? 0}
                            </p>
                          </div>
                          <div className="commerce-actions" style={{ marginTop: 0 }}>
                            <button
                              type="button"
                              className="button-outline"
                              disabled={busy}
                              onClick={() => {
                                setPriceTarget(null);
                                setStockTarget(editingStock ? null : { productId: p.id, variant: v });
                                setStockDelta('');
                                setStockReason('');
                              }}
                            >
                              Điều chỉnh kho
                            </button>
                            <button
                              type="button"
                              className="button-outline"
                              disabled={busy}
                              onClick={() => {
                                setStockTarget(null);
                                setPriceTarget(editingPrice ? null : { productId: p.id, variant: v });
                                setPriceValue(String(v.price_vnd));
                              }}
                            >
                              Sửa giá
                            </button>
                          </div>
                        </div>

                        {editingStock && (
                          <form className="seller-inline-form" onSubmit={submitStock}>
                            <div className="seller-inline-grid">
                              <label>
                                Số lượng tăng/giảm (vd: 10 hoặc -2)
                                <input
                                  type="number"
                                  required
                                  disabled={busy}
                                  value={stockDelta}
                                  onChange={e => setStockDelta(e.target.value)}
                                />
                              </label>
                              <label>
                                Lý do điều chỉnh
                                <input
                                  type="text"
                                  required
                                  minLength={3}
                                  maxLength={500}
                                  disabled={busy}
                                  placeholder="Nhập hàng, kiểm kho..."
                                  value={stockReason}
                                  onChange={e => setStockReason(e.target.value)}
                                />
                              </label>
                            </div>
                            <div className="order-inline-actions">
                              <button type="button" className="button-outline" disabled={busy} onClick={() => setStockTarget(null)}>
                                Đóng
                              </button>
                              <button type="submit" className="button-primary" disabled={busy}>
                                Lưu tồn kho
                              </button>
                            </div>
                          </form>
                        )}

                        {editingPrice && (
                          <form className="seller-inline-form" onSubmit={submitPrice}>
                            <label>
                              Giá bán VND mới (1.000 – 100.000.000)
                              <input
                                type="number"
                                required
                                min={1000}
                                max={100000000}
                                disabled={busy}
                                value={priceValue}
                                onChange={e => setPriceValue(e.target.value)}
                              />
                            </label>
                            <div className="order-inline-actions">
                              <button type="button" className="button-outline" disabled={busy} onClick={() => setPriceTarget(null)}>
                                Đóng
                              </button>
                              <button type="submit" className="button-primary" disabled={busy}>
                                Lưu giá mới
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>

                {newVariantProductId === p.id && (
                  <form className="seller-inline-form" onSubmit={e => submitNewVariant(e, p.id)}>
                    <div className="seller-inline-grid">
                      <label>
                        Mã SKU mới
                        <input
                          type="text"
                          required
                          maxLength={60}
                          disabled={busy}
                          value={newVariantSku}
                          onChange={e => setNewVariantSku(e.target.value)}
                        />
                      </label>
                      <label>
                        Tên biến thể
                        <input
                          type="text"
                          required
                          maxLength={100}
                          disabled={busy}
                          placeholder="Màu sắc, kích thước..."
                          value={newVariantName}
                          onChange={e => setNewVariantName(e.target.value)}
                        />
                      </label>
                      <label>
                        Giá bán VND
                        <input
                          type="number"
                          required
                          min={1000}
                          max={100000000}
                          disabled={busy}
                          value={newVariantPrice}
                          onChange={e => setNewVariantPrice(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="order-inline-actions">
                      <button type="button" className="button-outline" disabled={busy} onClick={() => setNewVariantProductId(null)}>
                        Đóng
                      </button>
                      <button type="submit" className="button-primary" disabled={busy}>
                        Thêm biến thể
                      </button>
                    </div>
                  </form>
                )}

                <div className="commerce-actions">
                  <button
                    type="button"
                    className="button-outline"
                    disabled={busy || p.status === 'archived'}
                    onClick={() => startEdit(p)}
                  >
                    Sửa nội dung
                  </button>
                  <button
                    type="button"
                    className="button-outline"
                    disabled={busy || p.status === 'archived'}
                    onClick={() => {
                      setNewVariantProductId(newVariantProductId === p.id ? null : p.id);
                      setNewVariantSku('');
                      setNewVariantName('');
                      setNewVariantPrice('');
                    }}
                  >
                    Thêm biến thể
                  </button>
                  {['draft', 'rejected'].includes(p.status) && (
                    <button
                      type="button"
                      className="button-primary"
                      disabled={busy}
                      onClick={() => action(`${base}/products/${p.id}/submit`, { version: p.version }, 'POST', 'Đã gửi duyệt sản phẩm.')}
                    >
                      Gửi duyệt
                    </button>
                  )}
                  {archiveTargetId === p.id ? (
                    <div className="seller-inline-form" style={{ width: '100%' }}>
                      <p>Bạn chắc chắn muốn ẩn sản phẩm <strong>{p.title}</strong>? Sản phẩm sẽ ngừng hiển thị với khách mua.</p>
                      <div className="order-inline-actions">
                        <button
                          type="button"
                          className="button-outline"
                          disabled={busy}
                          onClick={() => setArchiveTargetId(null)}
                        >
                          Đóng
                        </button>
                        <button
                          type="button"
                          className="button-primary"
                          disabled={busy}
                          onClick={async () => {
                            const ok = await action(`${base}/products/${p.id}/archive`, { version: p.version }, 'POST', 'Đã ẩn sản phẩm.');
                            if (ok) setArchiveTargetId(null);
                          }}
                        >
                          {busy ? 'Đang ẩn...' : 'Xác nhận ẩn'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="button-outline"
                      disabled={busy || p.status === 'archived'}
                      onClick={() => setArchiveTargetId(p.id)}
                    >
                      Ẩn sản phẩm
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </section>
      )}

      {sectionTab === 'orders' && (
        <section className="commerce-stack">
          <ResourceStatus {...orders} />
          {!orders.loading && !orders.error && (
            <>
              <div className="orders-tabs" role="group" aria-label="Lọc đơn hàng của shop theo trạng thái">
                {orderFilterTabs.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={orderTab === tab.id}
                    className={orderTab === tab.id ? 'tab-active' : 'tab-inactive'}
                    onClick={() => setOrderTab(tab.id)}
                  >
                    {tab.label} ({countOrders(tab.id)})
                  </button>
                ))}
              </div>

              {filteredOrders.length === 0 ? (
                <div className="commerce-panel">
                  <p>
                    {orderItems.length === 0
                      ? 'Shop chưa có đơn hàng nào.'
                      : 'Không có đơn hàng nào ở trạng thái này.'}
                  </p>
                  {orderItems.length > 0 && (
                    <div className="commerce-actions">
                      <button type="button" className="button-outline" onClick={() => setOrderTab('all')}>
                        Xem tất cả đơn hàng
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="orders-list">
                  {filteredOrders.map(o => (
                    <OrderCard
                      key={o.id}
                      order={o}
                      showAddress
                      highlightStatus={orderTab !== 'all' ? orderTab : null}
                    >
                      {o.shops.flatMap(s => {
                        const next = s.status === 'pending'
                          ? ['confirmed', 'cancelled']
                          : s.status === 'confirmed'
                            ? ['shipped', 'cancelled']
                            : s.status === 'shipped'
                              ? ['delivered']
                              : [];

                        if (cancelTarget === s.id) {
                          return [
                            <form
                              key={`cancel-${s.id}`}
                              className="order-inline-form"
                              onSubmit={e => submitSellerCancel(e, s)}
                            >
                              <label htmlFor={`seller-cancel-${s.id}`}>Lý do hủy đơn</label>
                              <input
                                id={`seller-cancel-${s.id}`}
                                type="text"
                                required
                                minLength={3}
                                maxLength={500}
                                disabled={busy}
                                placeholder="Nhập lý do hủy đơn (tối thiểu 3 ký tự)"
                                value={cancelReason}
                                onChange={e => setCancelReason(e.target.value)}
                              />
                              <div className="order-inline-actions">
                                <button
                                  type="button"
                                  className="button-outline"
                                  disabled={busy}
                                  onClick={() => { setCancelTarget(null); setCancelReason(''); }}
                                >
                                  Đóng
                                </button>
                                <button type="submit" className="button-primary" disabled={busy}>
                                  {busy ? 'Đang hủy...' : 'Xác nhận hủy'}
                                </button>
                              </div>
                            </form>,
                          ];
                        }

                        return next.map(status => (
                          <button
                            key={`${s.id}-${status}`}
                            type="button"
                            className={status === 'cancelled' ? 'button-outline' : 'button-primary'}
                            disabled={busy}
                            onClick={() => {
                              if (status === 'cancelled') {
                                setCancelTarget(s.id);
                                setCancelReason('');
                                setError('');
                              } else {
                                action(
                                  `${base}/orders/${s.id}/transitions`,
                                  { status, version: s.version, reason: transitionReasons[status] },
                                  'POST',
                                  `Đã cập nhật trạng thái: ${transitionLabels[status]}.`,
                                );
                              }
                            }}
                          >
                            {transitionLabels[status]}
                          </button>
                        ));
                      })}
                    </OrderCard>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
