import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadProviderVideo, generatePaidVideo } from '../apps/media-worker/src/video-providers';
import { paidVideoOptionsSchema, type PaidVideoOptions } from '../packages/schemas/src/video-options';

const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const original = { paid: process.env.ENABLE_PAID_PROVIDERS, viggle: process.env.VIGGLE_API_KEY, kling: process.env.KLING_API_KEY, seedance: process.env.SEEDANCE_API_KEY };
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals();
  process.env.ENABLE_PAID_PROVIDERS = original.paid;
  process.env.VIGGLE_API_KEY = original.viggle;
  process.env.KLING_API_KEY = original.kling;
  process.env.SEEDANCE_API_KEY = original.seedance;
});

describe('paid video provider adapters', () => {
  it.each([
    ['viggle', 'viggle-h3', 'https://apis.viggle.ai/v1/videos', { id: 'vid-1' }, { status: 'ready', video_url: 'https://example.com/video.mp4' }],
    ['kling', 'kling-3.0', 'https://api-singapore.klingai.com/image-to-video/kling-3.0', { code: 0, data: { id: 'kg-1' } }, { code: 0, data: [{ status: 'succeeded', outputs: [{ type: 'video', url: 'https://example.com/video.mp4' }] }] }],
    ['seedance', 'dreamina-seedance-2-0-260321', 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks', { id: 'sd-1' }, { status: 'succeeded', content: { video_url: 'https://example.com/video.mp4' } }],
  ] as const)('submits %s with the approved image and polls the task', async (provider, model, endpoint, created, finished) => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true';
    process.env.VIGGLE_API_KEY = 'test-key'; process.env.KLING_API_KEY = 'test-key'; process.env.SEEDANCE_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => created }).mockResolvedValueOnce({ ok: true, json: async () => finished });
    vi.stubGlobal('fetch', fetchMock);
    const submitted = vi.fn().mockResolvedValue(undefined);
    const options: PaidVideoOptions = provider === 'viggle'
      ? { provider, durationSec: 12, resolution: '1080p', aspectRatio: '9:16', quality: 'low', imageMode: 'first_frame', enhance: false, watermark: true, seed: 42 }
      : provider === 'kling'
        ? { provider, durationSec: 12, resolution: '4k', audio: 'native', multiShot: true }
        : { provider, durationSec: 12, resolution: '480p', aspectRatio: '9:16', generateAudio: false, watermark: true };
    const result = generatePaidVideo({ provider, model, prompt: 'A character runs', durationSec: 5, aspectRatio: '16:9', options, jobId: 'job-1', images: [image], onSubmitted: submitted, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ url: 'https://example.com/video.mp4' });
    expect(fetchMock.mock.calls[0][0]).toBe(endpoint);
    expect(submitted).toHaveBeenCalledTimes(1);
    const body = fetchMock.mock.calls[0][1].body;
    if (provider === 'viggle') {
      expect(body.get('first_frame_image')).toBeInstanceOf(Blob);
      expect(body.get('quality')).toBe('low');
      expect(body.get('duration_s')).toBe('12');
      expect(body.get('resolution')).toBe('1080p');
      expect(body.get('aspect_ratio')).toBe('9:16');
      expect(body.get('seed')).toBe('42');
      expect(body.get('enhance')).toBe('false');
      expect(body.get('watermark')).toBe('true');
    }
    if (provider === 'kling') {
      const request = JSON.parse(body);
      expect(request.contents[1].url).toBe(image.toString('base64'));
      expect(request.settings).toMatchObject({ duration: 12, resolution: '4k', audio: 'native', multi_shot: true });
    }
    if (provider === 'seedance') {
      const request = JSON.parse(body);
      expect(request.content[1].role).toBe('reference_image');
      expect(request).toMatchObject({ duration: 12, resolution: '480p', ratio: '9:16', generate_audio: false, watermark: true });
    }
  });

  it('uploads all selected Viggle reference images without first or last frame fields', async () => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.VIGGLE_API_KEY = 'test-key';
    const second = Buffer.concat([image, Buffer.from('second')]);
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'vid-2' }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'ready', video_url: 'https://example.com/video.mp4' }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = generatePaidVideo({ provider: 'viggle', model: 'viggle-h3', prompt: 'One slow real-time movement', durationSec: 5, aspectRatio: '16:9', options: { provider: 'viggle', durationSec: 5, resolution: '768p', aspectRatio: '16:9', quality: 'high', imageMode: 'references', enhance: false, watermark: false }, jobId: 'job-2', images: [image, second], onSubmitted: async () => {}, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ providerJobId: 'vid-2' });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.getAll('reference_image')).toHaveLength(2);
    expect(form.get('first_frame_image')).toBeNull();
    expect(form.get('last_frame_image')).toBeNull();
    expect(Buffer.from(await (form.getAll('reference_image')[1] as Blob).arrayBuffer())).toEqual(second);
  });

  it('rejects more than four Viggle references before contacting the paid API', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.VIGGLE_API_KEY = 'test-key';
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await expect(generatePaidVideo({ provider: 'viggle', model: 'viggle-h3', prompt: 'One movement', durationSec: 5, aspectRatio: '16:9', options: { provider: 'viggle', durationSec: 5, resolution: '768p', aspectRatio: '16:9', quality: 'high', imageMode: 'references', enhance: false, watermark: false }, jobId: 'job-3', images: Array(5).fill(image), onSubmitted: async () => {}, onProgress: async () => {} })).rejects.toThrow('1–4 ảnh');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks paid calls without the server switch and rejects private download URLs', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'false'; process.env.KLING_API_KEY = 'test-key';
    await expect(generatePaidVideo({ provider: 'kling', model: 'kling-3.0', prompt: 'test', durationSec: 5, aspectRatio: '16:9', jobId: 'job-1', images: [image], onSubmitted: async () => {}, onProgress: async () => {} })).rejects.toThrow('chưa được bật');
    await expect(downloadProviderVideo('https://127.0.0.1/video.mp4')).rejects.toThrow('mạng nội bộ');
  });

  it('rejects invalid and cross-provider video options before submission', () => {
    expect(paidVideoOptionsSchema.safeParse({ provider: 'viggle', durationSec: 3, resolution: '768p', aspectRatio: '16:9', quality: 'high', enhance: true, watermark: false }).success).toBe(false);
    expect(paidVideoOptionsSchema.safeParse({ provider: 'kling', durationSec: 5, resolution: '768p', audio: 'off', multiShot: false }).success).toBe(false);
    expect(paidVideoOptionsSchema.safeParse({ provider: 'seedance', durationSec: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: true, watermark: false, quality: 'high' }).success).toBe(false);
  });
});
