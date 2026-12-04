import { describe, expect, it } from 'vitest';
import { getCorsHeaders } from '../../supabase/functions/admin-manage-users/cors';

describe('admin user function CORS', () => {
  it.each(['https://app.example.com', 'http://localhost:5173'])(
    'returns the matching origin for %s instead of the full configured list',
    (origin) => {
      const headers = getCorsHeaders(origin, 'https://app.example.com, http://localhost:5173');
      expect(headers['Access-Control-Allow-Origin']).toBe(origin);
      expect(headers.Vary).toBe('Origin');
      expect(headers['Access-Control-Allow-Methods']).toContain('POST');
      expect(headers['Access-Control-Allow-Headers']).toContain('authorization');
    },
  );

  it('does not allow unlisted origins or suffix matches', () => {
    for (const origin of ['https://evil.example.com', 'https://app.example.com.evil.example.com', 'null']) {
      expect(getCorsHeaders(origin, 'https://app.example.com,http://localhost:5173')['Access-Control-Allow-Origin']).toBeUndefined();
    }
  });

  it('accepts additional exact origins without replacing the existing list', () => {
    const original = 'https://app.example.com';
    const extra = 'https://dev.example.com';
    expect(getCorsHeaders(original, original, extra)['Access-Control-Allow-Origin']).toBe(original);
    expect(getCorsHeaders(extra, original, extra)['Access-Control-Allow-Origin']).toBe(extra);
    expect(getCorsHeaders('https://dev.example.com.evil.example.com', original, extra)['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('preserves the local default and does not allow browser origins for an empty list', () => {
    expect(getCorsHeaders('http://localhost:8080', undefined)['Access-Control-Allow-Origin']).toBe('http://localhost:8080');
    expect(getCorsHeaders('http://localhost:8080', '')['Access-Control-Allow-Origin']).toBeUndefined();
    expect(getCorsHeaders(null, 'https://app.example.com')['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
