import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionsHttpError } from '@supabase/supabase-js';
import type { Appointment } from '@/types';
import { queueCalendarSync, startGoogleCalendarConnection, syncCalendarAppointment } from './googleCalendar';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), maybeSingle: vi.fn(), commit: vi.fn(), sync: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: { invoke: mocks.invoke },
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }) }) }),
  },
}));
vi.mock('@/lib/atomicEmployeeRecords', () => ({ commitEmployeeRecords: mocks.commit }));
vi.mock('@/hooks/usePersistentState', () => ({ syncPersistentState: mocks.sync }));

const appointment: Appointment = {
  id: 'a', clientName: 'Cliente', service: 'Corte', professional: 'Ana',
  date: '2026-12-10', time: '10:00', durationMinutes: 30, whatsapp: '', status: 'confirmed',
  googleCalendarPendingRevision: 'revision',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.invoke.mockResolvedValue({ data: { outcome: 'synchronized' }, error: null });
  mocks.maybeSingle.mockResolvedValue({ data: { value: [appointment] }, error: null });
  mocks.commit.mockResolvedValue(undefined);
});

describe('Google Calendar pending state', () => {
  it('creates a new pending revision for each local change', () => {
    expect(queueCalendarSync(appointment).googleCalendarPendingRevision).not.toBe(appointment.googleCalendarPendingRevision);
  });

  describe('Google Calendar OAuth start', () => {
    it('starts authorization for the selected store and accepts the Google authorization URL', async () => {
      const url = 'https://accounts.google.com/o/oauth2/v2/auth?state=example';
      mocks.invoke.mockResolvedValue({ data: { url }, error: null });
      await expect(startGoogleCalendarConnection('store')).resolves.toBe(url);
      expect(mocks.invoke).toHaveBeenCalledWith('google-calendar', {
        body: { action: 'start', tenantId: 'store' },
      });
    });

    it.each(['https://accounts.google.com.evil.example/o/oauth2/v2/auth', 'http://accounts.google.com/o/oauth2/v2/auth', 'https://accounts.google.com/other', 'javascript:alert(1)'])(
      'rejects untrusted authorization URL %s', async (url) => {
        mocks.invoke.mockResolvedValue({ data: { url }, error: null });
        await expect(startGoogleCalendarConnection('store')).rejects.toThrow('Endereço de autorização Google inválido');
      },
    );

    it('reports the staff authorization error returned by the function', async () => {
      const response = new Response(JSON.stringify({ error: 'É necessário ser funcionário ativo.' }), { status: 403 });
      mocks.invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(response) });
      await expect(startGoogleCalendarConnection('store')).rejects.toThrow('É necessário ser funcionário ativo.');
    });
  });

  it('clears the pending revision only after successful synchronization and an optimistic database write', async () => {
    expect(await syncCalendarAppointment('store', appointment)).toEqual({ outcome: 'synchronized' });
    expect(mocks.commit).toHaveBeenCalledWith('store', [{
      snapshot: { key: 'appointments:store', value: [appointment], exists: true },
      value: [expect.not.objectContaining({ googleCalendarPendingRevision: expect.anything() })], write: true,
    }]);
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it('keeps the pending state on network failure or a review response', async () => {
    mocks.invoke.mockResolvedValueOnce({ data: null, error: new Error('network') })
      .mockResolvedValueOnce({ data: { outcome: 'review', reason: 'paid' }, error: null });
    await expect(syncCalendarAppointment('store', appointment)).rejects.toThrow('Tente sincronizar novamente');
    await expect(syncCalendarAppointment('store', appointment)).resolves.toEqual({ outcome: 'review', reason: 'paid' });
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('reports the reason returned by the function without clearing the pending state', async () => {
    const response = new Response(JSON.stringify({ error: 'Conecte a conta Google do profissional.' }), { status: 409 });
    mocks.invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(response) });
    await expect(syncCalendarAppointment('store', appointment)).rejects.toThrow('Conecte a conta Google');
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it('does not clear a pending revision after a concurrent appointment change', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { value: [{ ...appointment, paymentStatus: 'paid' }] }, error: null });
    expect(await syncCalendarAppointment('store', appointment)).toEqual({ outcome: 'changed' });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it('keeps pending state if acknowledging success fails', async () => {
    mocks.commit.mockRejectedValue(new Error('concurrent write'));
    await expect(syncCalendarAppointment('store', appointment)).rejects.toThrow('concurrent write');
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
