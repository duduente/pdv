import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { GoogleCalendarApi } from './googleApi';
import { SupabaseCalendarGateway } from './supabaseGateway';

const appointment = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30,
};

describe('Supabase Calendar gateway', () => {
  it('passes the complete snapshot to transactional database functions', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('"applied"', { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response('true', { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const admin = createClient('https://example.test', 'service-role', { global: { fetch: request } });
    const gateway = new SupabaseCalendarGateway(admin, new GoogleCalendarApi('access', 'store', 'a', 'event'),
      'store', 'staff', 'a', 'event');

    expect(await gateway.applyGoogleChange(appointment, { cancel: false, date: '2026-12-11', time: '12:00' })).toBe('applied');
    expect(await gateway.rememberBaseline(appointment, { etag: '"1"' })).toBe(true);
    await gateway.recordReview('overlap');
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
      target_staff: 'staff', expected_appointment: appointment, cancel_appointment: false,
      new_date: '2026-12-11', new_time: '12:00',
    });
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({
      target_event: 'event', expected_appointment: appointment, google_etag: '"1"', remote_deleted: false,
    });
    expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({ review_reason: 'overlap' });
  });

  it('surfaces database errors instead of claiming synchronization succeeded', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'unavailable' }), { status: 500, headers: { 'Content-Type': 'application/json' } }),
    );
    const admin = createClient('https://example.test', 'service-role', { global: { fetch: request } });
    const gateway = new SupabaseCalendarGateway(admin, new GoogleCalendarApi('access', 'store', 'a', 'event'),
      'store', 'staff', 'a', 'event');
    await expect(gateway.rememberBaseline(appointment, null)).rejects.toThrow('Failed to store');
    await expect(gateway.recordReview('overlap')).rejects.toThrow('Failed to record');
  });
});
