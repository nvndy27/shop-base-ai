import { useEffect, useRef, useState } from 'react';
import { suggestProductCaption, validateProductImage } from './upload';

export default function ProductCaption({ shopId, uploadedImage, disabled, onApply }) {
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(null);
  const file = selected ?? uploadedImage;

  useEffect(() => () => active.current?.abort(), []);

  function choose(event) {
    const next = event.target.files?.[0];
    event.target.value = '';
    if (!next) return;
    active.current?.abort();
    active.current = null;
    setDraft(null);
    setPending(false);
    try {
      validateProductImage(next);
      setSelected(next);
      setError('');
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function generate() {
    if (!file || active.current || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    setDraft(null);
    setError('');
    setPending(true);
    try {
      const value = await suggestProductCaption(shopId, file, controller.signal);
      if (!controller.signal.aborted) setDraft(value);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return <fieldset className="commerce-form commerce-caption" disabled={disabled}>
    <legend>Gợi ý nội dung từ ảnh</legend>
    <label>Chọn ảnh để tạo gợi ý
      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} />
    </label>
    <span className="commerce-note">{file ? `Ảnh đang chọn: ${file.name}` : 'Chọn JPEG, PNG hoặc WebP tối đa 5 MB.'}</span>
    <button type="button" className="button-outline" disabled={!file || pending} onClick={generate}>
      {pending ? 'Đang phân tích ảnh…' : 'Tạo tiêu đề và mô tả'}
    </button>
    {pending && <p className="commerce-note" role="status">Mất tối đa khoảng 90 giây. Bạn vẫn có thể soạn tay.</p>}
    {error && <p className="commerce-message" role="alert">{error}</p>}
    {draft && <section aria-label="Nội dung AI gợi ý">
      <strong>{draft.title}</strong>
      <p>{draft.description}</p>
      <p className="commerce-note">Kiểm tra nội dung, nhất là chất liệu và thông số, trước khi dùng. Không tự lưu hay đăng sản phẩm.</p>
      <div className="commerce-actions">
        <button type="button" className="button-outline" onClick={() => { onApply(draft); setDraft(null); }}>Dùng gợi ý</button>
        <button type="button" className="button-outline" onClick={() => setDraft(null)}>Bỏ gợi ý</button>
      </div>
    </section>}
  </fieldset>;
}
