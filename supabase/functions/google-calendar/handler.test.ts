import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { base64Url, encryptToken } from './crypto';
import { createCalendarHandler, type CalendarConfig } from './handler';

const key = base64Url(new Uint8Array(32).fill(1));
const config: CalendarConfig = {
  supabaseUrl: 'https://project.supabase.co', clientId: 'client', clientSecret: 'secret',
  encryptionKey: key, frontendOrigin: 'https://app.example.com',
};
const appointment = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30, status: 'confirmed', paymentStatus: 'unpaid',
};
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}
function post(payload: unknown, auth = 'Bearer valid') {
  return new Request('https://project.supabase.co/functions/v1/google-calendar', {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
}

describe('Calendar Edge Function handler', () => {
  it('identifies invalid configuration without exposing secret values', async () => {
    const admin = createClient('https://project.supabase.co', 'service-role');
    const invalidKey = createCalendarHandler({ ...config, encryptionKey: 'invalid' }, admin, async () => null);
    const response = await invalidKey(post({ action: 'start', tenantId: 'store' }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.stringContaining('GOOGLE_CALENDAR_TOKEN_KEY') });
    const invalidOrigin = createCalendarHandler({ ...config, frontendOrigin: 'https://app.example.com/' }, admin, async () => null);
    expect(await (await invalidOrigin(post({ action: 'start', tenantId: 'store' }))).json())
      .toEqual({ error: expect.stringContaining('GOOGLE_CALENDAR_FRONTEND_ORIGIN') });
  });

  it('requires a valid user for every private action and uses PKCE for OAuth', async () => {
    const database = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/establishment_memberships')) return json({ user_id: 'staff', permissions: ['agendamento'] });
      if (url.includes('/tenant_records')) return json({ value: { employees: { employees: [{ userId: 'staff', active: true }] } } });
      if (url.includes('/google_calendar_oauth_states')) return new Response(null, { status: 201 });
      throw new Error(`Unexpected database request: ${url}`);
    });
    const authenticate = vi.fn(async (header: string) => header === 'Bearer valid' ? 'staff' : null);
    const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
    const handler = createCalendarHandler(config, admin, authenticate);
    expect((await handler(post({ action: 'start', tenantId: 'store' }, 'Bearer invalid'))).status).toBe(401);
    expect(database).not.toHaveBeenCalled();
    const response = await handler(post({ action: 'start', tenantId: 'store' }));
    expect(response.status).toBe(200);
    const data = await response.json();
    const url = new URL(data.url);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('openid');
    expect(url.searchParams.get('redirect_uri')).toBe('https://project.supabase.co/functions/v1/google-calendar/callback');
    expect(url.searchParams.get('state')).toHaveLength(43);
  });

  it('rejects invalid OAuth state and refuses to replace a different Google account', async () => {
    const database = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/google_calendar_oauth_states')) return json({ tenant_id: 'store', staff_user_id: 'staff', code_verifier: 'verifier' });
      if (url.includes('/establishment_memberships')) return json({ user_id: 'staff', permissions: ['agendamento'] });
      if (url.includes('/tenant_records')) return json({ value: { employees: { employees: [{ userId: 'staff', active: true }] } } });
      if (url.includes('/rpc/save_google_calendar_connection')) return json(false);
      throw new Error(`Unexpected database request: ${url}`);
    });
    const google = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ refresh_token: 'refresh', access_token: 'access' }))
      .mockResolvedValueOnce(json({ sub: 'other-google-user' }));
    const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
    const handler = createCalendarHandler(config, admin, async () => null, google);
    expect((await handler(new Request('https://project.supabase.co/functions/v1/google-calendar/callback?state=bad'))).status).toBe(400);
    expect(database).not.toHaveBeenCalled();
    const response = await handler(new Request(`https://project.supabase.co/functions/v1/google-calendar/callback?state=${'a'.repeat(43)}&code=code`));
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).not.toContain('refresh');
    const stored = JSON.parse(String(database.mock.calls.at(-1)?.[1]?.body));
    expect(stored.target_subject).toBe('other-google-user');
    expect(stored.encrypted_token).not.toContain('refresh');
  });

  it('allows an authorized manager to synchronize an assigned employee event', async () => {
    const token = await encryptToken('refresh', key, 'store:staff');
    const database = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/profiles')) return json(null);
      if (url.pathname.endsWith('/establishment_memberships')) return json({ user_id: 'staff', permissions: ['agendamento'] });
      if (url.pathname.endsWith('/appointment_staff_links')) return json({ staff_user_id: 'staff', staff_review_reason: null, sync_review_reason: null });
      if (url.pathname.endsWith('/tenant_records')) {
        return url.searchParams.get('storage_key') === 'eq.store-finances:store'
          ? json({ value: { employees: { employees: [{ userId: 'staff', active: true }] } } })
          : json({ value: [appointment] });
      }
      if (url.pathname.endsWith('/google_calendar_event_links')) return json(null);
      if (url.pathname.endsWith('/google_calendar_connections')) return json({ encrypted_refresh_token: token });
      if (url.pathname.endsWith('/rpc/remember_google_calendar_baseline')) return json(true);
      throw new Error(`Unexpected database request: ${url}`);
    });
    const google = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('oauth2.googleapis.com')) return json({ access_token: 'access' });
      const body = JSON.parse(String(init?.body));
      return json({ ...body, etag: '"1"', status: 'confirmed' });
    });
    const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
    const handler = createCalendarHandler(config, admin, async () => 'manager', google);
    const response = await handler(post({ action: 'sync_one', tenantId: 'store', appointmentId: 'a' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'synchronized' });
    const body = JSON.parse(String(google.mock.calls[1][1]?.body));
    expect(body.extendedProperties.private).toEqual({ kitoTenant: 'store', kitoAppointment: 'a' });
    expect(database.mock.calls.some(([input]) => String(input).includes('remember_google_calendar_baseline'))).toBe(true);
  });

  it('does not contact Google for a caller without access to the store', async () => {
    const database = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/profiles')) return json(null);
      if (url.includes('/establishment_memberships')) return json(null);
      throw new Error(`Unexpected database request: ${url}`);
    });

    const google = vi.fn<typeof fetch>();
    const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
    const handler = createCalendarHandler(config, admin, async () => 'staff', google);
    expect((await handler(post({ action: 'sync_one', tenantId: 'store', appointmentId: 'a' }))).status).toBe(403);
    expect(google).not.toHaveBeenCalled();
  });

  it('allows only explicitly configured browser origins', async () => {
    const admin = createClient('https://project.supabase.co', 'service-role');
    const handler = createCalendarHandler({ ...config, extraOrigins: 'https://codespace.example.com' }, admin, async () => null);
    for (const [origin, allowed] of [
      ['https://app.example.com', true], ['https://codespace.example.com', true], ['https://other.example.com', false],
    ] as const) {
      const response = await handler(new Request('https://project.supabase.co/functions/v1/google-calendar', {
        method: 'OPTIONS', headers: { Origin: origin },
      }));
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(allowed ? origin : null);
    }
  });

  it('rejects staff without access to appointments', async () => {
    const database = vi.fn<typeof fetch>(async () => json({ user_id: 'staff', permissions: ['estoque'] }));
    const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
    const handler = createCalendarHandler(config, admin, async () => 'staff');
    expect((await handler(post({ action: 'start', tenantId: 'store' }))).status).toBe(403);
    expect(database).toHaveBeenCalledOnce();
  });
});
