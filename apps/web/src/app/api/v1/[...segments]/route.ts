import { createSalesHandler } from '../../../../server/sales/http';
import { salesRpc, salesSearch } from '../../../../server/sales/supabase';
import "server-only";
import { authenticate } from "../../../../server/adapters/supabase";
import { readConfig } from "../../../../server/env";
import { createHandler } from "../../../../server/http";
import { createCatalogHandler, isCatalogPath } from "../../../../server/catalog/http";
import { catalogPresentation, presentProducts, readTitles } from '../../../../server/catalog/presentation';
import { catalogRepository } from "../../../../server/catalog/supabase";
import { elasticsearch } from "../../../../server/catalog/elasticsearch";
import { createCatalogFallbackSearch } from '../../../../server/catalog/fallback';
import { createCommerceHandler, isCommercePath } from '../../../../server/commerce/http';
import { commerceRpc } from '../../../../server/commerce/supabase';
import { marketplaceSearch } from '../../../../server/commerce/elasticsearch';
import { createMarketplaceFallbackSearch } from '../../../../server/commerce/fallback';
import { uploadImage } from '../../../../server/commerce/images';
import { createChatHandler, isChatPath } from '../../../../server/chat/http';
import { chatRpc } from '../../../../server/chat/supabase';
import { AppError } from '@shop/domain';
import { randomUUID } from 'node:crypto';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const identity = createHandler({ authenticate, appOrigin: () => readConfig().APP_ORIGIN });
const catalogFallbackSearch = createCatalogFallbackSearch(catalogRepository, readTitles);
const catalogSearch = {
  async search(query: Parameters<typeof elasticsearch.search>[0], suggest: boolean) {
    try {
      const result = await elasticsearch.search(query, suggest);
      // The index only holds English titles: an empty Vietnamese search is retried against the translated titles.
      if (result.total === 0 && query.language === 'vi' && query.q) return catalogFallbackSearch.search(query, suggest);
      return result;
    }
    catch { return catalogFallbackSearch.search(query, suggest); }
  },
};
const catalog = createCatalogHandler({ repository: catalogRepository, search: catalogSearch, presentation: catalogPresentation, present: presentProducts, appOrigin: () => readConfig().APP_ORIGIN });
const marketplaceFallbackSearch = createMarketplaceFallbackSearch(commerceRpc);
const commerce = createCommerceHandler({authenticate,rpc:commerceRpc,search:input=>marketplaceSearch(input).catch(()=>marketplaceFallbackSearch(input)),appOrigin:()=>readConfig().APP_ORIGIN});
const chat = createChatHandler({authenticate,rpc:chatRpc,appOrigin:()=>readConfig().APP_ORIGIN});
const sales = createSalesHandler({authenticate,rpc:salesRpc,search:salesSearch,appOrigin:()=>readConfig().APP_ORIGIN});
const handle = async (request: Request) => {
  const path=new URL(request.url).pathname;
  const image=path.match(/^\/api\/v1\/seller\/shops\/([^/]+)\/images$/);
  if(image&&request.method==='POST'){
    const requestId=randomUUID();const headers={'Cache-Control':'no-store','X-Request-Id':requestId,'X-Content-Type-Options':'nosniff'};
    try{return Response.json(await uploadImage(request,image[1]!),{status:201,headers});}
    catch(error){const safe=error instanceof AppError?error:new AppError(503,'SERVICE_UNAVAILABLE','Dịch vụ ảnh tạm thời không khả dụng.');return Response.json({error:{code:safe.code,message:safe.message,request_id:requestId}},{status:safe.status,headers});}
  }
  if (/^\/api\/v1\/sales(?:\/|$)/.test(path)) return sales(request);
  return isChatPath(path) ? chat(request) : isCommercePath(path) ? commerce(request) : isCatalogPath(path) ? catalog(request) : identity(request);
};
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE, handle as PUT };
