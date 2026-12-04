import { decryptToken } from './crypto.ts';

export async function refreshGoogleAccessToken(
  encryptedRefreshToken: string,
  encryptionKey: string,
  tenantId: string,
  staffUserId: string,
  clientId: string,
  clientSecret: string,
  request: typeof fetch = fetch,
): Promise<string> {
  const refreshToken = await decryptToken(encryptedRefreshToken, encryptionKey, `${tenantId}:${staffUserId}`);
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret,
      refresh_token: refreshToken, grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Google token refresh failed with HTTP ${response.status}`);
  const result: unknown = await response.json();
  if (typeof result !== 'object' || result === null || !('access_token' in result)
    || typeof result.access_token !== 'string' || !result.access_token) {
    throw new Error('Google token response did not contain an access token');
  }
  return result.access_token;
}
