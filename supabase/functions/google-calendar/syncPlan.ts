export interface SyncAppointment {
  id: string;
  clientName: string;
  service: string;
  professional: string;
  date: string;
  time: string;
  durationMinutes?: number;
  status?: string;
  paymentStatus?: string;
}

export interface SyncLink {
  staffUserId: string;
  appointment: SyncAppointment;
  googleDate: string;
  googleTime: string;
  googleEtag: string | null;
}

export interface GoogleEvent {
  etag: string;
  status?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
}

export type SyncPlan =
  | { action: 'create' }
  | { action: 'push'; etag: string }
  | { action: 'delete'; etag: string }
  | { action: 'pull'; date: string; time: string; cancel: false }
  | { action: 'pull'; cancel: true }
  | { action: 'review'; reason: 'paid' | 'staff_changed' | 'changed_in_pdv' | 'changed_in_google' | 'duration_unknown' | 'invalid_google_event' }
  | { action: 'unchanged'; etag?: string };

function validDuration(value: number | undefined): boolean {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 1440;
}

function equalAppointment(a: SyncAppointment, b: SyncAppointment): boolean {
  return a.id === b.id && a.clientName === b.clientName && a.service === b.service
    && a.professional === b.professional && a.date === b.date && a.time === b.time
    && a.durationMinutes === b.durationMinutes && a.status === b.status
    && a.paymentStatus === b.paymentStatus;
}

export function eventDateTime(value: string | undefined, timeZone = 'America/Sao_Paulo'): { date: string; time: string } | null {
  if (!value || !/T\d{2}:\d{2}:00(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(timestamp);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  if (!year || !month || !day || !hour || !minute) return null;
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

export function eventMatchesDuration(event: GoogleEvent, durationMinutes: number | undefined): boolean {
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (durationMinutes === undefined || !validDuration(durationMinutes)
    || !eventDateTime(start) || !eventDateTime(end) || !start || !end) return false;
  return new Date(end).getTime() - new Date(start).getTime() === durationMinutes * 60_000;
}

export function planCalendarSync(
  appointment: SyncAppointment,
  staffUserId: string,
  link: SyncLink | null,
  remote: GoogleEvent | null,
  timeZone = 'America/Sao_Paulo',
): SyncPlan {
  if (!link) {
    if (appointment.status === 'cancelled') return { action: 'unchanged' };
    return validDuration(appointment.durationMinutes)
      ? { action: 'create' }
      : { action: 'review', reason: 'duration_unknown' };
  }
  if (link.staffUserId !== staffUserId) return { action: 'review', reason: 'staff_changed' };

  const changedInPdv = !equalAppointment(appointment, link.appointment);
  // A null remote event must mean a verified 404/410, not a network or API error.
  const deletedInGoogle = remote === null || remote.status === 'cancelled';
  if (deletedInGoogle) {
    if (appointment.status === 'cancelled') return { action: 'unchanged' };
    if (appointment.paymentStatus === 'paid') return { action: 'review', reason: 'paid' };
    if (changedInPdv) return { action: 'review', reason: 'changed_in_pdv' };
    return { action: 'pull', cancel: true };
  }

  if (!remote.etag) return { action: 'review', reason: 'invalid_google_event' };
  const start = eventDateTime(remote.start?.dateTime, timeZone);
  if (!start || !eventMatchesDuration(remote, link.appointment.durationMinutes)) {
    return { action: 'review', reason: 'invalid_google_event' };
  }
  const changedInGoogle = start.date !== link.googleDate || start.time !== link.googleTime;
  if (changedInGoogle) {
    if (appointment.paymentStatus === 'paid') return { action: 'review', reason: 'paid' };
    if (changedInPdv) return { action: 'review', reason: 'changed_in_pdv' };
    return { action: 'pull', ...start, cancel: false };
  }
  if (appointment.status === 'cancelled') {
    if (appointment.paymentStatus === 'paid') return { action: 'review', reason: 'paid' };
    if (link.googleEtag !== remote.etag) return { action: 'review', reason: 'changed_in_google' };
    return { action: 'delete', etag: remote.etag };
  }
  if (changedInPdv) {
    if (link.googleEtag !== remote.etag) return { action: 'review', reason: 'changed_in_google' };
    return validDuration(appointment.durationMinutes)
      ? { action: 'push', etag: remote.etag }
      : { action: 'review', reason: 'duration_unknown' };
  }
  return { action: 'unchanged', etag: remote.etag };
}
