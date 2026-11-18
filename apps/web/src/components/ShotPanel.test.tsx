import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ShotPanel } from './ShotPanel';

describe('shot references and video prompt', () => {
  it('shows the pinned image and initializes the video prompt from this shot', () => {
    vi.stubGlobal('React', React);
    const html = renderToStaticMarkup(<ShotPanel
      shot={{ id: 'shot-1', stableId: 'shot_01', status: 'DRAFT', content: {
        motionPrompt: 'The samurai advances through the snow.', imagePrompt: 'Snowy valley',
      } }}
      assets={[]}
      pinnedVersions={[]}
      pinnedLinks={[{ id: 'link-1', role: 'character', asset: { name: 'Liêm', logicalId: 'C01' },
        assetVersion: { id: 'version-1', versionNo: 2, metadata: { fileName: 'Liem.png' } } }]}
      canReview={false}
    />);
    expect(html).toContain('/api/studio/assets/versions/version-1/media?size=thumb');
    expect(html).toContain('Prompt video của shot');
    expect(html).toContain('The samurai advances through the snow.');
    expect(html).toContain('aria-label="Video prompt"');
    expect(html).not.toContain('A cinematic shot with consistent character and lighting.');
  });
});
