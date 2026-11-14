import { describe, expect, it } from 'vitest';
import { wrapSubtitle } from '../apps/render-worker/src/subtitles';

describe('subtitle wrapping for rendered video', () => {
  it('keeps Vietnamese text and wraps it without dropping words', () => {
    const text = 'Cô ấy bước vào căn phòng rất dài và thấy ánh sáng lấp lánh.';
    const wrapped = wrapSubtitle(text, 24);
    expect(wrapped.split('\n').every(line => Array.from(line).length <= 24)).toBe(true);
    expect(wrapped.replace(/\s+/g, ' ')).toBe(text);
  });
  it('breaks long tokens that would overflow a portrait subtitle', () => {
    const wrapped = wrapSubtitle('A'.repeat(55), 24);
    expect(wrapped.split('\n').map(line => line.length)).toEqual([24, 24, 7]);
  });
  it('keeps intentional two-line subtitle breaks in the rendered SRT', () => {
    expect(wrapSubtitle('Một hai ba bốn năm\nSáu bảy tám chín mười', 40)).toBe('Một hai ba bốn năm\nSáu bảy tám chín mười');
  });
});
