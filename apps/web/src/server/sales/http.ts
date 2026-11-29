import { randomUUID } from 'node:crypto';
import { AppError } from '@shop/domain';
import { z } from '@shop/contracts';
import {
 inputs, resource, pagination, inventoryAllocation, inventoryFilter,
 movementInput, movementFilter,
} from './contracts';
import { parseBody } from '../http';

type Dependencies = {
 authenticate: (request: Request) => Promise<unknown>;
 appOrigin: () => string;
 rpc: (request: Request, input: Record<string, unknown>) => Promise<unknown>;
};

export function createSalesHandler(deps: Dependencies) {
 return async (request: Request) => {
  const requestId = randomUUID();
  const headers = {
   'Cache-Control':'no-store',
   'X-Request-Id':requestId,
   'X-Content-Type-Options':'nosniff',
  };
  try {
   const url = new URL(request.url);
   const match = url.pathname.match(/^\/api\/v1\/sales\/(categories|products|customers|warehouses|inventory)(?:\/([^/]+))?(?:\/([^/]+))?$/);
   if (!match) throw new AppError(404,'NOT_FOUND','Không tìm thấy endpoint.');
   if (request.headers.get('origin') && request.headers.get('origin') !== deps.appOrigin()) {
    throw new AppError(403,'FORBIDDEN','Nguồn không được phép.');
   }
   await deps.authenticate(request);

   const resourceName = match[1]!;
   const firstSegment = match[2] ?? null;
   const secondSegment = match[3] ?? null;
   const method = request.method;

   if (resourceName === 'inventory') {
    let table: string;
    let op: string;
    let data: unknown;
    if (firstSegment === null && secondSegment === null && method === 'GET') {
     table='inventory'; op='list'; data=parseQuery(url,inventoryFilter);
    } else if (firstSegment === null && secondSegment === null && method === 'POST') {
     assertNoQuery(url); table='inventory'; op='allocate'; data=await parseBody(request,inventoryAllocation);
    } else if (firstSegment === null && secondSegment === null && method === 'DELETE') {
     assertNoQuery(url); table='inventory'; op='delete'; data=await parseBody(request,inventoryAllocation);
    } else if (firstSegment === 'movements' && secondSegment === null && method === 'GET') {
     table='stock_movements'; op='list'; data=parseQuery(url,movementFilter);
    } else if (firstSegment === 'movements' && secondSegment === null && method === 'POST') {
     assertNoQuery(url); table='stock_movements'; op='move'; data=await parseBody(request,movementInput);
    } else {
     throw new AppError(404,'NOT_FOUND','Không tìm thấy endpoint.');
    }

    const result = await deps.rpc(request,{table,op,data});
    const resultObject = result && typeof result === 'object' ? result as Record<string,unknown> : null;
    const status = op === 'allocate' && resultObject?.created === true ? 201 : 200;
    return Response.json(result,{status,headers});
   }

   if (secondSegment !== null && secondSegment !== 'active') {
    throw new AppError(404,'NOT_FOUND','Không tìm thấy endpoint.');
   }
   const table = resource.parse(resourceName);
   const activeRoute = secondSegment === 'active';
   if (activeRoute && firstSegment === null) throw new AppError(404,'NOT_FOUND','Không tìm thấy endpoint.');
   const id = firstSegment ? z.uuid().parse(firstSegment) : null;
   const op = activeRoute && method === 'PATCH' ? 'active' :
    !activeRoute && method === 'GET' ? (id ? 'get' : 'list') :
    !activeRoute && method === 'POST' && !id ? 'create' :
    !activeRoute && method === 'PUT' && id ? 'update' :
    !activeRoute && method === 'DELETE' && id ? 'delete' : null;
   if (!op) throw new AppError(404,'NOT_FOUND','Không tìm thấy endpoint.');

   let data: unknown = {};
   if (op === 'list') {
    data=parseQuery(url,pagination);
   } else {
    assertNoQuery(url);
    if (op === 'create' || op === 'update') data=await parseBody<unknown>(request,inputs[table]);
    if (op === 'active') data=await parseBody(request,z.strictObject({is_active:z.boolean()}));
   }
   return Response.json(await deps.rpc(request,{table,op,id,data}),{
    status:op === 'create' ? 201 : 200,
    headers,
   });
  } catch (error) {
   const safe = error instanceof AppError ? error :
    error instanceof z.ZodError ? new AppError(422,'VALIDATION_ERROR','Dữ liệu không hợp lệ.') :
    new AppError(503,'SERVICE_UNAVAILABLE','Dịch vụ chưa khả dụng.');
   return Response.json({error:{code:safe.code,message:safe.message,fields:safe.fields,request_id:requestId}}, {
    status:safe.status,
    headers,
   });
  }
 };
}

function assertNoQuery(url: URL): void {
 if (url.search) throw new AppError(422,'VALIDATION_ERROR','Không nhận tham số truy vấn.');
}

function parseQuery<T>(url: URL, schema: z.ZodType<T>): T {
 const query: Record<string,string> = {};
 for (const [key,value] of url.searchParams) {
  if (key in query) throw new AppError(422,'VALIDATION_ERROR','Tham số bị lặp.');
  query[key]=value;
 }
 return schema.parse(query);
}
