import { describe, expect, it } from 'vitest';
import { redactClientError } from './clientErrorRedaction.js';

describe('client diagnostic redaction', () => {
  it('redacts credentials and personal identifiers in every diagnostic field', () => {
    const message = 'Bearer synthetic-secret password="synthetic-password" auth_token=synthetic-auth ' +
      'https://fixture.invalid/personal/ABCDEFGH12345678?code=synthetic-code user@fixture.invalid 010-1234-5678';
    const redacted = redactClientError(message);
    expect(redacted).not.toMatch(/synthetic-secret|synthetic-password|synthetic-auth|synthetic-code|ABCDEFGH12345678|user@fixture|010-1234/);
    expect(redacted).toContain('[redacted]');
  });
  it('preserves a useful route and error summary', () => {
    expect(redactClientError('upload failed /personal/homework/fixture:23')).toContain('upload failed');
  });
  it('does not leave the remainder of a quoted password or authentication header', () => {
    expect(redactClientError('password="synthetic long password"')).not.toContain('long password');
    expect(redactClientError('Authorization: Basic c3ludGhldGljOnBhc3M=')).not.toContain('c3ludGhldGlj');
    expect(redactClientError('Cookie: first=one; second=two')).not.toMatch(/one|two/);
  });
});
