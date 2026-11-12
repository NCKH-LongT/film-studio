import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadProviderVideo, generatePaidVideo } from '../apps/media-worker/src/video-providers';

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
    const result = generatePaidVideo({ provider, model, prompt: 'A character runs', durationSec: 5, aspectRatio: '16:9', jobId: 'job-1', images: [image], onSubmitted: submitted, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ url: 'https://example.com/video.mp4' });
    expect(fetchMock.mock.calls[0][0]).toBe(endpoint);
    expect(submitted).toHaveBeenCalledTimes(1);
    const body = fetchMock.mock.calls[0][1].body;
    if (provider === 'viggle') {
      expect(body.get('first_frame_image')).toBeInstanceOf(Blob);
      expect(body.get('quality')).toBe('high');
    }
    if (provider === 'kling') expect(JSON.parse(body).contents[1].url).toBe(image.toString('base64'));
    if (provider === 'seedance') expect(JSON.parse(body).content[1].role).toBe('reference_image');
  });

  it('blocks paid calls without the server switch and rejects private download URLs', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'false'; process.env.KLING_API_KEY = 'test-key';
    await expect(generatePaidVideo({ provider: 'kling', model: 'kling-3.0', prompt: 'test', durationSec: 5, aspectRatio: '16:9', jobId: 'job-1', images: [image], onSubmitted: async () => {}, onProgress: async () => {} })).rejects.toThrow('chưa được bật');
    await expect(downloadProviderVideo('https://127.0.0.1/video.mp4')).rejects.toThrow('mạng nội bộ');
  });
});
