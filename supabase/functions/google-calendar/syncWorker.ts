import { eventDateTime, eventMatchesDuration, planCalendarSync, type GoogleEvent, type SyncAppointment, type SyncLink } from './syncPlan.ts';

type Lookup = { kind: 'found'; event: GoogleEvent } | { kind: 'missing' };
type Write = { kind: 'written'; event: GoogleEvent } | { kind: 'conflict' } | { kind: 'review'; reason: string };
type Removal = { kind: 'removed' } | { kind: 'conflict' };
type Pull = { cancel: true } | { cancel: false; date: string; time: string };

export interface SyncGateway<T extends SyncAppointment> {
  getEvent(): Promise<Lookup>;
  createEvent(appointment: T): Promise<Write>;
  updateEvent(appointment: T, etag: string): Promise<Write>;
  deleteEvent(etag: string): Promise<Removal>;
  applyGoogleChange(expected: T, change: Pull): Promise<string>;
  rememberBaseline(expected: T, event: GoogleEvent | null): Promise<boolean>;
  recordReview(reason: string): Promise<void>;
}

export type SyncOutcome = 'synchronized' | 'review';

export async function syncAppointment<T extends SyncAppointment>(
  gateway: SyncGateway<T>,
  appointment: T,
  staffUserId: string,
  link: SyncLink | null,
): Promise<SyncOutcome> {
  const lookup = link ? await gateway.getEvent() : null;
  const remote = lookup?.kind === 'found' ? lookup.event : null;
  const plan = planCalendarSync(appointment, staffUserId, link, remote);

  const review = async (reason: string): Promise<SyncOutcome> => {
    await gateway.recordReview(reason);
    return 'review';
  };
  const remember = async (expected: T, event: GoogleEvent | null): Promise<SyncOutcome> => {
    if (event && expected.status !== 'cancelled') {
      const start = eventDateTime(event.start?.dateTime);
      if (!start || start.date !== expected.date || start.time !== expected.time
        || !eventMatchesDuration(event, expected.durationMinutes)) return review('changed_in_google');
    }
    return await gateway.rememberBaseline(expected, event) ? 'synchronized' : review('changed_in_pdv');
  };

  switch (plan.action) {
    case 'review':
      return review(plan.reason);
    case 'unchanged':
      return 'synchronized';
    case 'create': {
      const result = await gateway.createEvent(appointment);
      if (result.kind === 'conflict') return review('changed_in_google');
      return result.kind === 'review' ? review(result.reason) : remember(appointment, result.event);
    }
    case 'push': {
      const result = await gateway.updateEvent(appointment, plan.etag);
      if (result.kind === 'conflict') return review('changed_in_google');
      return result.kind === 'review' ? review(result.reason) : remember(appointment, result.event);
    }
    case 'delete': {
      const result = await gateway.deleteEvent(plan.etag);
      return result.kind === 'conflict' ? review('changed_in_google') : remember(appointment, null);
    }
    case 'pull': {
      const change: Pull = plan.cancel ? { cancel: true } : {
        cancel: false, date: plan.date, time: plan.time,
      };
      const result = await gateway.applyGoogleChange(appointment, change);
      if (result !== 'applied') return review(result);
      const expected = plan.cancel
        ? { ...appointment, status: 'cancelled' }
        : { ...appointment, date: plan.date, time: plan.time };
      return remember(expected, remote);
    }
  }
}
