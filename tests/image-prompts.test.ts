import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { collectDriveImages, type DriveFile } from '../apps/api/src/drive-import.helpers';
import { composeImagePrompt, parseImagePromptCatalog, parseReferenceFileName, referenceFileName } from '../packages/schemas/src/image-prompts';
const fixture = readFileSync('examples/image-prompt-sample.txt', 'utf8');

describe('image prompt catalog', () => {
  it('parses shared style, item codes, variants and scene references', () => {
    const catalog = parseImagePromptCatalog(fixture);
    expect(catalog.entries.map(entry => entry.code)).toEqual(['C01','P01','B01','F01']);
    expect(catalog.scenes[0]?.references).toEqual(['B01','C01-B','P01']);
    expect(catalog.entries[0]?.aspectRatio).toBe('2:3');
    expect(catalog.entries[2]?.aspectRatio).toBe('9:16');
    expect(catalog.entries[0]?.body).not.toContain('Đạo cụ');
    const asset = composeImagePrompt(catalog, { code: 'C01', variant: 'B__v02' });
    expect(asset.mode).toBe('asset');
    expect(asset.fileName).toBe('Mira Vale__B__v02.png');
    expect(asset.prompt).toContain(catalog.style);
    expect(asset.references).toEqual(['Mira Vale.png']);
    expect(composeImagePrompt(catalog, { code: 'P01' }).references).toEqual(['Mira Vale.png']);
    const scene = composeImagePrompt(catalog, { scene: '1-1' });
    expect(scene.prompt).toContain('REF("Mira Vale__B")');
    expect(scene.references).toEqual(['Sân ga.png','Mira Vale__B.png','Đèn lồng đồng.png']);
  });
  it('uses exact canonical filenames', () => {
    expect(() => referenceFileName('Mira Vale', 'mặc định')).toThrow();
    expect(composeImagePrompt(parseImagePromptCatalog(fixture), { code: 'C01', variant: 'mặc định' }).fileName).toBe('Mira Vale.png');
    expect(parseReferenceFileName('Mira Vale.png', 'Mira Vale')).toEqual({ variant: 'default', versionTag: null });
    expect(parseReferenceFileName('Mira Vale__B__v02.png', 'Mira Vale')).toEqual({ variant: 'B', versionTag: 'v02' });
    expect(parseReferenceFileName('Other.png', 'Mira Vale')).toBeNull();
  });
  it('downloads flat Drive folders before catalog setup, then classifies them by catalog name', async () => {
    const catalog = parseImagePromptCatalog(fixture);
    const folder = (id: string, name: string): DriveFile => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
    const tree: Record<string, DriveFile[]> = { root: [folder('mira','Mira Vale'), folder('prop','Đèn lồng đồng')], mira: [{ id: 'a', name: 'Mira Vale.png', mimeType: 'image/png' }, { id: 'b', name: 'Mira Vale__B__v02.png', mimeType: 'image/png' }], prop: [{ id: 'c', name: 'Đèn lồng đồng.png', mimeType: 'image/png' }] };
    const client = { folder: async () => folder('root','Film'), children: async (id: string) => tree[id] || [] };
    const images = await collectDriveImages(client, 'root', undefined, catalog.entries);
    expect(images.map(image => [image.type, image.catalogCode, image.variant, image.versionTag])).toEqual([['CHARACTER','C01','default',null],['CHARACTER','C01','B','v02'],['PROP','P01','default',null]]);
    const unclassified = await collectDriveImages(client, 'root');
    expect(unclassified.map(image => [image.type, image.groupName, image.catalogCode])).toEqual([['IMAGE','Mira Vale',undefined],['IMAGE','Mira Vale',undefined],['IMAGE','Đèn lồng đồng',undefined]]);
  });
});
