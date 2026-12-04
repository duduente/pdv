import { describe, expect, it, vi } from 'vitest';
import { base64Url, encryptToken } from './crypto';
import { refreshGoogleAccessToken } from './accessToken';

describe('Google access token refresh', () => {
  it('decrypts only for the associated staff and exchanges the token', async () => {
    const key = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const encrypted = await encryptToken('refresh', key, 'store:staff');
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'access' }), { status: 200 }),
    );
    expect(await refreshGoogleAccessToken(encrypted, key, 'store', 'staff', 'client', 'secret', request)).toBe('access');
    const body = request.mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('refresh');
    await expect(refreshGoogleAccessToken(encrypted, key, 'other', 'staff', 'client', 'secret', request)).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });

  it('surfaces provider and malformed responses without treating them as successful refreshes', async () => {
    const key = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const encrypted = await encryptToken('refresh', key, 'store:staff');
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await expect(refreshGoogleAccessToken(encrypted, key, 'store', 'staff', 'client', 'secret', request)).rejects.toThrow('HTTP 503');
    await expect(refreshGoogleAccessToken(encrypted, key, 'store', 'staff', 'client', 'secret', request)).rejects.toThrow('access token');
  });
});
