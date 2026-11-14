import { describe, expect, it } from 'vitest';
import { safeJobErrorMessage } from '../packages/job-telemetry/src/index';

describe('job error messages', () => {
  it('keeps the provider reason while removing URLs and credentials from temporary logs', () => {
    const text = safeJobErrorMessage(new Error('Provider HTTP 400: prompt too long. token=secret123 https://example.test/image?key=secret456'));
    expect(text).toContain('Provider HTTP 400: prompt too long');
    expect(text).not.toContain('secret123');
    expect(text).not.toContain('secret456');
    expect(text).toContain('[URL]');
  });
});
