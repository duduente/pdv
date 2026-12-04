import { FunctionsHttpError } from '@supabase/supabase-js';
import type { Appointment } from '@/types';
import { syncPersistentState } from '@/hooks/usePersistentState';
import { commitEmployeeRecords } from '@/lib/atomicEmployeeRecords';
import { supabase } from '@/lib/supabase';

async function calendarFunctionError(error: Error, fallback: string): Promise<Error> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body: unknown = await error.context.clone().json();
      if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
        return new Error(body.error);
      }
    } catch {
      return new Error(fallback);
    }
  }
  return new Error(fallback);
}

export async function startGoogleCalendarConnection(tenantId: string): Promise<string> {
  if (!supabase) throw new Error('O banco de dados não está configurado.');
  const { data, error } = await supabase.functions.invoke('google-calendar', {
    body: { action: 'start', tenantId },
  });
  if (error) throw await calendarFunctionError(error, 'Não foi possível iniciar a conexão com o Google Agenda. Tente novamente.');
  if (typeof data?.url !== 'string') throw new Error('Resposta inválida da autorização Google.');
  let url: URL;
  try {
    url = new URL(data.url);
  } catch {
    throw new Error('Endereço de autorização Google inválido.');
  }
  if (url.protocol !== 'https:' || url.host !== 'accounts.google.com'
    || url.pathname !== '/o/oauth2/v2/auth' || url.username || url.password) {
    throw new Error('Endereço de autorização Google inválido.');
  }
  return url.href;
}

export function queueCalendarSync(appointment: Appointment): Appointment {
  return { ...appointment, googleCalendarPendingRevision: crypto.randomUUID() };
}

function sameCalendarAppointment(a: Appointment, b: Appointment): boolean {
  return a.id === b.id && a.googleCalendarPendingRevision === b.googleCalendarPendingRevision
    && a.clientName === b.clientName && a.service === b.service && a.professional === b.professional
    && a.date === b.date && a.time === b.time && a.durationMinutes === b.durationMinutes
    && a.status === b.status && a.paymentStatus === b.paymentStatus;
}

export async function syncCalendarAppointment(tenantId: string, appointment: Appointment) {
  if (!supabase || !appointment.googleCalendarPendingRevision) {
    throw new Error('A sincronização não está disponível para este agendamento.');
  }
  const { data, error } = await supabase.functions.invoke('google-calendar', {
    body: { action: 'sync_one', tenantId, appointmentId: appointment.id },
  });
  if (error) throw await calendarFunctionError(error, 'Não foi possível acessar o Google Agenda. Tente sincronizar novamente.');
  if (data?.outcome === 'review' && typeof data.reason === 'string') {
    return { outcome: 'review' as const, reason: data.reason };
  }
  if (data?.outcome !== 'synchronized') throw new Error('Resposta inválida da sincronização com o Google Agenda.');

  const key = `appointments:${tenantId}`;
  const { data: row, error: readError } = await supabase.from('tenant_records')
    .select('value').eq('tenant_id', tenantId).eq('storage_key', key).maybeSingle();
  if (readError || !row || !Array.isArray(row.value)) {
    throw new Error('Sincronização concluída, mas não foi possível confirmar a pendência no PDV.');
  }
  const appointments: Appointment[] = row.value;
  const matches = appointments.filter((item) => item?.id === appointment.id);
  if (matches.length !== 1 || !sameCalendarAppointment(matches[0], appointment)) {
    return { outcome: 'changed' as const };
  }
  const updated = appointments.map((item) => {
    if (item.id !== appointment.id) return item;
    const synced = { ...item };
    delete synced.googleCalendarPendingRevision;
    return synced;
  });
  await commitEmployeeRecords(tenantId, [{
    snapshot: { key, value: appointments, exists: true }, value: updated, write: true,
  }]);
  syncPersistentState(key, updated);
  return { outcome: 'synchronized' as const };
}
