import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach,describe,expect,it,vi } from 'vitest';
import { inputs } from '../../apps/web/src/server/commerce/contracts';
import { marketplaceSearch, marketplaceSearchQuery } from '../../apps/web/src/server/commerce/elasticsearch';
import { createMarketplaceFallbackSearch } from '../../apps/web/src/server/commerce/fallback';
import { createCommerceHandler } from '../../apps/web/src/server/commerce/http';
import { sanitizeImage } from '../../apps/web/src/server/commerce/images';

const shop='20000000-0000-4000-8000-000000000001';
describe('Commerce API boundaries',()=>{
  afterEach(()=>vi.restoreAllMocks());
  it('rejects client money, payment provider, reserved/owner and invalid quantities',()=>{
    expect(inputs.order_create.safeParse({quote_id:shop,address_id:shop,request_key:shop,payment_method:'online'}).success).toBe(false);
    expect(inputs.cart_put.safeParse({variant_id:shop,quantity:0}).success).toBe(false);
    expect(inputs.cart_put.safeParse({variant_id:shop,quantity:1,price:1}).success).toBe(false);
    expect(inputs.seller_variant.safeParse({shop_id:shop,product_id:shop,id:shop,sku:'SKU',name:'Blue',price_vnd:10000,active:true}).success).toBe(false);
  });
  it('supports local Storage URLs on the fixed dev port without accepting arbitrary image hosts',()=>{
    const input={shop_id:shop,title:'Local',description:'',category:'All_Beauty',sku:'LOCAL',name:'Default',price_vnd:10000,stock:1};
    const path=`/storage/v1/object/public/course-product-images/${shop}/${shop}.webp`;
    expect(inputs.seller_create.safeParse({...input,image_urls:[`http://127.0.0.1:54321${path}`]}).success).toBe(true);
    for(const origin of ['http://evil.test:54321','http://127.0.0.1:3000','http://localhost.evil.test:54321','http://user:pass@localhost:54321']){
      expect(inputs.seller_create.safeParse({...input,image_urls:[origin+path]}).success).toBe(false);
    }
  });
  it('rejects cross-origin requests before authentication and prevents path scope overrides',async()=>{
    const authenticate=vi.fn(),rpc=vi.fn();const handler=createCommerceHandler({authenticate,rpc,appOrigin:()=> 'http://localhost:5175',search:vi.fn()});
    const foreign=await handler(new Request('http://localhost/api/v1/cart',{headers:{Origin:'https://evil.invalid'}}));expect(foreign.status).toBe(403);expect(authenticate).not.toHaveBeenCalled();
    const override=await handler(new Request(`http://localhost/api/v1/seller/shops/${shop}/products`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shop_id:shop})}));expect(override.status).toBe(422);expect(rpc).not.toHaveBeenCalled();
  });
  it('bounds raw JSON, rejects unknown query DSL and validates private output',async()=>{
    const handler=createCommerceHandler({authenticate:vi.fn(),rpc:vi.fn().mockResolvedValue({items:[{buyer_id:shop}]}),appOrigin:()=> 'http://localhost:5175',search:vi.fn()});
    expect((await handler(new Request('http://localhost/api/v1/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:' '.repeat(17000)}))).status).toBe(422);
    expect((await handler(new Request('http://localhost/api/v1/marketplace/search?query=raw'))).status).toBe(422);
    expect((await handler(new Request('http://localhost/api/v1/orders'))).status).toBe(503);
  });
  it('search always filters visibility, hydrates published data, does not expose index source',()=>{
    const query=marketplaceSearchQuery({q:'nước hoa',category:'All_Beauty',sort:'price_asc',page:1});
    expect(query._source).toBe(false);expect(query.query.bool.filter).toContainEqual({term:{visible:true}});
    expect(query.query.bool.filter).toContainEqual({term:{category:'All_Beauty'}});
  });
  it('database search matches whole words without accents, sorts by price and reads every page',async()=>{
    const pid=(n:number)=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
    const make=(n:number,title:string,description='',price_vnd=1000*n)=>({id:pid(n),shop_id:shop,shop_name:'Shop',title,description,category:'Home_and_Kitchen',
      image_urls:['https://m.media-amazon.com/images/I/a.jpg'],version:1,status:'published',variants:[{id:pid(n),sku:'S',name:'V',price_vnd,version:1,active:true,available:1,on_hand:null}]});
    const all=[make(1,'Đèn bàn','Để nơi dễ thấy'),make(2,'Nồi inox',''),...Array.from({length:23},(_,i)=>make(i+3,'Chảo')),make(26,'Nồi chiên không dầu')];
    const rpc=vi.fn(async(_request:unknown,_op:unknown,input:unknown)=>{const page=(input as {page:number}).page;return {items:all.slice((page-1)*24,page*24),total:all.length};});
    const search=createMarketplaceFallbackSearch(rpc);
    expect(await search({q:'noi'})).toEqual({ids:[pid(2),pid(26),pid(1)],total:3});
    expect((await search({q:'nồi',sort:'price_desc'})).ids).toEqual([pid(26),pid(2),pid(1)]);
    expect(await search({q:'noi chien khong dau'})).toEqual({ids:[pid(26)],total:1});
    expect((await search({q:'no'})).total).toBe(0);expect((await search({q:'!!!'})).total).toBe(0);
    expect((await search({q:'chảo',page:2})).ids).toHaveLength(0);expect((await search({sort:'price_asc',page:2})).ids).toEqual([pid(25),pid(26)]);
  });
  it('fallback reads the catalog once per 30 s and drops products repeated across pages',async()=>{
    const pid=(n:number)=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
    const make=(n:number)=>({id:pid(n),shop_id:shop,shop_name:'S',title:'Chảo',description:'',category:'All_Beauty',status:'published',version:1,image_urls:[],variants:[{id:pid(1000+n),sku:'S',name:'N',price_vnd:1000,active:true,version:1,on_hand:1,reserved:0,available:1}]});
    // Page 2 starts with the last product of page 1, as after a publish between the two reads.
    const pages=[Array.from({length:24},(_,i)=>make(i+1)),[make(24),make(25)]];
    const rpc=vi.fn(async(_request:unknown,_op:unknown,input:unknown)=>({items:pages[(input as {page:number}).page-1]??[],total:26}));
    const search=createMarketplaceFallbackSearch(rpc);
    const now=vi.spyOn(Date,'now').mockReturnValue(0);
    expect((await Promise.all([search({q:'chảo'}),search({q:'chảo'})])).map(r=>r.total)).toEqual([25,25]);
    expect(rpc).toHaveBeenCalledTimes(2);
    now.mockReturnValue(31_000);await search({q:'chảo'});
    expect(rpc).toHaveBeenCalledTimes(4);
  });
  it('sharp dependencies that Vercel bundles are the hoisted versions sharp asks for',()=>{
    const require=createRequire(resolve(process.cwd(),'node_modules/.pnpm/node_modules/sharp/package.json'));
    const hoisted=resolve(process.cwd(),'node_modules/.pnpm/node_modules');
    const semver=require(resolve(hoisted,'semver')) as {satisfies:(version:string,range:string)=>boolean};
    const {dependencies}=require(resolve(hoisted,'sharp/package.json')) as {dependencies:Record<string,string>};
    for(const [name,range] of Object.entries(dependencies))
      expect(semver.satisfies((require(resolve(hoisted,name,'package.json')) as {version:string}).version,range),name).toBe(true);
  });
  it('real decoder rejects SVG, fake MIME/garbage and oversized bytes; outputs metadata-free WebP',async()=>{
    const root=process.cwd();const require=createRequire(resolve(root,'apps/web/package.json'));const sharpRequire=createRequire(require.resolve('next/package.json'));
    const sharp=sharpRequire('sharp') as (input:Buffer|{create:{width:number;height:number;channels:3;background:string}})=>{png:()=>{toBuffer:()=>Promise<Buffer>};metadata:()=>Promise<{format:string;exif?:Buffer;orientation?:number}>};
    const png=await sharp({create:{width:2,height:2,channels:3,background:'#ffffff'}}).png().toBuffer();
    vi.spyOn(process,'cwd').mockReturnValue(resolve(root,'apps/web'));
    await expect(sanitizeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).rejects.toMatchObject({code:'INVALID_IMAGE'});
    await expect(sanitizeImage(Buffer.from('not an image'))).rejects.toMatchObject({code:'INVALID_IMAGE'});
    await expect(sanitizeImage(Buffer.alloc(5242881))).rejects.toMatchObject({code:'INVALID_IMAGE'});
    const image=await sanitizeImage(png),metadata=await sharp(image).metadata();
    expect(metadata.format).toBe('webp');expect(metadata.exif).toBeUndefined();expect(metadata.orientation).toBeUndefined();
  });
});

describe('marketplace search failure log',()=>{
  afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
  it('logs only when the index is configured',async()=>{
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    vi.stubEnv('ELASTIC_MARKETPLACE_SEARCH_KEY_FILE','');
    await expect(marketplaceSearch({q:'a'})).rejects.toMatchObject({status:503});
    expect(log).not.toHaveBeenCalled();
    vi.stubEnv('ELASTIC_MARKETPLACE_SEARCH_KEY_FILE','/nonexistent');vi.stubEnv('ELASTIC_CA_FILE','/nonexistent');
    await expect(marketplaceSearch({q:'a'})).rejects.toMatchObject({status:503});
    expect(log).toHaveBeenCalledWith('marketplace_search_failed',expect.stringContaining('ENOENT'));
  });
});
