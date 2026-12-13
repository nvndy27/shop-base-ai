import { AuthUiError } from './service';

const messages = {
  ACCOUNT_INACTIVE: 'Tài khoản đã bị khóa hoặc không hoạt động.',
  PHONE_REQUIRED: 'Vui lòng thêm và xác minh số điện thoại trong Cài đặt trước khi mua hàng.',
  NOT_FOUND: 'Không tìm thấy tài nguyên hoặc bạn không có quyền truy cập.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  VALIDATION_ERROR: 'Dữ liệu không hợp lệ.',
  CONFLICT: 'Dữ liệu đã tồn tại. Vui lòng kiểm tra và chọn thông tin khác.',
  DUPLICATE: 'Mã, SKU hoặc điện thoại đã tồn tại. Vui lòng kiểm tra lại.',
  IDENTITY_UNVERIFIED: 'Vui lòng xác nhận email hoặc số điện thoại trước khi tiếp tục.',
  SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau.',
  OUT_OF_STOCK: 'Số lượng vượt tồn kho. Vui lòng cập nhật giỏ hàng.',
  PRICE_CHANGED: 'Giá hoặc giỏ hàng đã thay đổi. Vui lòng lấy báo giá mới.',
  QUOTE_EXPIRED: 'Báo giá đã hết hạn. Vui lòng cập nhật báo giá.',
  PRODUCT_UNAVAILABLE: 'Sản phẩm hiện không thể đặt mua.',
  IDEMPOTENCY_CONFLICT: 'Yêu cầu đã được dùng với nội dung khác. Vui lòng kiểm tra đơn hàng.',
  WAREHOUSE_INACTIVE: 'Kho đang ngừng hoạt động.',
  WAREHOUSE_IN_USE: 'Kho còn tồn hoặc đơn đang xử lý.',
  PRODUCT_INACTIVE: 'Sản phẩm đang ngừng kinh doanh.',
  INVENTORY_NOT_ALLOCATED: 'Sản phẩm chưa được phân bổ vào kho.',
  INSUFFICIENT_STOCK: 'Tồn kho không đủ cho thao tác này.',
  INVENTORY_OVERFLOW: 'Số lượng tồn vượt giới hạn.',
  INVENTORY_NOT_EMPTY: 'Chỉ được bỏ phân bổ khi tồn bằng 0.',
  INVENTORY_HAS_HISTORY: 'Không thể bỏ phân bổ khi đã có lịch sử kho.',
  VERSION_CONFLICT: 'Dữ liệu đã thay đổi. Vui lòng tải lại.',
  CUSTOMER_INACTIVE: 'Khách hàng đang ngừng hoạt động.',
  CATEGORY_INACTIVE: 'Danh mục đang ngừng hoạt động.',
  ORDER_LOCKED: 'Đơn không còn ở trạng thái nháp nên không sửa được.',
  RETRY: 'Dữ liệu đang được cập nhật. Vui lòng thử lại.',
  SEARCH_UNAVAILABLE: 'Tìm kiếm tạm thời không khả dụng. Dữ liệu vẫn xem được ở danh sách.',
  INVALID_TRANSITION: 'Không thể chuyển sang trạng thái này.',
};

// The server returns only field names, so the reason shown to staff lives here (REQUIREMENTS §3.3).
const salesFields = {
  code: 'Mã: chữ không dấu, số, "-" hoặc "_", không có khoảng trắng, tối đa 20 ký tự (mã khách và mã đơn: 30)',
  sku: 'SKU: chữ không dấu, số, "-" hoặc "_", không có khoảng trắng, tối đa 40 ký tự',
  name: 'Tên: không được để trống hoặc quá dài',
  full_name: 'Họ tên: không được để trống, tối đa 150 ký tự',
  phone: 'Điện thoại: số Việt Nam dạng 0xxxxxxxxx hoặc +84xxxxxxxxx',
  email: 'Email: sai định dạng',
  address: 'Địa chỉ: không được để trống, tối đa 300 ký tự',
  unit: 'Đơn vị tính: không được để trống, tối đa 30 ký tự',
  current_price: 'Giá bán: số nguyên VND từ 0 đến 99.999.999.999.999',
  category_id: 'Danh mục: chưa chọn',
  quantity_delta: 'Số lượng: số nguyên khác 0, nhập và xuất phải lớn hơn 0',
  quantity: 'Số lượng: số nguyên từ 1 đến 1.000.000',
  customer_id: 'Khách hàng: chưa chọn',
  warehouse_id: 'Kho: chưa chọn',
  product_id: 'Sản phẩm: chưa chọn',
  items: 'Dòng hàng: cần ít nhất một dòng, không trùng sản phẩm, tối đa 1000 dòng',
  total: 'Đơn hàng: tối đa 1000 dòng và tổng tiền 99.999.999.999.999 ₫',
  note: 'Ghi chú: tối đa 500 ký tự',
  order_code: 'Mã đơn: chữ không dấu, số, "-" hoặc "_", tối đa 30 ký tự',
  to: 'Khoảng ngày: "Từ ngày" phải trước hoặc bằng "Đến ngày"',
  'recipient.name': 'Tên người nhận: không được để trống, tối đa 150 ký tự',
  'recipient.phone': 'Điện thoại nhận: số Việt Nam dạng 0xxxxxxxxx hoặc +84xxxxxxxxx',
  'recipient.address': 'Địa chỉ nhận: không được để trống, tối đa 300 ký tự',
  reason: 'Lý do: không được để trống, tối đa 300 ký tự',
};

export function createApi(client, fetcher = fetch) {
  return async (path, { method = 'GET', body, signal } = {}) => {
    // Optional query string, restricted to a safe charset: callers build it with
    // URLSearchParams, so `?`/`=`/`&`/`%` must pass, while spaces, `#` and quotes must not.
    if (!/^\/api\/v1\/[A-Za-z0-9/_-]+(?:\?[A-Za-z0-9_.%&+=-]*)?$/.test(path)) throw new AuthUiError('Endpoint không hợp lệ.');
    if (!client) throw new AuthUiError('Supabase chưa được cấu hình.');
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token) throw new AuthUiError('Vui lòng đăng nhập lại.');
    let response;
    try {
      response = await fetcher(path, {
      method,
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
      });
    } catch (reason) {
      if (reason?.name === 'AbortError') throw reason;
      throw new AuthUiError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
    if (response.status === 401) {
      // No mutation retry: never duplicate a write while renewing a session.
      await client.auth.signOut({ scope: 'local' });
      throw new AuthUiError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
    if (response.status === 204) return null;
    let result;
    try {
      result = await response.json();
    } catch {
      // A stopped backend makes the proxy answer 502 with an empty body.
      throw new AuthUiError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
    if (!response.ok) {
      const details = { status: response.status, code: result.error?.code };
      if (path.startsWith('/api/v1/sales/')) {
        // `items.0.quantity` is reported as `quantity`.
        const reasons = new Set(Object.keys(result.error?.fields ?? {})
          .map(field => salesFields[field] ?? salesFields[field.split('.').at(-1)]).filter(Boolean));
        if (reasons.size) throw new AuthUiError(`${[...reasons].join('. ')}.`, details);
        // Sales conflicts name the product or field involved, which a fixed text per code cannot.
        if (response.status === 409 && result.error?.message) throw new AuthUiError(result.error.message, details);
      }
      throw new AuthUiError(messages[result.error?.code] || 'Thao tác thất bại. Vui lòng thử lại.', details);
    }
    return result;
  };
}
