import 'server-only';
import { AppError } from '@shop/domain';
import { userClient, databaseError } from '../adapters/supabase';
import { readConfig } from '../env';
import type { SalesSearchQuery } from './contracts';
import { createSalesElasticClient } from './elasticsearch';
export async function salesRpc(request: Request, p_input: Record<string,unknown>): Promise<unknown> {
 const client=userClient(readConfig(),request.headers.get('authorization')!.slice(7));
 const {table,...orderInput} = p_input;
 const rpcName = table === 'orders' ? 'sales_order_api' :
  ['inventory','stock_movements'].includes(String(table)) ? 'sales_inventory_api' : 'sales_api';
 const {data,error}=await client.rpc(rpcName,{p_input: table === 'orders' ? orderInput : p_input});
 if (error) {
  if (error.code === '23503') throw new AppError(409,'REFERENCE_CONFLICT','Dữ liệu đang được tham chiếu hoặc tham chiếu không tồn tại.');
  if (error.code === '23505') throw new AppError(409,'DUPLICATE','Mã, SKU hoặc điện thoại đã tồn tại.');
  if (error.code === 'P0001') {
   const conflicts: Record<string,[string,string]> = {
    IDEMPOTENCY_CONFLICT:['IDEMPOTENCY_CONFLICT','Khóa yêu cầu đã được dùng với nội dung khác.'],
    WAREHOUSE_INACTIVE:['WAREHOUSE_INACTIVE','Kho đang ngừng hoạt động.'],
    WAREHOUSE_IN_USE:['WAREHOUSE_IN_USE','Kho còn tồn hoặc đơn đang xử lý.'],
    PRODUCT_INACTIVE:['PRODUCT_INACTIVE','Sản phẩm đang ngừng kinh doanh.'],
    INVENTORY_NOT_ALLOCATED:['INVENTORY_NOT_ALLOCATED','Sản phẩm chưa được phân bổ vào kho.'],
    INSUFFICIENT_STOCK:['INSUFFICIENT_STOCK','Tồn kho không đủ cho thao tác này.'],
    INVENTORY_OVERFLOW:['INVENTORY_OVERFLOW','Số lượng tồn vượt giới hạn.'],
    INVENTORY_NOT_EMPTY:['INVENTORY_NOT_EMPTY','Chỉ được bỏ phân bổ khi tồn bằng 0.'],
    CUSTOMER_INACTIVE:['CUSTOMER_INACTIVE','Khách hàng đang ngừng hoạt động.'],
    CATEGORY_INACTIVE:['CATEGORY_INACTIVE','Danh mục đang ngừng hoạt động.'],
    ORDER_LOCKED:['ORDER_LOCKED','Đơn không còn ở trạng thái nháp nên không sửa được.'],
    INVALID_ORDER_TRANSITION:['INVALID_TRANSITION','Chuyển trạng thái không hợp lệ.'],
    INVENTORY_HAS_HISTORY:['INVENTORY_HAS_HISTORY','Không thể bỏ phân bổ khi đã có lịch sử kho.'],
   };
   const conflict=conflicts[error.message];
   if(conflict) throw new AppError(409,conflict[0],conflict[1]);
   throw new AppError(409,'CONFLICT','Thao tác xung đột với trạng thái dữ liệu hiện tại.');
  }
  if (error.code === '40001' || error.code === '40P01') throw new AppError(409,'RETRY','Dữ liệu đang được cập nhật. Vui lòng thử lại.');
  if (error.code === '22P02' || error.code === '22003' || error.code === '22007') {
   throw new AppError(422,'VALIDATION_ERROR','Dữ liệu không hợp lệ.');
  }
  throw databaseError(error);
 }
 return data;
}

export async function salesSearch(request: Request, query: SalesSearchQuery) {
 // A valid JWT is not a staff grant: check it in the database before Elasticsearch can reveal even a count.
 await salesRpc(request,{table:query.group,op:'list',data:{page:1,page_size:1}});
 const elastic = createSalesElasticClient();
 const hits = await elastic.search(query);
 if (hits.ids.length === 0) {
  return {
   group: query.group,
   items: [],
   total: hits.total,
   page: query.page,
   page_size: query.page_size,
   took_ms: hits.took_ms,
   source: { search: 'elasticsearch', data: 'postgresql' },
  };
 }

 const client = userClient(readConfig(), request.headers.get('authorization')!.slice(7));
 const rows = await Promise.all(
  hits.ids.map(async (id) => {
   if (query.group === 'orders') {
    const { data, error } = await client.rpc('sales_order_api', { p_input: { op: 'get', id } });
    if (error) {
     if (error.code === 'P0002') return null;
     throw databaseError(error);
    }
    return data as Record<string, unknown>;
   }
   const { data, error } = await client.rpc('sales_api', { p_input: { table: query.group, op: 'get', id } });
   if (error) {
    if (error.code === 'P0002') return null;
    throw databaseError(error);
   }
   const row = data as Record<string, unknown>;
   if (query.group === 'products' && query.warehouse_id) {
    const inv = await client.rpc('sales_inventory_api', {
     p_input: { table: 'inventory', op: 'list', data: { warehouse_id: query.warehouse_id, product_id: id, page: 1, page_size: 1 } },
    });
    if (inv.error) throw databaseError(inv.error);
    const invItem = ((inv.data as { items?: Array<{ quantity?: number }> } | null)?.items ?? [])[0];
    return { ...row, stock_quantity: invItem?.quantity ?? 0 };
   }
   return row;
  }),
 );

 return {
  group: query.group,
  items: rows.filter((row): row is Record<string, unknown> => row !== null),
  total: hits.total,
  page: query.page,
  page_size: query.page_size,
  took_ms: hits.took_ms,
  source: { search: 'elasticsearch', data: 'postgresql' },
 };
}
