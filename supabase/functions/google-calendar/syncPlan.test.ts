import { describe, expect, it } from 'vitest';
import { planCalendarSync, type GoogleEvent, type SyncAppointment, type SyncLink } from './syncPlan';

const appointment: SyncAppointment = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30, status: 'confirmed', paymentStatus: 'unpaid',
};
const link: SyncLink = {
  staffUserId: 'ana', appointment, googleDate: '2026-12-10', googleTime: '10:00', googleEtag: '"1"',
};
const remote: GoogleEvent = {
  etag: '"1"', start: { dateTime: '2026-12-10T10:00:00-03:00' },
  end: { dateTime: '2026-12-10T10:30:00-03:00' },
};

describe('Google Calendar synchronization decisions', () => {
  it('creates only bookings with known duration and ignores cancelled new bookings', () => {
    expect(planCalendarSync(appointment, 'ana', null, null)).toEqual({ action: 'create' });
    expect(planCalendarSync({ ...appointment, durationMinutes: undefined }, 'ana', null, null))
      .toEqual({ action: 'review', reason: 'duration_unknown' });
    expect(planCalendarSync({ ...appointment, status: 'cancelled' }, 'ana', null, null))
      .toEqual({ action: 'unchanged' });
  });

  it('never applies a Google move or deletion to a paid appointment', () => {
    const paid = { ...appointment, paymentStatus: 'paid' };
    const paidLink = { ...link, appointment: paid };
    expect(planCalendarSync(paid, 'ana', paidLink, null)).toEqual({ action: 'review', reason: 'paid' });
    expect(planCalendarSync(paid, 'ana', paidLink, { ...remote, start: { dateTime: '2026-12-10T14:00:00Z' }, end: { dateTime: '2026-12-10T14:30:00Z' } }))
      .toEqual({ action: 'review', reason: 'paid' });
  });

  it('requires review for simultaneous edits or a different employee', () => {
    const moved = { ...remote, start: { dateTime: '2026-12-10T11:00:00-03:00' }, end: { dateTime: '2026-12-10T11:30:00-03:00' } };
    expect(planCalendarSync({ ...appointment, time: '12:00' }, 'ana', link, moved))
      .toEqual({ action: 'review', reason: 'changed_in_pdv' });
    expect(planCalendarSync(appointment, 'other', link, remote)).toEqual({ action: 'review', reason: 'staff_changed' });
  });

  it('converts a Google time to the store time zone and checks unsupported events', () => {
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, start: { dateTime: '2026-12-10T14:00:00Z' }, end: { dateTime: '2026-12-10T14:30:00Z' } }))
      .toEqual({ action: 'pull', date: '2026-12-10', time: '11:00', cancel: false });
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, start: {} }))
      .toEqual({ action: 'review', reason: 'invalid_google_event' });
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, start: { dateTime: '2026-12-10T11:00:00' } }))
      .toEqual({ action: 'review', reason: 'invalid_google_event' });
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, start: { dateTime: '2026-12-10T11:00:15-03:00' } }))
      .toEqual({ action: 'review', reason: 'invalid_google_event' });
  });

  it('requires review when Google changes or removes the event duration', () => {
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, end: { dateTime: '2026-12-10T11:00:00-03:00' } }))
      .toEqual({ action: 'review', reason: 'invalid_google_event' });
    expect(planCalendarSync(appointment, 'ana', link, { ...remote, end: undefined }))
      .toEqual({ action: 'review', reason: 'invalid_google_event' });
  });

  it('uses the Google etag for outbound changes and propagates an unpaid deletion', () => {
    expect(planCalendarSync({ ...appointment, time: '11:00' }, 'ana', link, remote))
      .toEqual({ action: 'push', etag: '"1"' });
    expect(planCalendarSync({ ...appointment, status: 'cancelled' }, 'ana', link, remote))
      .toEqual({ action: 'delete', etag: '"1"' });
    expect(planCalendarSync(appointment, 'ana', link, null)).toEqual({ action: 'pull', cancel: true });
  });

  it('does not overwrite a Google event whose etag changed since the saved baseline', () => {
    expect(planCalendarSync({ ...appointment, time: '11:00' }, 'ana', link, { ...remote, etag: '"2"' }))
      .toEqual({ action: 'review', reason: 'changed_in_google' });
  });
});
