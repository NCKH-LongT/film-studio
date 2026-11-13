export async function readStudioJson<T>(response: Response, optional = false): Promise<T | null> {
  const body = await response.text();
  let data: unknown = null;
  if (body.trim()) {
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error(`Phản hồi từ máy chủ không phải JSON hợp lệ (HTTP ${response.status}).`);
    }
  }
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'message' in data ? data.message : null;
    throw new Error(typeof message === 'string' ? message : `HTTP ${response.status}`);
  }
  if (data === null && !optional) throw new Error('Máy chủ trả về phản hồi rỗng. Vui lòng thử lại.');
  return data as T | null;
}
