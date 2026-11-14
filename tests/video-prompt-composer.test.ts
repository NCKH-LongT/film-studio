import { describe, expect, it } from 'vitest';
import { composeShotVideoPrompt } from '../apps/api/src/video-prompt-composer';
import { videoPromptCharacterLimit } from '../packages/schemas/src/video-options';

const base = {
  stableId: 'EP01-SC02-SH01', durationSec: 9, aspectRatio: '9:16',
  projectName: 'Martine và Sáu Di Vật', visualStyle: 'Texas Western Gothic',
  sceneTitle: 'Whitaker Antiques', sceneContent: { heading: 'Day INT. Whitaker Antiques' },
  hasFirstFrame: false, supportsAudio: true,
};

describe('shot video prompt', () => {
  it('keeps the complete action and hands off moving action to the next shot', () => {
    const lead = 'Afternoon window light crosses the counter. '.repeat(15);
    const action = `${lead}Ada places the closed Zippo on the counter. Martin asks if it is for sale. His right hand reaches toward the lighter and ends mid-reach.`;
    const prompt = composeShotVideoPrompt({
      ...base, shotContent: { motionPrompt: action, dialogue: 'Martin: Is it for sale? Ada: It has been waiting for someone.' },
      next: { stableId: 'EP01-SC02-SH02', content: { motionPrompt: 'A tabletop close-up shows Martin’s right hand continuing from screen left to grasp the same Zippo.' } },
    });
    expect(action.length).toBeGreaterThan(560);
    expect(prompt).toContain(action.trim());
    expect(prompt).toContain('EP01-SC02-SH02');
    expect(prompt).toContain('Martin’s right hand continuing');
    expect(prompt).not.toContain('hold a stable pose');
    expect(prompt.length).toBeLessThanOrEqual(5000);
  });

  it('does not invent or distribute scene dialogue across multiple shots', () => {
    const prompt = composeShotVideoPrompt({
      ...base, sceneContent: { dialogue: 'Ada: This line belongs to a different shot.' },
      shotContent: { motionPrompt: 'Martin enters the shop.' },
      next: { stableId: 'EP01-SC02-SH02', content: { motionPrompt: 'Ada replies from behind the counter.' } },
    });
    expect(prompt).not.toContain('This line belongs to a different shot');
  });

  it('accepts a 3000-character Film Studio prompt for Seedance without truncation', () => {
    const action = 'Ada moves slowly across the shop. '.repeat(88);
    const prompt = composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: action }, maxLength: videoPromptCharacterLimit('seedance') });
    expect(prompt.length).toBeGreaterThan(2500);
    expect(prompt.length).toBeLessThanOrEqual(5000);
    expect(prompt).toContain(action.trim());
  });

  it('keeps the smaller provider cap and rejects prompts above 5000 without truncation', () => {
    const action = 'Open the drawer. '.repeat(170);
    expect(() => composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: action }, maxLength: videoPromptCharacterLimit('kling') }))
      .toThrow(/vượt giới hạn 2500/);
    expect(() => composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: 'Open the drawer. '.repeat(320) }, maxLength: videoPromptCharacterLimit('seedance') }))
      .toThrow(/vượt giới hạn 5000/);
    expect(videoPromptCharacterLimit('viggle')).toBe(2500);
  });

  it('accepts a Seedance prompt exactly at the 5000-character boundary', () => {
    const fixedLength = composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: 'A' } }).length - 1;
    const action = 'A'.repeat(5000 - fixedLength);
    const prompt = composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: action } });
    expect(prompt).toHaveLength(5000);
    expect(() => composeShotVideoPrompt({ ...base, shotContent: { motionPrompt: `${action}A` } })).toThrow(/vượt giới hạn 5000/);
  });
});
