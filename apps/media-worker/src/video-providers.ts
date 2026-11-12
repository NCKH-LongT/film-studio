import { lookup } from 'node:dns/promises';

export type PaidProvider = 'viggle' | 'kling' | 'seedance';
export type ProviderInput = { provider: PaidProvider; model: string; prompt: string; durationSec: number; aspectRatio: string; jobId: string; images: Buffer[]; lastFrame?: Buffer | null; existingTaskId?: string | null; onSubmitted: (id: string) => Promise<void>; onProgress: (message: string, progress: number) => Promise<void> };

function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new Error('Ảnh tham chiếu phải là PNG, JPEG hoặc WebP');
}
const imageName = (mime: string) => mime === 'image/jpeg' ? 'frame.jpg' : mime === 'image/webp' ? 'frame.webp' : 'frame.png';

async function jsonRequest(url: string, key: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${key}`, ...init.headers }, signal: AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) throw new Error(`Provider HTTP ${response.status}: ${String(data.error?.message || data.message || 'request failed').slice(0, 300)}`);
  return data;
}

function keyFor(provider: PaidProvider) {
  const key = provider === 'viggle' ? process.env.VIGGLE_API_KEY : provider === 'kling' ? process.env.KLING_API_KEY : process.env.SEEDANCE_API_KEY;
  if (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !key) throw new Error('Provider trả phí chưa được bật hoặc thiếu API key');
  return key;
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function generatePaidVideo(input: ProviderInput): Promise<{ url: string; providerJobId: string; actualCost?: number }> {
  const key = keyFor(input.provider);
  if (!input.images.length) throw new Error('Shot chưa có ảnh đã duyệt để gửi provider');
  const firstImage = input.images[0]!;
  const maxImageBytes = input.provider === 'viggle' ? 20 * 1024 * 1024 : input.provider === 'seedance' ? 30 * 1024 * 1024 : 50 * 1024 * 1024;
  if (input.images.some(image => image.length > maxImageBytes) || input.lastFrame && input.lastFrame.length > maxImageBytes) throw new Error(`Ảnh tham chiếu vượt giới hạn ${maxImageBytes / 1024 / 1024} MB của ${input.provider}`);
  if (input.provider === 'seedance' && input.images.reduce((size, image) => size + image.length, 0) > 45 * 1024 * 1024) throw new Error('Tổng ảnh Seedance vượt giới hạn request 64 MB sau khi mã hóa Base64');
  let taskId = input.existingTaskId || '';
  if (!taskId) {
    if (input.provider === 'viggle') {
      const form = new FormData();
      form.set('prompt', input.prompt);
      form.set('quality', 'high');
      form.set('duration_s', String(input.durationSec));
      form.set('resolution', '768p');
      form.set('aspect_ratio', input.aspectRatio === '9:16' ? '9:16' : '16:9');
      const firstMime = imageMime(firstImage);
      form.set('first_frame_image', new Blob([new Uint8Array(firstImage)], { type: firstMime }), imageName(firstMime));
      if (input.lastFrame) { const lastMime = imageMime(input.lastFrame); form.set('last_frame_image', new Blob([new Uint8Array(input.lastFrame)], { type: lastMime }), imageName(lastMime)); }
      const response = await jsonRequest('https://apis.viggle.ai/v1/videos', key, { method: 'POST', body: form });
      taskId = String(response.id || '');
    } else if (input.provider === 'kling') {
      if (imageMime(firstImage) === 'image/webp' || input.lastFrame && imageMime(input.lastFrame) === 'image/webp') throw new Error('Kling image-to-video chỉ nhận PNG hoặc JPEG');
      const contents: Record<string, string>[] = [{ type: 'prompt', text: input.prompt.slice(0, 2500) }, { type: 'first_frame', url: firstImage.toString('base64') }];
      if (input.lastFrame) contents.push({ type: 'last_frame', url: input.lastFrame.toString('base64') });
      const response = await jsonRequest('https://api-singapore.klingai.com/image-to-video/kling-3.0', key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents, settings: { resolution: '720p', duration: input.durationSec, audio: 'off', multi_shot: false }, options: { external_task_id: input.jobId } }) });
      if (response.code !== 0) throw new Error(`Kling: ${String(response.message || response.code).slice(0, 200)}`);
      taskId = String(response.data?.id || '');
    } else {
      if (!/^dreamina-seedance-2[-.]/.test(input.model)) throw new Error('SEEDANCE_MODEL phải là model Dreamina Seedance 2.0/2.5 hỗ trợ reference_image');
      if (input.images.length > 9) throw new Error('Tối đa 9 ảnh tham chiếu cho cấu hình Seedance này');
      const content = [{ type: 'text', text: input.prompt.slice(0, 4000) }, ...input.images.map(image => ({ type: 'image_url', image_url: { url: `data:${imageMime(image)};base64,${image.toString('base64')}` }, role: 'reference_image' }))];
      const response = await jsonRequest('https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks', key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: input.model, content, duration: input.durationSec, resolution: '720p' }) });
      taskId = String(response.id || '');
    }
    if (!taskId) throw new Error('Provider không trả task ID');
    await input.onSubmitted(taskId);
  }
  for (let attempt = 0; attempt < 180; attempt++) {
    await delay(5000);
    const response = input.provider === 'viggle'
      ? await jsonRequest(`https://apis.viggle.ai/v1/videos/${encodeURIComponent(taskId)}`, key)
      : input.provider === 'kling'
        ? await jsonRequest(`https://api-singapore.klingai.com/tasks?task_ids=${encodeURIComponent(taskId)}`, key)
        : await jsonRequest(`https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`, key);
    if (input.provider === 'kling' && response.code !== 0) throw new Error(`Kling: ${String(response.message || response.code).slice(0, 200)}`);
    const result = input.provider === 'kling' ? response.data?.[0] : response;
    const status = String(result?.status || '');
    if (['failed', 'cancelled', 'canceled'].includes(status)) throw new Error(`${input.provider} thất bại: ${String(result?.error?.message || result?.message || status).slice(0, 250)}`);
    if (['ready', 'succeeded'].includes(status)) {
      const url = input.provider === 'viggle' ? result.video_url : input.provider === 'kling' ? result.outputs?.find((item: any) => item.type === 'video')?.url : result.content?.video_url;
      if (!url) throw new Error('Provider báo hoàn tất nhưng thiếu URL video');
      const billed = input.provider === 'kling' ? result.billing?.find((item: any) => item.charge_type === 'cash' && item.currency === 'USD') : null;
      return { url, providerJobId: taskId, ...(billed && Number.isFinite(Number(billed.amount)) ? { actualCost: Number(billed.amount) } : {}) };
    }
    if (attempt % 6 === 0) await input.onProgress(`Provider đang xử lý (${status || 'queued'})`, Math.min(70, 20 + Math.floor(attempt / 3)));
  }
  throw new Error('Quá thời gian chờ provider; task ID đã lưu, kiểm tra job trước khi tạo lại');
}

