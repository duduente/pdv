import { describe, expect, it, vi } from 'vitest';
import { calendarEventId, GoogleCalendarApi } from './googleApi';
import type { SyncAppointment } from './syncPlan';

const appointment: SyncAppointment = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30,
};

describe('Google Calendar API adapter', () => {
  it('creates stable, valid event identifiers for each store and appointment', async () => {
    const id = await calendarEventId('store', 'a');
    expect(id).toMatch(/^[a-v0-9]{64}$/);
    expect(await calendarEventId('store', 'a')).toBe(id);
    expect(await calendarEventId('other', 'a')).not.toBe(id);
  });

  it('does not interpret API failures or unrelated events as deleted bookings', async () => {
    const request = vi.fn<typeof fetch>();
    const api = new GoogleCalendarApi('access', 'store', 'a', 'event', request);
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(api.getEvent()).rejects.toThrow('HTTP 503');
    request.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'event', etag: '"1"' }), { status: 200 }));
    await expect(api.getEvent()).rejects.toThrow('identity');
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await api.getEvent()).toEqual({ kind: 'missing' });
  });

  it('sends an etag precondition and signals a concurrent edit', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 412 }));
    const api = new GoogleCalendarApi('access', 'store', 'a', 'event', request);
    expect(await api.updateEvent(appointment, '"old"')).toEqual({ kind: 'conflict' });
    const headers = new Headers(request.mock.calls[0][1]?.headers);
    expect(headers.get('If-Match')).toBe('"old"');
  });

  it('accepts a cancelled tombstone only for a previously verified event ID', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ id: 'event', status: 'cancelled' }), { status: 200 }),
    );
    const linked = new GoogleCalendarApi('access', 'store', 'a', 'event', request, true);
    const unlinked = new GoogleCalendarApi('access', 'store', 'a', 'event', request);
    expect(await linked.getEvent()).toEqual({ kind: 'missing' });
    await expect(unlinked.getEvent()).rejects.toThrow('identity');
    request.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'other', status: 'cancelled' }), { status: 200 }));
    await expect(linked.getEvent()).rejects.toThrow('identity');
  });

  it('does not adopt an event after a create collision or invalid local time', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 409 }));
    const api = new GoogleCalendarApi('access', 'store', 'a', 'event', request);
    expect(await api.createEvent(appointment)).toEqual({ kind: 'conflict' });
    expect(await api.createEvent({ ...appointment, date: '2018-11-04', time: '00:30' }))
      .toEqual({ kind: 'review', reason: 'invalid_local_time' });
    expect(request).toHaveBeenCalledOnce();
  });
});
