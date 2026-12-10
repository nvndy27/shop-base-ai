import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import LegacyDemoOrders from './LegacyDemoOrders';
import { commerceApi, useCommerceResource } from '../commerce/api';
import ResourceStatus from '../commerce/ResourceStatus';
import OrderCard from '../commerce/OrderCard';
import './Orders.css';
import '../commerce/Commerce.css';

const ORDER_TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'pending', label: 'Chờ xác nhận' },
  { id: 'confirmed', label: 'Đã xác nhận' },
  { id: 'shipped', label: 'Đang giao' },
  { id: 'delivered', label: 'Đã giao' },
  { id: 'cancelled', label: 'Đã hủy' },
];

export default function Orders({ demo = false }) {
  return demo ? <LegacyDemoOrders demo /> : <AccountOrders />;
}

function AccountOrders() {
  const resource = useCommerceResource('/api/v1/orders');
  const [searchParams, setSearchParams] = useSearchParams();
  const rawStatus = searchParams.get('status') || 'all';
  const activeTab = ORDER_TABS.some(t => t.id === rawStatus) ? rawStatus : 'all';

  function setActiveTab(nextStatus) {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (nextStatus === 'all') next.delete('status');
      else next.set('status', nextStatus);
      return next;
    });
  }

  const [cancellingId, setCancellingId] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const items = resource.data?.items || [];
  const filtered = activeTab === 'all'
    ? items
    : items.filter(order => order.shops.some(shop => shop.status === activeTab));

  function countFor(tabId) {
    if (tabId === 'all') return items.length;
    return items.filter(order => order.shops.some(shop => shop.status === tabId)).length;
  }

  function startCancel(orderId) {
    setCancellingId(orderId);
    setReason('');
    setError('');
    setNotice('');
  }

  async function submitCancel(event, order) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('Vui lòng nhập lý do hủy tối thiểu 3 ký tự.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await commerceApi(`/api/v1/orders/${order.id}/cancel`, {
        method: 'POST',
        body: { reason: trimmed },
      });
      setCancellingId(null);
      setReason('');
      setNotice(`Đã hủy đơn #${order.id.slice(0, 8)}.`);
      resource.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container account-page commerce-page">
      <Link to="/" className="page-back-link">← Về trang chủ</Link>
      <h1>Đơn hàng của tôi</h1>
      <p className="account-page-description">Theo dõi trạng thái xử lý và giao hàng cho các đơn đã đặt.</p>

      <ResourceStatus {...resource} />
      {error && <p className="commerce-message" role="alert">{error}</p>}
      {notice && <p className="commerce-message" role="status">{notice}</p>}

      {!resource.loading && !resource.error && (
        <>
          <div className="orders-tabs" role="group" aria-label="Lọc đơn hàng theo trạng thái">
            {ORDER_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={activeTab === tab.id}
                className={activeTab === tab.id ? 'tab-active' : 'tab-inactive'}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label} ({countFor(tab.id)})
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="commerce-panel">
              <p>
                {items.length === 0
                  ? 'Bạn chưa có đơn hàng nào.'
                  : 'Không có đơn hàng nào ở trạng thái này.'}
              </p>
              <div className="commerce-actions">
                {items.length === 0 ? (
                  <Link className="button-primary" to="/marketplace">Khám phá sản phẩm</Link>
                ) : (
                  <button type="button" className="button-outline" onClick={() => setActiveTab('all')}>
                    Xem tất cả đơn hàng
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="orders-list">
              {filtered.map(order => {
                const canCancel = order.shops.some(s => s.status !== 'cancelled')
                  && order.shops.every(s => ['pending', 'confirmed', 'cancelled'].includes(s.status));
                const isCancelling = cancellingId === order.id;

                return (
                  <OrderCard
                    key={order.id}
                    order={order}
                    showAddress
                    highlightStatus={activeTab !== 'all' ? activeTab : null}
                  >
                    {isCancelling ? (
                      <form className="order-inline-form" onSubmit={e => submitCancel(e, order)}>
                        <label htmlFor={`cancel-reason-${order.id}`}>Lý do hủy đơn</label>
                        <input
                          id={`cancel-reason-${order.id}`}
                          type="text"
                          required
                          minLength={3}
                          maxLength={500}
                          disabled={busy}
                          placeholder="Nhập lý do hủy (tối thiểu 3 ký tự)"
                          value={reason}
                          onChange={e => setReason(e.target.value)}
                        />
                        <div className="order-inline-actions">
                          <button
                            type="button"
                            className="button-outline"
                            disabled={busy}
                            onClick={() => { setCancellingId(null); setReason(''); }}
                          >
                            Đóng
                          </button>
                          <button type="submit" className="button-primary" disabled={busy}>
                            {busy ? 'Đang hủy...' : 'Xác nhận hủy'}
                          </button>
                        </div>
                      </form>
                    ) : canCancel ? (
                      <button
                        type="button"
                        className="button-outline"
                        disabled={busy}
                        onClick={() => startCancel(order.id)}
                      >
                        Hủy đơn
                      </button>
                    ) : null}
                  </OrderCard>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
