import { vnd } from './api';

const labels = {
  pending: 'Chờ xác nhận',
  confirmed: 'Đã xác nhận',
  shipped: 'Đang giao',
  delivered: 'Đã giao',
  cancelled: 'Đã hủy',
};

export default function OrderCard({ order, children, showAddress = false, highlightStatus = null }) {
  const isMultiShop = order.shops.length > 1;
  const orderedShops = highlightStatus && isMultiShop
    ? [
      ...order.shops.filter(s => s.status === highlightStatus),
      ...order.shops.filter(s => s.status !== highlightStatus),
    ]
    : order.shops;

  return (
    <article className="order-card">
      <div className="order-header">
        <div className="order-info">
          <h3>Đơn #{order.id.slice(0, 8)}</h3>
          <p className="order-date">{new Date(order.created_at).toLocaleString('vi-VN')}</p>
        </div>
        <span className="commerce-note">
          {isMultiShop ? `${order.shops.length} shop · ` : ''}COD · {order.currency}
        </span>
      </div>

      {orderedShops.map(shop => {
        const isMatched = Boolean(highlightStatus && isMultiShop && shop.status === highlightStatus);
        const isOther = Boolean(highlightStatus && isMultiShop && shop.status !== highlightStatus);
        const shopClass = isMatched
          ? 'order-shop order-shop-matched'
          : isOther
            ? 'order-shop order-shop-muted'
            : 'order-shop';

        return (
          <section className={shopClass} key={shop.id}>
            <div className="commerce-row order-shop-header">
              <div className="order-shop-title">
                <h4>{shop.shop_name}</h4>
                {isMatched && <span className="order-shop-match-note">Khớp bộ lọc</span>}
              </div>
              <span className={`status-badge status-${shop.status}`}>
                {labels[shop.status] || shop.status}
              </span>
            </div>
            <div className="order-items">
              {shop.items.map(item => (
                <div className="order-item" key={item.id}>
                  {item.image_url ? (
                    <img className="order-item-thumb" src={item.image_url} alt={item.title} />
                  ) : (
                    <div className="order-item-thumb order-item-thumb-empty" aria-hidden="true">SP</div>
                  )}
                  <div className="order-item-details">
                    <p className="order-item-name">{item.title}</p>
                    <p className="order-item-quantity">
                      {item.name} · SL: {item.quantity} × {vnd(item.price_vnd)}
                    </p>
                  </div>
                  <strong className="order-item-subtotal">{vnd(item.quantity * item.price_vnd)}</strong>
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {showAddress && order.address && (
        <div className="order-address">
          <strong>{order.address.recipient_name} · {order.address.phone}</strong>
          <p className="commerce-note">
            {order.address.address_line}, {order.address.ward}, {order.address.district}, {order.address.province}
          </p>
        </div>
      )}

      <div className="order-total">
        <span>{isMultiShop ? 'Tổng toàn đơn · COD' : 'Tổng tiền · Thanh toán khi nhận hàng (COD)'}</span>
        <strong className="order-total-amount">{vnd(order.total)}</strong>
      </div>

      {children && <div className="order-actions">{children}</div>}
    </article>
  );
}
