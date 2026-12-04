import { describe, expect, it } from 'vitest';
import { base64Url, decryptToken, encryptToken, sha256 } from './crypto';

describe('Google Calendar token protection', () => {
  const key = base64Url(new Uint8Array(32).fill(42));

  it('encrypts tokens with randomized nonces and binds them to the store and user', async () => {
    const first = await encryptToken('refresh-token', key, 'store:user');
    const second = await encryptToken('refresh-token', key, 'store:user');
    expect(first).not.toContain('refresh-token');
    expect(first).not.toBe(second);
    expect(await decryptToken(first, key, 'store:user')).toBe('refresh-token');
    await expect(decryptToken(first, key, 'other:user')).rejects.toThrow();
  });

  it('rejects invalid keys and corrupted ciphertext', async () => {
    await expect(encryptToken('token', 'bad', 'store:user')).rejects.toThrow();
    await expect(decryptToken('v1.bad.invalid', key, 'store:user')).rejects.toThrow();
  });

  it('creates the PKCE challenge expected by RFC 7636', async () => {
    expect(await sha256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
      .toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});
