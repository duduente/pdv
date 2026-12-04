import { describe, expect, it, vi } from 'vitest';
import { syncAppointment, type SyncGateway } from './syncWorker';
import type { GoogleEvent, SyncAppointment, SyncLink } from './syncPlan';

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

function gateway() {
  return {
    getEvent: vi.fn().mockResolvedValue({ kind: 'found', event: remote }),
    createEvent: vi.fn().mockResolvedValue({ kind: 'written', event: remote }),
    updateEvent: vi.fn().mockResolvedValue({ kind: 'written', event: remote }),
    deleteEvent: vi.fn().mockResolvedValue({ kind: 'removed' }),
    applyGoogleChange: vi.fn().mockResolvedValue('applied'),
    rememberBaseline: vi.fn().mockResolvedValue(true),
    recordReview: vi.fn().mockResolvedValue(undefined),
  } satisfies SyncGateway<SyncAppointment>;
}

describe('synchronization worker orchestration', () => {
  it('uses the Google etag and flags an intervening Google edit', async () => {
    const api = gateway();
    api.updateEvent.mockResolvedValue({ kind: 'conflict' });
    expect(await syncAppointment(api, { ...appointment, time: '12:00' }, 'ana', link)).toBe('review');
    expect(api.updateEvent).toHaveBeenCalledWith(expect.objectContaining({ time: '12:00' }), '"1"');
    expect(api.recordReview).toHaveBeenCalledWith('changed_in_google');
    expect(api.rememberBaseline).not.toHaveBeenCalled();
  });

  it('applies Google changes only through the guarded transaction and records its result', async () => {
    const api = gateway();
    api.getEvent.mockResolvedValue({ kind: 'found', event: { ...remote, start: { dateTime: '2026-12-10T11:00:00-03:00' }, end: { dateTime: '2026-12-10T11:30:00-03:00' } } });
    api.applyGoogleChange.mockResolvedValue('overlap');
    expect(await syncAppointment(api, appointment, 'ana', link)).toBe('review');
    expect(api.applyGoogleChange).toHaveBeenCalledWith(appointment, { cancel: false, date: '2026-12-10', time: '11:00' });
    expect(api.recordReview).toHaveBeenCalledWith('overlap');
    expect(api.rememberBaseline).not.toHaveBeenCalled();
  });

  it('detects an intervening PDV change before remembering a Google edit', async () => {
    const api = gateway();
    api.getEvent.mockResolvedValue({ kind: 'found', event: { ...remote, start: { dateTime: '2026-12-10T11:00:00-03:00' }, end: { dateTime: '2026-12-10T11:30:00-03:00' } } });
    api.rememberBaseline.mockResolvedValue(false);
    expect(await syncAppointment(api, appointment, 'ana', link)).toBe('review');
    expect(api.rememberBaseline).toHaveBeenCalledWith(expect.objectContaining({ time: '11:00' }), expect.anything());
    expect(api.recordReview).toHaveBeenCalledWith('changed_in_pdv');
  });

  it('never treats an API failure as a deleted event', async () => {
    const api = gateway();
    api.getEvent.mockRejectedValue(new Error('Google unavailable'));
    await expect(syncAppointment(api, appointment, 'ana', link)).rejects.toThrow('Google unavailable');
    expect(api.applyGoogleChange).not.toHaveBeenCalled();
  });

  it('does not save a baseline when the Google response contains a different time', async () => {
    const api = gateway();
    api.createEvent.mockResolvedValue({
      kind: 'written',
      event: { ...remote, start: { dateTime: '2026-12-10T11:00:00-03:00' } },
    });
    expect(await syncAppointment(api, appointment, 'ana', null)).toBe('review');
    expect(api.recordReview).toHaveBeenCalledWith('changed_in_google');
    expect(api.rememberBaseline).not.toHaveBeenCalled();
  });
});
