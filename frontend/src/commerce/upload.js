import { client } from '../auth/client';

export function validateProductImage(file) {
  if (!file.size || file.size > 5242880 || !['image/jpeg','image/png','image/webp'].includes(file.type)) {
    throw new Error('Chọn ảnh JPEG, PNG hoặc WebP tối đa 5 MB.');
  }
}

async function postProductImage(shop, action, file, signal) {
  if (!client) throw new Error('Supabase chưa được cấu hình.');
  validateProductImage(file);
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) throw new Error('Vui lòng đăng nhập.');
  const response = await fetch(`/api/v1/seller/shops/${encodeURIComponent(shop)}/${action}`, {
    method: 'POST', credentials: 'omit',
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': file.type },
    body: file, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error?.message ||
    (action === 'caption' ? 'Chưa tạo được gợi ý từ ảnh. Bạn vẫn có thể nhập tay.' : 'Không tải được ảnh.'));
  return result;
}

export async function uploadProductImage(shop, file){
  return (await postProductImage(shop, 'images', file)).url;
}

export async function suggestProductCaption(shop, file, signal) {
  const result = await postProductImage(shop, 'caption', file, signal);
  if (typeof result.title !== 'string' || typeof result.description !== 'string' ||
      !result.title || result.title.length > 120 || !result.description || result.description.length > 600) {
    throw new Error('Gợi ý không hợp lệ. Bạn vẫn có thể nhập tay.');
  }
  return { title: result.title, description: result.description };
}
