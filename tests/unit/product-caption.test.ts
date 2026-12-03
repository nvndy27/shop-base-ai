import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@shop/domain';
import { createCaptionHandler, createCaptionModel } from '../../apps/web/src/server/commerce/caption';
import { prepareCaptionImage, readImageBody, sanitizeImage } from '../../apps/web/src/server/commerce/images';

const shop = 'e4f18e4d-3240-4130-9e81-dfc6e7d7d913';
const origin = 'http://localhost:5175';
const file = Buffer.from('fixture');
const suggested = { title: 'Bình nước màu xanh', description: 'Bình có thân màu xanh và nắp đen.' };
function request(init: RequestInit = {}) {
  return new Request(`${origin}/api/v1/seller/shops/${shop}/caption`, {
    method: 'POST', body: file, headers: { origin, 'content-type': 'image/png' }, ...init,
  });
}
function setup() {
  const authorize = vi.fn(async (_request: Request, _shop: string) => {});
  const decode = vi.fn(async (_request: Request, _signal: AbortSignal) => file);
  const generate = vi.fn(async (_image: Buffer, _signal: AbortSignal) => ({...suggested, model: 'qwen3-vl:2b-instruct'}));
  const enabled = vi.fn(() => true);
  return { authorize, decode, generate, enabled,
    run: createCaptionHandler({ appOrigin: () => origin, authorize, decode, model: { generate, enabled } }) };
}
function answer(content: unknown, more = {}) {
  return Response.json({ done: true, done_reason: 'stop', message: { content: JSON.stringify(content) }, ...more });
}
describe('seller caption route', () => {
  it('authorizes the exact shop before decoding, and returns a private draft only', async () => {
    const f = setup();
    const source = request();
    const result = await f.run(source, shop);
    expect(f.authorize).toHaveBeenCalledWith(source, shop);
    expect(f.authorize.mock.invocationCallOrder[0]).toBeLessThan(f.decode.mock.invocationCallOrder[0]!);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toEqual({...suggested, model: 'qwen3-vl:2b-instruct'});
  });
  it('rejects wrong origin, malformed id, unauthenticated and no catalog permission before inference', async () => {
    const f = setup();
    expect((await f.run(request({ headers: { origin: 'https://different.invalid' } }), shop)).status).toBe(403);
    expect((await f.run(request(), 'not-a-uuid')).status).toBe(422);
    f.authorize.mockRejectedValueOnce(new AppError(401, 'UNAUTHENTICATED', 'Vui lòng đăng nhập.'));
    expect((await f.run(request(), shop)).status).toBe(401);
    f.authorize.mockRejectedValueOnce(new AppError(404, 'NOT_FOUND', 'Không tìm thấy tài nguyên.'));
    expect((await f.run(request(), shop)).status).toBe(404);
    expect(f.decode).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  });
  it('fails closed when disabled and when already generating, then recovers from failures', async () => {
    const f = setup();
    f.enabled.mockReturnValueOnce(false);
    expect((await f.run(request(), shop)).status).toBe(503);
    let reject!: (error: Error) => void;
    f.generate.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const pending = f.run(request(), shop);
    await vi.waitFor(() => expect(f.generate).toHaveBeenCalledOnce());
    expect((await f.run(request(), shop)).status).toBe(429);
    reject(new Error('private-local-message'));
    const failed = await pending;
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain('private-local-message');
    expect((await f.run(request(), shop)).status).toBe(200);
  });
  it('decodes actual PNG bytes and rejects a visually blank image', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGN0rL3EwMDAxMDAwMDAAAASWQGUR4YO2gAAAABJRU5ErkJggg==', 'base64');
    const output = await sanitizeImage(png, 768);
    expect(output.toString('ascii', 0, 4)).toBe('RIFF');
    expect(output.toString('ascii', 8, 12)).toBe('WEBP');
    await expect(prepareCaptionImage(request({ body: png }), new AbortController().signal))
      .rejects.toMatchObject({ code: 'CAPTION_UNCLEAR' });
  });
  it('rejects fake and overflowing images without trusting their MIME type', async () => {
    await expect(sanitizeImage(file, 768)).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
    const large = request({ body: Buffer.alloc(5242881), headers: { 'content-type': 'image/jpeg' } });
    await expect(readImageBody(large)).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
    await expect(readImageBody(request({ headers: { 'content-type': 'text/plain' } }))).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  });
});
describe('local multimodal adapter', () => {
  it('sends only image and fixed prompt to the local model, not credentials or shop metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(answer({ usable: true, ...suggested }));
    const model = createCaptionModel({ SELLER_CAPTION_ENABLED: 'true' }, fetcher);
    expect(model.enabled()).toBe(true);
    expect(await model.generate(file, new AbortController().signal)).toEqual({...suggested, model: 'qwen3-vl:2b-instruct'});
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(options?.redirect).toBe('error');
    expect(options?.headers).toEqual({ 'Content-Type': 'application/json' });
    const body = JSON.parse(String(options?.body));
    expect(body.model).toBe('qwen3-vl:2b-instruct');
    expect(body.messages[0].images).toEqual([file.toString('base64')]);
    expect(body).not.toHaveProperty('tools');
    expect(options?.body).not.toContain(shop);
  });
  it('rejects invalid configuration, unclear/oversized output, HTML and tools', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const signal = new AbortController().signal;
    await expect(createCaptionModel({ SELLER_CAPTION_MODEL: 'arbitrary-cloud' }, fetcher).generate(file, signal))
      .rejects.toMatchObject({ code: 'CAPTION_UNAVAILABLE' });
    expect(fetcher).not.toHaveBeenCalled();
    const model = createCaptionModel({}, fetcher);
    fetcher.mockResolvedValueOnce(answer({ usable: false, title: '', description: '' }));
    await expect(model.generate(file, signal)).rejects.toMatchObject({ code: 'CAPTION_UNCLEAR' });
    fetcher.mockResolvedValueOnce(answer({ usable: true, ...suggested, description: '<img>' }));
    await expect(model.generate(file, signal)).rejects.toThrow();
    fetcher.mockResolvedValueOnce(answer(null, { message: { content: '{}', tool_calls: [{}] } }));
    await expect(model.generate(file, signal)).rejects.toThrow();
    fetcher.mockResolvedValueOnce(new Response('a'.repeat(16385)));
    await expect(model.generate(file, signal)).rejects.toThrow();
  });
});
