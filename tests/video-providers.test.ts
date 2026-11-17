import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadProviderVideo, generatePaidVideo } from '../apps/media-worker/src/video-providers';
import { bytePlusVideoCapabilities, paidVideoOptionsSchema, seedanceRejectedImageIndexes, wanVideoCapabilities, wanVideoDurationSupported, type PaidVideoOptions } from '../packages/schemas/src/video-options';

const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const original = { paid: process.env.ENABLE_PAID_PROVIDERS, viggle: process.env.VIGGLE_API_KEY, kling: process.env.KLING_API_KEY, seedance: process.env.SEEDANCE_API_KEY, bytePlus: process.env.BYTEPLUS_API_KEY, wan: process.env.WAN_API_KEY };
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals();
  for (const [key, value] of Object.entries({ ENABLE_PAID_PROVIDERS: original.paid, VIGGLE_API_KEY: original.viggle, KLING_API_KEY: original.kling, SEEDANCE_API_KEY: original.seedance, BYTEPLUS_API_KEY: original.bytePlus, WAN_API_KEY: original.wan })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

describe('paid video provider adapters', () => {
  it('submits Wan 2.7 with personal key, two frames, and polls the selected region', async () => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.WAN_API_KEY = 'system-key';
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ output: { task_id: 'wan-task' } }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ output: { task_status: 'SUCCEEDED', video_url: 'https://example.com/wan.mp4' }, usage: { video_duration: 7 } }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = generatePaidVideo({ provider: 'wan', model: 'wan2.7-i2v', prompt: 'Slow camera pan', durationSec: 7, aspectRatio: '16:9', options: { provider: 'wan', durationSec: 7, resolution: '1080p', generateAudio: true, watermark: false, promptExtend: false }, jobId: 'wan-job', apiKey: 'personal-key', credentialSource: 'personal', wanRegion: 'intl', images: [image], lastFrame: image, onSubmitted: async () => {}, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ providerJobId: 'wan-task', url: 'https://example.com/wan.mp4', providerUsage: { video_duration: 7 } });
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis', 'https://dashscope-intl.aliyuncs.com/api/v1/tasks/wan-task']);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer personal-key');
    expect(fetchMock.mock.calls[0][1].headers['X-DashScope-Async']).toBe('enable');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.input.media.map((frame: { type: string }) => frame.type)).toEqual(['first_frame', 'last_frame']);
    expect(body.parameters).toMatchObject({ resolution: '1080P', duration: 7, prompt_extend: false });
  });

  it('uses the admin system key and legacy Wan 2.6 request shape', async () => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.WAN_API_KEY = 'system-key';
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ output: { task_id: 'legacy-task' } }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ output: { task_status: 'SUCCEEDED', video_url: 'https://example.com/legacy.mp4' } }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = generatePaidVideo({ provider: 'wan', model: 'wan2.6-i2v-flash', prompt: 'Slow camera pan', durationSec: 5, aspectRatio: '16:9', options: { provider: 'wan', durationSec: 5, resolution: '720p', generateAudio: false, watermark: true, promptExtend: true }, jobId: 'wan-legacy', apiKey: 'personal-key', credentialSource: 'system', wanRegion: 'china', images: [image], onSubmitted: async () => {}, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ providerJobId: 'legacy-task' });
    expect(fetchMock.mock.calls[0][0]).toContain('dashscope.aliyuncs.com');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer system-key');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.input.img_url).toMatch(/^data:image\/png;base64,/);
    expect(body.input.media).toBeUndefined();
    expect(body.parameters).toMatchObject({ audio: false, shot_type: 'single', resolution: '720P' });
  });

  it('rejects unsupported Wan settings before calling the paid API', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'true';
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const base = { provider: 'wan' as const, model: 'wan2.2-i2v-flash', prompt: 'Slow camera pan', durationSec: 5, aspectRatio: '16:9', options: { provider: 'wan' as const, durationSec: 5, resolution: '720p' as const, generateAudio: false, watermark: false, promptExtend: true }, jobId: 'wan-invalid', apiKey: 'personal-key', credentialSource: 'personal' as const, images: [image], onSubmitted: async () => {}, onProgress: async () => {} };
    await expect(generatePaidVideo({ ...base, options: { ...base.options, generateAudio: true } })).rejects.toThrow('Thông số');
    await expect(generatePaidVideo({ ...base, prompt: 'x'.repeat(801) })).rejects.toThrow('Thông số');
    await expect(generatePaidVideo({ ...base, model: 'wan2.7-t2v' })).rejects.toThrow('Thông số');
    expect(wanVideoDurationSupported('wan2.5-i2v-preview', 7)).toBe(false);
    expect(wanVideoCapabilities('wan2.6-i2v-2026-10-01')?.protocol).toBe('legacy');
    expect(wanVideoCapabilities('wan3.0-i2v')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['viggle', 'viggle-h3', 'https://apis.viggle.ai/v1/videos', { id: 'vid-1' }, { status: 'ready', video_url: 'https://example.com/video.mp4' }],
    ['kling', 'kling-3.0', 'https://api-singapore.klingai.com/image-to-video/kling-3.0', { code: 0, data: { id: 'kg-1' } }, { code: 0, data: [{ status: 'succeeded', outputs: [{ type: 'video', url: 'https://example.com/video.mp4' }] }] }],
    ['seedance', 'dreamina-seedance-2-0-260128', 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks', { id: 'sd-1' }, { status: 'succeeded', content: { video_url: 'https://example.com/video.mp4' } }],
  ] as const)('submits %s with the approved image and polls the task', async (provider, model, endpoint, created, finished) => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true';
    process.env.VIGGLE_API_KEY = 'test-key'; process.env.KLING_API_KEY = 'test-key'; process.env.SEEDANCE_API_KEY = 'test-key'; process.env.BYTEPLUS_API_KEY = '';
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

  it('uses BytePlus ModelArk credentials and Seedance 2.5 reference task settings', async () => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.BYTEPLUS_API_KEY = 'byteplus-test-key'; process.env.SEEDANCE_API_KEY = '';
    const second = Buffer.concat([image, Buffer.from('second')]);
    const longPrompt = 'A slow continuous camera move. '.repeat(100);
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'bp-task' }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'succeeded', content: { video_url: 'https://example.com/byteplus.mp4' } }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = generatePaidVideo({ provider: 'seedance', model: 'dreamina-seedance-2-5-260628', prompt: longPrompt, durationSec: 8, aspectRatio: '9:16', options: { provider: 'seedance', durationSec: 8, resolution: '1080p', aspectRatio: '9:16', generateAudio: false, watermark: false, seed: 23 }, jobId: 'bp-job', images: [image, second], onSubmitted: async () => {}, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ providerJobId: 'bp-task', url: 'https://example.com/byteplus.mp4' });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer byteplus-test-key');
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.content[0].text).toBe(longPrompt);
    expect(request).toMatchObject({ model: 'dreamina-seedance-2-5-260628', duration: 8, resolution: '1080p', ratio: '9:16', generate_audio: false, omni_reference_task_type: 'reference', seed: 23 });
    expect(request.content.slice(1)).toHaveLength(2);
    expect(request.content[1].role).toBe('reference_image');
    expect(request.content[2].image_url.url).toContain(second.toString('base64'));
  });

  it('rejects Seedance prompts above Film Studio 5000 characters before a paid request', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.BYTEPLUS_API_KEY = 'test-key';
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await expect(generatePaidVideo({ provider: 'seedance', model: 'dreamina-seedance-2-5-260628', prompt: 'A'.repeat(5001), durationSec: 5, aspectRatio: '9:16', options: { provider: 'seedance', durationSec: 5, resolution: '720p', aspectRatio: '9:16', generateAudio: false, watermark: false }, jobId: 'long-prompt', images: [image], onSubmitted: async () => {}, onProgress: async () => {} })).rejects.toThrow(/5000/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps BytePlus fast and mini resolution limits', () => {
    expect(bytePlusVideoCapabilities('dreamina-seedance-2-0-fast-260128')?.resolutions).toEqual(['480p', '720p']);
    expect(bytePlusVideoCapabilities('dreamina-seedance-2-5-260628')?.maxImages).toBe(30);
    expect(bytePlusVideoCapabilities('other-model')).toBeNull();
  });

  it.each(['seedance-1-0-pro-fast-251015', 'seedance-1-0-pro-250528'])('sends one first frame to %s without unsupported audio settings', async model => {
    vi.useFakeTimers();
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.BYTEPLUS_API_KEY = 'byteplus-test-key';
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'sd-10' }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'succeeded', content: { video_url: 'https://example.com/shot.mp4' } }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = generatePaidVideo({ provider: 'seedance', model, prompt: 'One slow action', durationSec: 5, aspectRatio: '16:9', options: { provider: 'seedance', durationSec: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: false, watermark: false }, jobId: 'job-10', images: [image], trustedImageUrls: ['https://example.com/original-seedream.png'], onSubmitted: async () => {}, onProgress: async () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toMatchObject({ providerJobId: 'sd-10' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.content[1]).toMatchObject({ role: 'first_frame', image_url: { url: 'https://example.com/original-seedream.png' } });
    expect(body.generate_audio).toBeUndefined();
    expect(body.omni_reference_task_type).toBeUndefined();
    expect(bytePlusVideoCapabilities(model)).toMatchObject({ imageMode: 'first_frame', maxImages: 1, maxDurationSec: 12 });
  });

  it('rejects multiple images for Seedance 1.0 before contacting ModelArk', async () => {
    process.env.ENABLE_PAID_PROVIDERS = 'true'; process.env.BYTEPLUS_API_KEY = 'byteplus-test-key';
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await expect(generatePaidVideo({ provider: 'seedance', model: 'seedance-1-0-pro-fast-251015', prompt: 'A scene', durationSec: 5, aspectRatio: '16:9', options: { provider: 'seedance', durationSec: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: false, watermark: false }, jobId: 'job-10-extra', images: [image, image], onSubmitted: async () => {}, onProgress: async () => {} })).rejects.toThrow('Tối đa 1 ảnh');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps ModelArk content positions to the submitted reference image order', () => {
    expect(seedanceRejectedImageIndexes("The input image 'content[1]' 'content[4]' 'content[5]' 'content[7]' may contain real person")).toEqual([1, 4, 5, 7]);
    expect(seedanceRejectedImageIndexes('Provider HTTP 400: invalid resolution at content[1]')).toEqual([]);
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
