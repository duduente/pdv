import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { GoogleCalendarApi } from './googleApi.ts';
import type { GoogleEvent, SyncAppointment } from './syncPlan.ts';
import type { SyncGateway } from './syncWorker.ts';

type Pull = { cancel: true } | { cancel: false; date: string; time: string };

export class SupabaseCalendarGateway<T extends SyncAppointment> implements SyncGateway<T> {
  constructor(
    private readonly admin: SupabaseClient,
    private readonly google: GoogleCalendarApi,
    private readonly tenantId: string,
    private readonly staffUserId: string,
    private readonly appointmentId: string,
    private readonly eventId: string,
  ) {}

  getEvent() { return this.google.getEvent(); }
  createEvent(appointment: T) { return this.google.createEvent(appointment); }
  updateEvent(appointment: T, etag: string) { return this.google.updateEvent(appointment, etag); }
  deleteEvent(etag: string) { return this.google.deleteEvent(etag); }

  async applyGoogleChange(expected: T, change: Pull): Promise<string> {
    const { data, error } = await this.admin.rpc('apply_google_calendar_change', {
      target_tenant: this.tenantId, target_appointment: this.appointmentId,
      target_staff: this.staffUserId, expected_appointment: expected,
      new_date: change.cancel ? null : change.date, new_time: change.cancel ? null : change.time,
      cancel_appointment: change.cancel,
    });
    if (error || typeof data !== 'string') throw new Error('Failed to apply Google Calendar change');
    return data;
  }

  async rememberBaseline(expected: T, event: GoogleEvent | null): Promise<boolean> {
    const deleted = event === null || event.status === 'cancelled';
    const { data, error } = await this.admin.rpc('remember_google_calendar_baseline', {
      target_tenant: this.tenantId, target_appointment: this.appointmentId,
      target_staff: this.staffUserId, target_event: this.eventId,
      expected_appointment: expected, google_etag: deleted ? null : event.etag,
      remote_deleted: deleted,
    });
    if (error || typeof data !== 'boolean') throw new Error('Failed to store Google Calendar baseline');
    return data;
  }

  async recordReview(reason: string): Promise<void> {
    const { error } = await this.admin.rpc('mark_google_calendar_review', {
      target_tenant: this.tenantId, target_appointment: this.appointmentId, review_reason: reason,
    });
    if (error) throw new Error('Failed to record Google Calendar review');
  }
}
