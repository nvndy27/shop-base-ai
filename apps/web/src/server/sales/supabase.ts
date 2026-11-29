import 'server-only';
import { AppError } from '@shop/domain';
import { userClient, databaseError } from '../adapters/supabase';
import { readConfig } from '../env';
export async function salesRpc(request: Request, p_input: Record<string,unknown>): Promise<unknown> {
 const client=userClient(readConfig(),request.headers.get('authorization')!.slice(7));
 const rpcName = ['inventory','stock_movements'].includes(String(p_input.table)) ? 'sales_inventory_api' : 'sales_api';
 const {data,error}=await client.rpc(rpcName,{p_input});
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
    INVENTORY_HAS_HISTORY:['INVENTORY_HAS_HISTORY','Không thể bỏ phân bổ khi đã có lịch sử kho.'],
   };
   const conflict=conflicts[error.message];
   if(conflict) throw new AppError(409,conflict[0],conflict[1]);
   throw new AppError(409,'CONFLICT','Thao tác xung đột với trạng thái dữ liệu hiện tại.');
  }
  if (error.code === '22P02' || error.code === '22003' || error.code === '22007') {
   throw new AppError(422,'VALIDATION_ERROR','Dữ liệu không hợp lệ.');
  }
  throw databaseError(error);
 }
 return data;
}