function privateAddress(address: string) {
  return /^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|::1$|fc|fd|fe80|::ffff:(?:10\.|127\.|192\.168\.))/.test(address);
}

export async function downloadProviderVideo(rawUrl: string): Promise<Buffer> {
  let url = rawUrl;
  for (let redirects = 0; redirects < 4; redirects++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('URL video provider không hợp lệ');
    const addresses = await lookup(parsed.hostname, { all: true });
    if (!addresses.length || addresses.some(item => privateAddress(item.address))) throw new Error('URL video trỏ tới mạng nội bộ');
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(180000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Provider trả chuyển hướng thiếu URL');
      url = new URL(location, url).toString();
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Không tải được video: HTTP ${response.status}`);
    if (Number(response.headers.get('content-length') || 0) > 500 * 1024 * 1024) throw new Error('Video vượt giới hạn 500 MB');
    const chunks: Buffer[] = []; let total = 0;
    for await (const chunk of response.body) { const bytes = Buffer.from(chunk); total += bytes.length; if (total > 500 * 1024 * 1024) throw new Error('Video vượt giới hạn 500 MB'); chunks.push(bytes); }
    const video = Buffer.concat(chunks);
    if (video.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Provider trả dữ liệu không phải MP4');
    return video;
  }
  throw new Error('Video có quá nhiều chuyển hướng');
}
