import { describe, expect, it } from 'vitest';
import { firebaseImageRecord } from '../apps/api/src/firebase-storage.service';

describe('Firebase project image layout', () => {
  it('keeps image and prompt metadata under the same project root', () => {
    const record = firebaseImageRecord({ projectId: 'project-one', itemId: 'item-one', logicalId: 'C01', type: 'CHARACTER', catalog: 'C01', fileName: 'Martin.png', bytes: Buffer.from('image'), mime: 'image/png', checksum: '1234567890abcdef', prompt: 'character prompt', description: 'Martin in scene 1' });
    expect(record.path).toBe('projects/project-one/Character/C01/1234567890abcdef/Martin.png');
    expect(record.root).toBe('projects/project-one');
    expect(record.info).toMatchObject({ catalogCode: 'C01', firebasePath: record.path, prompt: 'character prompt', description: 'Martin in scene 1' });
  });
  it('separates props and scene backgrounds', () => {
    const base = { projectId: 'p', itemId: 'i', logicalId: 'x', fileName: 'a.png', bytes: Buffer.from('x'), mime: 'image/png', checksum: 'abcdef0123456789' };
    expect(firebaseImageRecord({ ...base, type: 'PROP', catalog: 'P01' }).path).toContain('/Props/');
    expect(firebaseImageRecord({ ...base, type: 'IMAGE', catalog: 'F01' }).path).toContain('/BackgroundScene/');
  });
});
