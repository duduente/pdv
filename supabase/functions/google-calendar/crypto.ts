const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoded value');
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export function randomUrlValue(size = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(size)));
}

export async function sha256(value: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

async function tokenKey(value: string): Promise<CryptoKey> {
  const bytes = decodeBase64Url(value);
  if (bytes.length !== 32) throw new Error('Calendar token encryption key must be 32 bytes');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function validateEncryptionKey(value: string): Promise<void> {
  await tokenKey(value);
}

export async function encryptToken(token: string, key: string, binding: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(binding) },
    await tokenKey(key),
    encoder.encode(token),
  );
  return `v1.${base64Url(nonce)}.${base64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptToken(value: string, key: string, binding: string): Promise<string> {
  const [version, nonce, ciphertext, extra] = value.split('.');
  if (version !== 'v1' || !nonce || !ciphertext || extra !== undefined) throw new Error('Invalid encrypted token');
  const iv = decodeBase64Url(nonce);
  if (iv.length !== 12) throw new Error('Invalid encrypted token');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(binding) },
    await tokenKey(key),
    decodeBase64Url(ciphertext),
  );
  return decoder.decode(plaintext);
}
