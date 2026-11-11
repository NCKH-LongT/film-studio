import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { samplePng } from './sample-art.mjs';

const root = resolve(process.argv[2] || '/tmp/film-studio-sample');
mkdirSync(join(root, 'manifests'), { recursive: true });
mkdirSync(join(root, 'assets'), { recursive: true });
const logicalId = 'CHAR_DEMO_001';
writeFileSync(join(root, 'assets', 'character.md'), `---\nschema_version: "1.0"\nid: ${logicalId}\ntype: character\nname: Lantern Keeper\n---\n# Lantern Keeper\n\nA fictional character for local testing.\n`);
writeFileSync(join(root, 'assets', 'master.png'), samplePng());
writeFileSync(join(root, 'manifests', 'export-manifest.json'), JSON.stringify({
  schemaVersion: '1.0', projectKey: 'sample', exportId: `sample-${Date.now()}`, source: 'example',
  items: [
    { logicalId, type: 'character_image', path: 'assets/character.md' },
    { logicalId, type: 'character_image', path: 'assets/master.png' }
  ]
}, null, 2));
console.log(root);
