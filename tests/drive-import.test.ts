import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectDriveImages, DriveAccessBlockedError, driveCategory, driveLogicalIds, episodeHint, parseDriveFolderLink, PublicDriveClient, sceneHint, type DriveFile } from '../apps/api/src/drive-import.helpers';

afterEach(() => vi.unstubAllGlobals());

describe('public Drive asset import', () => {
  it('accepts only Google Drive folder links and preserves resource keys', () => {
    expect(parseDriveFolderLink('https://drive.google.com/drive/folders/abcdefghijk123?resourcekey=0-test')).toEqual({ id: 'abcdefghijk123', resourceKey: '0-test' });
    expect(() => parseDriveFolderLink('http://drive.google.com/drive/folders/abcdefghijk123')).toThrow();
    expect(() => parseDriveFolderLink('https://evil.test/drive/folders/abcdefghijk123')).toThrow();
    expect(() => parseDriveFolderLink('https://drive.google.com/file/d/abcdefghijk123/view')).toThrow();
  });
  it('groups Vietnamese and English folders and reads episode/scene hints', () => {
    expect(driveCategory('Nhân vật')).toBe('CHARACTER');
    expect(driveCategory('Thư mục nhân vật')).toBe('CHARACTER');
    expect(driveCategory('Bối cảnh')).toBe('LOCATION');
    expect(driveCategory('BackgroundScene')).toBe('LOCATION');
    expect(driveCategory('Đạo cụ')).toBe('PROP');
    expect(driveCategory('Props')).toBe('PROP');
    expect(driveCategory('Other')).toBeNull();
    expect(episodeHint(['Nhân vật', 'Minh Anh', 'Tập 03', 'Cảnh 4.png'])).toBe(3);
    expect(sceneHint(['Nhân vật', 'Minh Anh', 'EP03', 'Cảnh 4.png'])).toBe('SC04');
    const file = { id: 'file-a', name: 'EP03.png', mimeType: 'image/png', md5Checksum: 'checksum' };
    const first = driveLogicalIds({ file, type: 'CHARACTER', groupId: 'folder-a', groupName: 'Minh Anh', path: [] });
    const again = driveLogicalIds({ file, type: 'CHARACTER', groupId: 'folder-a', groupName: 'Minh Anh', path: [] });
    expect(again).toEqual(first);
    expect(driveLogicalIds({ file: { ...file, md5Checksum: 'new' }, type: 'CHARACTER', groupId: 'folder-a', groupName: 'Minh Anh', path: [] }).itemLogicalId).not.toBe(first.itemLogicalId);
  });
  it('walks three category folders and keeps all scene images in their asset folder', async () => {
    const folder = (id: string, name: string): DriveFile => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
    const tree: Record<string, DriveFile[]> = {
      root: [folder('characters', 'Nhân vật'), folder('props', 'Props'), folder('locations', 'Bối cảnh'), folder('misc', 'Misc')],
      characters: [folder('minh-anh', 'Minh Anh')],
      'minh-anh': [folder('episode-1', 'EP01'), folder('episode-2', 'EP02')],
      'episode-1': [{ id: 'image-1', name: 'SC01.png', mimeType: 'image/png' }, { id: 'doc', name: 'notes.pdf', mimeType: 'application/pdf' }],
      'episode-2': [{ id: 'image-2', name: 'SC03.jpg', mimeType: 'image/jpeg' }],
      props: [folder('lamp', 'Đèn lồng')], lamp: [{ id: 'image-3', name: 'lamp.webp', mimeType: 'image/webp' }],
      locations: [folder('station', 'Sân ga')], station: [{ id: 'image-4', name: 'station.png', mimeType: 'image/png' }],
    };
    const client = { folder: vi.fn(async () => folder('root', 'Film')), children: vi.fn(async (id: string) => tree[id] || []) };
    const images = await collectDriveImages(client, 'root');
    expect(images).toHaveLength(4);
    expect(images.filter(image => image.groupName === 'Minh Anh').map(image => image.file.id)).toEqual(['image-1', 'image-2']);
    expect(images.find(image => image.file.id === 'image-2')?.path).toEqual(['Nhân vật', 'Minh Anh', 'EP02', 'SC03.jpg']);
    expect(new Set(images.map(image => image.type))).toEqual(new Set(['CHARACTER', 'PROP', 'LOCATION']));
  });
  it('imports direct catalog folders with a shortened person name and keeps unmatched variants for review', async () => {
    const folder = (id: string, name: string): DriveFile => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
    const client = { folder: vi.fn(async () => folder('root', 'Film')), children: vi.fn(async (id: string) => id === 'root' ? [folder('person', 'Evelyn Hart')] : [{ id: 'image', name: 'Evelyn Hart__actual.png', mimeType: 'image/png' }]) };
    const images = await collectDriveImages(client, 'root', undefined, [{ code: 'C10', name: 'Evelyn Hart, bà ngoại Martin', kind: 'CHARACTER', scenes: '1-1', body: '', aspectRatio: '2:3' }]);
    expect(images).toMatchObject([{ type: 'CHARACTER', groupName: 'Evelyn Hart', catalogCode: 'C10', variant: 'actual' }]);
  });
  it('keeps unrecognized root folders as unclassified images instead of silently dropping them', async () => {
    const folder = (id: string, name: string): DriveFile => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
    const client = { folder: vi.fn(async () => folder('root', 'Film')), children: vi.fn(async (id: string) => id === 'root' ? [folder('unknown', 'Tên chưa có trong prompt')] : [{ id: 'image', name: 'reference.png', mimeType: 'image/png' }]) };
    const images = await collectDriveImages(client, 'root', undefined, [{ code: 'C10', name: 'Evelyn Hart', kind: 'CHARACTER', scenes: '', body: '', aspectRatio: '2:3' }]);
    expect(images).toMatchObject([{ type: 'IMAGE', groupName: 'Tên chưa có trong prompt', path: ['Tên chưa có trong prompt', 'reference.png'] }]);
  });
  it('paginates public folders and sends the resource key without exposing the API key in headers', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: 'a', name: 'Minh Anh', mimeType: 'application/vnd.google-apps.folder' }], nextPageToken: 'next' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: 'b', name: 'Props', mimeType: 'application/vnd.google-apps.folder' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const children = await new PublicDriveClient('server-key').children('folder-id', 'resource-key');
    expect(children.map(file => file.id)).toEqual(['a', 'b']);
    const firstUrl = new URL(fetchMock.mock.calls[0][0]);
    expect(firstUrl.searchParams.get('q')).toBe("'folder-id' in parents and trashed = false");
    expect(firstUrl.searchParams.get('key')).toBe('server-key');
    expect(fetchMock.mock.calls[0][1].headers['X-Goog-Drive-Resource-Keys']).toBe('folder-id/resource-key');
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('pageToken')).toBe('next');
  });
  it('rejects oversized binary before buffering', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array(12), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(new PublicDriveClient('key').image({ id: 'image-id', name: 'large.png', mimeType: 'image/png', size: '12' }, 10)).rejects.toThrow('vượt quá');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('identifies Drive key errors when Google sends a non-JSON 403', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Forbidden</html>', { status: 403, headers: { 'content-type': 'text/html' } })));
    await expect(new PublicDriveClient('server-key').folder('folder-id')).rejects.toThrow('Google Drive HTTP 403 (files.get): Google không trả lỗi JSON (text/html). Kiểm tra GOOGLE_DRIVE_API_KEY');
  });
  it('stops on the Google automated-queries block', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html><title>Sorry...</title><p>... but your computer or network may be sending automated queries.</p></html>', { status: 403, headers: { 'content-type': 'text/html' } })));
    await expect(new PublicDriveClient('server-key').image({ id: 'image-id', name: 'image.png', mimeType: 'image/png' }, 1024)).rejects.toBeInstanceOf(DriveAccessBlockedError);
  });
});
