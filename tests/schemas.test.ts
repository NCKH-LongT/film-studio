import { describe, expect, it } from 'vitest';
import { exportManifest, parseAssetDocument, parseAssetMarkdown, safeRelativePath, sha256, shotImportDocument } from '../packages/schemas/src';

describe('import contracts', () => {
  it('rejects paths outside the selected root', () => {
    for (const path of ['../secret', '/etc/passwd', 'assets/../secret', 'assets\\secret', '.env']) expect(() => safeRelativePath(path)).toThrow();
    expect(safeRelativePath('assets/characters/lia/master.png')).toBe('assets/characters/lia/master.png');
  });
  it('parses a versioned Markdown asset with stable ID', () => {
    const result = parseAssetMarkdown('---\nschema_version: "1.0"\nid: CHAR_LIA_001\ntype: character\nname: Lia\n---\n# Lia\n');
    expect(result.id).toBe('CHAR_LIA_001'); expect(result.markdown).toBe('# Lia');
  });
  it('parses JSON and YAML asset descriptors', () => {
    const json = parseAssetDocument('assets/lia.json', JSON.stringify({ schema_version: '1.0', id: 'CHAR_LIA_001', type: 'character', name: 'Lia' }));
    const yaml = parseAssetDocument('assets/lia.yaml', 'schema_version: "1.0"\nid: CHAR_LIA_001\ntype: character\nname: Lia\n');
    expect(json.id).toBe(yaml.id); expect(yaml.name).toBe('Lia');
    expect(() => parseAssetDocument('assets/bad.json', '{')).toThrow();
  });
  it('requires the supported manifest version', () => {
    expect(() => exportManifest.parse({ schemaVersion: '2.0', projectKey: 'x', exportId: 'x', source: 'test', items: [] })).toThrow();
  });
  it('computes stable content checksums', () => { expect(sha256('same')).toBe(sha256('same')); expect(sha256('same')).not.toBe(sha256('different')); });
  it('accepts the AI shot import envelope and rejects unexpected fields', () => {
    const document = { schemaVersion: '1.0', sceneStableId: 'EP01-SC01', shots: [{ stableId: 'EP01-SC01-SH01', order: 1, content: { description: 'A door opens', durationSec: 5 } }] };
    expect(shotImportDocument.parse(document).shots).toHaveLength(1);
    expect(shotImportDocument.safeParse({ ...document, projectId: 'other' }).success).toBe(false);
  });
});
