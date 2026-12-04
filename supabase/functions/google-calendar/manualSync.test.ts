import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { base64Url, encryptToken } from './crypto';
import { syncOneAppointment } from './manualSync';

const key = base64Url(new Uint8Array(32).fill(1));
const old = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30, status: 'confirmed', paymentStatus: 'unpaid',
};
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

async function setup(paymentStatus = 'unpaid', etag = '"1"', status = 'confirmed') {
  const token = await encryptToken('refresh', key, 'store:staff');
  const current = { ...old, time: status === 'cancelled' ? '10:00' : '11:00', paymentStatus, status };
  const database = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.includes('/appointment_staff_links')) return json({ staff_user_id: 'staff', staff_review_reason: null, sync_review_reason: null });
    if (url.includes('/tenant_records')) return json({ value: [current] });
    if (url.includes('/google_calendar_event_links')) return json({
      staff_user_id: 'staff', event_id: 'event', appointment_snapshot: old,
      google_date: old.date, google_time: old.time, google_etag: '"1"',
    });
    if (url.includes('/google_calendar_connections')) return json({ encrypted_refresh_token: token });
    if (url.includes('/rpc/remember_google_calendar_baseline')) return json(true);
    if (url.includes('/rpc/mark_google_calendar_review')) return new Response(null, { status: 204 });
    throw new Error(`Unexpected database request: ${url}`);
  });
  const google = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('oauth2.googleapis.com')) return json({ access_token: 'access' });
    const properties = { private: { kitoTenant: 'store', kitoAppointment: 'a' } };
    if (init?.method === 'GET') return json({
      id: 'event', etag, status: 'confirmed', extendedProperties: properties,
      start: { dateTime: '2026-12-10T10:00:00-03:00' }, end: { dateTime: '2026-12-10T10:30:00-03:00' },
    });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body));
    return json({ ...body, id: 'event', etag: '"2"', status: 'confirmed', extendedProperties: properties });
  });
  const admin = createClient('https://project.supabase.co', 'service-role', { global: { fetch: database } });
  return { admin, database, google };
}

describe('manual event synchronization', () => {
  it('updates a linked event only with the verified previous etag', async () => {
    const { admin, google } = await setup();
    expect(await syncOneAppointment(admin, 'store', 'staff', 'a', {
      clientId: 'client', clientSecret: 'secret', encryptionKey: key,
    }, google)).toEqual({ outcome: 'synchronized' });
    const patch = google.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(new Headers(patch?.[1]?.headers).get('If-Match')).toBe('"1"');
  });

  it.each([
    { payment: 'paid', etag: '"1"', reason: 'paid' },
    { payment: 'unpaid', etag: '"2"', reason: 'changed_in_google' },
  ])('does not overwrite paid or externally modified events', async ({ payment, etag, reason }) => {
    const { admin, google, database } = await setup(payment, etag);
    expect(await syncOneAppointment(admin, 'store', 'staff', 'a', {
      clientId: 'client', clientSecret: 'secret', encryptionKey: key,
    }, google)).toEqual({ outcome: 'review', reason });
    expect(google.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    expect(database.mock.calls.some(([input]) => String(input).includes('mark_google_calendar_review'))).toBe(true);
  });

  it('removes a cancelled unpaid event with its verified etag and records the baseline', async () => {
    const { admin, google, database } = await setup('unpaid', '"1"', 'cancelled');
    expect(await syncOneAppointment(admin, 'store', 'staff', 'a', {
      clientId: 'client', clientSecret: 'secret', encryptionKey: key,
    }, google)).toEqual({ outcome: 'synchronized' });
    const deletion = google.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(new Headers(deletion?.[1]?.headers).get('If-Match')).toBe('"1"');
    const baseline = database.mock.calls.find(([input]) => String(input).includes('remember_google_calendar_baseline'));
    expect(JSON.parse(String(baseline?.[1]?.body)).remote_deleted).toBe(true);
  });

  it('does not remove an event for a paid appointment', async () => {
    const { admin, google } = await setup('paid', '"1"', 'cancelled');
    expect(await syncOneAppointment(admin, 'store', 'staff', 'a', {
      clientId: 'client', clientSecret: 'secret', encryptionKey: key,
    }, google)).toEqual({ outcome: 'review', reason: 'paid' });
    expect(google.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  });
});
