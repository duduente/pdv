import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { refreshGoogleAccessToken } from './accessToken.ts';
import { calendarEventId, GoogleCalendarApi } from './googleApi.ts';
import { eventDateTime, eventMatchesDuration, planCalendarSync, type SyncAppointment, type SyncLink } from './syncPlan.ts';
import { SupabaseCalendarGateway } from './supabaseGateway.ts';

export class CalendarRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function isAppointment(value: unknown): value is SyncAppointment {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return ['id', 'clientName', 'service', 'professional', 'date', 'time'].every((key) => typeof item[key] === 'string')
    && (item.durationMinutes === undefined || typeof item.durationMinutes === 'number')
    && (item.status === undefined || ['pending', 'confirmed', 'completed', 'cancelled'].includes(String(item.status)))
    && (item.paymentStatus === undefined || item.paymentStatus === 'paid' || item.paymentStatus === 'unpaid');
}

export async function syncOneAppointment(
  admin: SupabaseClient,
  tenant: string,
  userId: string,
  appointmentId: string,
  credentials: { clientId: string; clientSecret: string; encryptionKey: string },
  request: typeof fetch = fetch,
): Promise<{ outcome: 'synchronized' | 'review'; reason?: string }> {
  const { data: staffLink, error: staffError } = await admin.from('appointment_staff_links')
    .select('staff_user_id, staff_review_reason, sync_review_reason')
    .eq('tenant_id', tenant).eq('appointment_id', appointmentId).maybeSingle();
  if (staffError) throw new Error('Appointment staff lookup failed');
  if (!staffLink || staffLink.staff_user_id !== userId || staffLink.staff_review_reason) {
    throw new CalendarRequestError('O agendamento não está vinculado ao seu funcionário ativo.', 403);
  }
  if (staffLink.sync_review_reason) return { outcome: 'review', reason: staffLink.sync_review_reason };

  const { data: row, error: rowError } = await admin.from('tenant_records')
    .select('value').eq('tenant_id', tenant).eq('storage_key', `appointments:${tenant}`).maybeSingle();
  if (rowError || !row || !Array.isArray(row.value)) throw new Error('Appointment list unavailable');
  const matches: unknown[] = row.value.filter((item: unknown) =>
    typeof item === 'object' && item !== null && 'id' in item && item.id === appointmentId);
  if (matches.length !== 1 || !isAppointment(matches[0])) throw new Error('Appointment record is invalid');
  const appointment = matches[0];
  const { data: saved, error: savedError } = await admin.from('google_calendar_event_links')
    .select('staff_user_id, event_id, appointment_snapshot, google_date, google_time, google_etag')
    .eq('tenant_id', tenant).eq('appointment_id', appointmentId).maybeSingle();
  if (savedError) throw new Error('Calendar event lookup failed');
  if (saved && (!isAppointment(saved.appointment_snapshot)
    || typeof saved.event_id !== 'string' || typeof saved.staff_user_id !== 'string'
    || typeof saved.google_date !== 'string' || typeof saved.google_time !== 'string'
    || (saved.google_etag !== null && typeof saved.google_etag !== 'string'))) {
    throw new Error('Calendar event link is invalid');
  }
  if (saved && saved.staff_user_id !== userId) {
    const { error } = await admin.rpc('mark_google_calendar_review', {
      target_tenant: tenant, target_appointment: appointmentId, review_reason: 'staff_changed',
    });
    if (error) throw new Error('Failed to record Google Calendar review');
    return { outcome: 'review', reason: 'staff_changed' };
  }
  const { data: connection, error: connectionError } = await admin.from('google_calendar_connections')
    .select('encrypted_refresh_token').eq('tenant_id', tenant).eq('staff_user_id', userId).maybeSingle();
  if (connectionError) throw new Error('Calendar connection lookup failed');
  if (!connection) throw new CalendarRequestError('Conecte sua conta do Google Agenda antes de sincronizar.', 409);
  const accessToken = await refreshGoogleAccessToken(connection.encrypted_refresh_token, credentials.encryptionKey,
    tenant, userId, credentials.clientId, credentials.clientSecret, request);
  const eventId = saved?.event_id ?? await calendarEventId(tenant, appointmentId);
  const google = new GoogleCalendarApi(accessToken, tenant, appointmentId, eventId, request, Boolean(saved));
  const gateway = new SupabaseCalendarGateway(admin, google, tenant, userId, appointmentId, eventId);
  const link: SyncLink | null = saved ? {
    staffUserId: saved.staff_user_id, appointment: saved.appointment_snapshot,
    googleDate: saved.google_date, googleTime: saved.google_time, googleEtag: saved.google_etag,
  } : null;
  const lookup = link ? await gateway.getEvent() : null;
  const remote = lookup?.kind === 'found' ? lookup.event : null;
  const plan = planCalendarSync(appointment, userId, link, remote);
  const review = async (reason: string) => {
    await gateway.recordReview(reason);
    return { outcome: 'review' as const, reason };
  };
  if (plan.action === 'review') return review(plan.reason);
  if (plan.action === 'unchanged') return { outcome: 'synchronized' };
  if (plan.action === 'pull') return review('changed_in_google');
  if (plan.action === 'delete') {
    const result = await gateway.deleteEvent(plan.etag);
    if (result.kind === 'conflict') return review('changed_in_google');
    return await gateway.rememberBaseline(appointment, null)
      ? { outcome: 'synchronized' }
      : review('changed_in_pdv');
  }
  if (plan.action === 'push' && appointment.paymentStatus === 'paid') return review('paid');
  const result = plan.action === 'create'
    ? await gateway.createEvent(appointment)
    : await gateway.updateEvent(appointment, plan.etag);
  if (result.kind === 'conflict') return review('changed_in_google');
  if (result.kind === 'review') return review(result.reason);
  const start = eventDateTime(result.event.start?.dateTime);
  if (!start || start.date !== appointment.date || start.time !== appointment.time
    || !eventMatchesDuration(result.event, appointment.durationMinutes)) return review('changed_in_google');
  if (!await gateway.rememberBaseline(appointment, result.event)) return review('changed_in_pdv');
  return { outcome: 'synchronized' };
}
