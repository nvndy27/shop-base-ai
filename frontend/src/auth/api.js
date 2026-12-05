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

export function createApi(client, fetcher = fetch) {
  return async (path, { method = 'GET', body, signal } = {}) => {
    // Optional query string, restricted to a safe charset: callers build it with
    // URLSearchParams, so `?`/`=`/`&`/`%` must pass, while spaces, `#` and quotes must not.
    if (!/^\/api\/v1\/[A-Za-z0-9/_-]+(?:\?[A-Za-z0-9_.%&+=-]*)?$/.test(path)) throw new AuthUiError('Endpoint không hợp lệ.');
    if (!client) throw new AuthUiError('Supabase chưa được cấu hình.');
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token) throw new AuthUiError('Vui lòng đăng nhập lại.');
    const response = await fetcher(path, {
      method,
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
    if (response.status === 401) {
      // No mutation retry: never duplicate a write while renewing a session.
      await client.auth.signOut({ scope: 'local' });
      throw new AuthUiError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
    if (response.status === 204) return null;
    const result = await response.json();
    if (!response.ok) {
      throw new AuthUiError(messages[result.error?.code] || 'Thao tác thất bại. Vui lòng thử lại.');
    }
    return result;
  };
}
