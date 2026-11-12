import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseByteplusScript } from '../packages/schemas/src/index';
import { parseProductionScript } from '../packages/schemas/src/production-import';
import { parseImagePromptCatalog } from '../packages/schemas/src/image-prompts';
import { mapByteplusReferences, mapProductionReferences } from '../packages/schemas/src/production-map';

const sample = (name: string) => readFileSync(`apps/web/public/templates/${name}`, 'utf8');

describe('downloadable import templates', () => {
  it('accepts the two-file sample as one film and maps its references', () => {
    const script = parseProductionScript(sample('production-script-sample.txt'));
    const rawCatalog = sample('image-prompt-catalog-sample.txt');
    const catalog = parseImagePromptCatalog(rawCatalog);
    expect(rawCatalog).toContain(script.title);
    expect(script.episodes[0]?.scenes).toHaveLength(1);
    expect(mapProductionReferences(script, catalog).map(ref => ref.fileName)).toEqual([
      'Sân ga__night.png', 'Mira Vale__B.png', 'Đèn lồng đồng.png'
    ]);
  });

  it('keeps shot reference filenames compatible with the catalog', () => {
    const plan = parseByteplusScript(sample('byteplus-script-sample.txt'));
    const catalog = parseImagePromptCatalog(sample('image-prompt-catalog-sample.txt'));
    expect(plan.episodes[0]?.scenes[0]?.shots).toHaveLength(2);
    expect(mapByteplusReferences(plan, catalog).map(ref => ref.fileName)).toEqual([
      'Sân ga__night.png', 'Mira Vale__B.png', 'Đèn lồng đồng.png'
    ]);
  });
});
