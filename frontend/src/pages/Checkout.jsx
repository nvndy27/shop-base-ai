import { useCallback,useEffect,useRef,useState } from 'react';
import { Link,useNavigate } from 'react-router-dom';
import { commerceApi,useCommerceResource,vnd } from '../commerce/api';
import ResourceStatus from '../commerce/ResourceStatus';
import '../commerce/Commerce.css';

export default function Checkout(){
const addresses=useCommerceResource('/api/v1/me/addresses');const [address,setAddress]=useState(''),[quote,setQuote]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
const key=useRef(null),navigate=useNavigate();
const refreshQuote=useCallback(async(signal)=>{setBusy(true);setError('');try{const q=await commerceApi('/api/v1/checkout/quote',{method:'POST',body:{},signal});if(signal?.aborted)return;setQuote(q);key.current={quote_id:q.id,request_key:crypto.randomUUID(),address_id:''};}catch(e){if(!signal?.aborted){setQuote(null);setError(e.message);}}finally{if(!signal?.aborted)setBusy(false);}},[]);
useEffect(()=>{const controller=new AbortController();void refreshQuote(controller.signal);return()=>controller.abort();},[refreshQuote]);
async function submit(event){event.preventDefault();if(!quote||!address)return;setBusy(true);setError('');if(key.current.address_id!==address)key.current={quote_id:quote.id,request_key:crypto.randomUUID(),address_id:address};try{await commerceApi('/api/v1/orders',{method:'POST',body:{...key.current,payment_method:'cod'}});navigate('/orders');}catch(e){setError(e.message);}finally{setBusy(false);}}
return <div className="container account-page commerce-page"><Link to="/cart" className="page-back-link">← Về giỏ hàng</Link><h1>Đặt hàng</h1><ResourceStatus {...addresses}/>{error&&<p className="commerce-message" role="alert">{error}</p>}<form className="commerce-split" onSubmit={submit}>
<div className="commerce-stack">
  <section className="commerce-panel commerce-form"><h2>Địa chỉ giao hàng</h2><label>Địa chỉ<select required value={address} onChange={e=>setAddress(e.target.value)}><option value="">Chọn địa chỉ</option>{addresses.data?.items.map(a=><option value={a.id} key={a.id}>{a.recipient_name} · {a.address_line}, {a.province}</option>)}</select></label><Link className="button-link" to="/addresses">Thêm hoặc sửa địa chỉ</Link></section>
  <section className="commerce-panel"><h2>Sản phẩm đặt mua</h2>{quote?<ul className="line-list">{quote.items.map(item=><li className="line-item" key={item.variant_id}>{item.image_url&&<img src={item.image_url} alt=""/>}<div className="line-item-text"><p>{item.title}</p><p className="commerce-note">{item.name} × {item.quantity}</p></div><strong>{vnd(item.price_vnd*item.quantity)}</strong></li>)}</ul>:<p className="commerce-note">{busy?'Đang lấy báo giá...':'Chưa có báo giá.'}</p>}</section>
</div>
<aside className="commerce-panel commerce-aside summary-rows"><h2>Thanh toán</h2>
  {quote&&<><div className="summary-row"><span>Phí giao hàng</span><strong>{vnd(quote.shipping)}</strong></div><div className="summary-row is-total"><span>Tổng cộng</span><strong>{vnd(quote.total)}</strong></div></>}
  <p className="commerce-note">Thanh toán khi nhận hàng (COD).{quote&&` Báo giá có hiệu lực đến ${new Date(quote.expires_at).toLocaleTimeString('vi-VN')}.`}</p>
  <button className="button-primary" disabled={busy||!quote||!address}>{busy?'Đang xử lý...':'Xác nhận đặt hàng'}</button>
  <button type="button" className="button-outline" disabled={busy} onClick={()=>refreshQuote()}>Cập nhật báo giá</button>
</aside>
</form></div>;
}
