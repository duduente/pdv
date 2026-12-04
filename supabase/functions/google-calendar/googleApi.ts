import { calendarEventTimes } from './calendarTime.ts';
import type { GoogleEvent, SyncAppointment } from './syncPlan.ts';

type Lookup = { kind: 'found'; event: GoogleEvent } | { kind: 'missing' };
type Write = { kind: 'written'; event: GoogleEvent } | { kind: 'conflict' } | { kind: 'review'; reason: string };
type Removal = { kind: 'removed' } | { kind: 'conflict' };
type Fetch = typeof fetch;

export async function calendarEventId(tenantId: string, appointmentId: string): Promise<string> {
  const value = new TextEncoder().encode(JSON.stringify([tenantId, appointmentId]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', value));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class GoogleCalendarApi {
  private readonly base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  constructor(
    private readonly accessToken: string,
    private readonly tenantId: string,
    private readonly appointmentId: string,
    private readonly eventId: string,
    private readonly request: Fetch = fetch,
    private readonly previouslyVerified = false,
  ) {}

  private async send(url: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.accessToken}`);
    return this.request(url, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  }

  private async parse(response: Response): Promise<GoogleEvent> {
    if (!response.ok) throw new Error(`Google Calendar returned HTTP ${response.status}`);
    const data: unknown = await response.json();
    if (typeof data !== 'object' || data === null || !('id' in data) || data.id !== this.eventId
      || !('etag' in data) || typeof data.etag !== 'string'
      || !('extendedProperties' in data) || typeof data.extendedProperties !== 'object'
      || data.extendedProperties === null || !('private' in data.extendedProperties)
      || typeof data.extendedProperties.private !== 'object' || data.extendedProperties.private === null
      || !('kitoTenant' in data.extendedProperties.private) || data.extendedProperties.private.kitoTenant !== this.tenantId
      || !('kitoAppointment' in data.extendedProperties.private) || data.extendedProperties.private.kitoAppointment !== this.appointmentId) {
      throw new Error('Google Calendar event identity could not be verified');
    }
    let start: GoogleEvent['start'];
    if ('start' in data && typeof data.start === 'object' && data.start !== null
      && 'dateTime' in data.start && typeof data.start.dateTime === 'string') {
      start = { dateTime: data.start.dateTime };
    }
    let end: GoogleEvent['end'];
    if ('end' in data && typeof data.end === 'object' && data.end !== null
      && 'dateTime' in data.end && typeof data.end.dateTime === 'string') {
      end = { dateTime: data.end.dateTime };
    }
    return { etag: data.etag, status: 'status' in data && typeof data.status === 'string' ? data.status : undefined, start, end };
  }

  async getEvent(): Promise<Lookup> {
    const response = await this.send(`${this.base}/${encodeURIComponent(this.eventId)}`, { method: 'GET' });
    if (response.status === 404 || response.status === 410) return { kind: 'missing' };
    if (!response.ok) throw new Error(`Google Calendar returned HTTP ${response.status}`);
    const data: unknown = await response.clone().json();
    // Google may omit extended properties from a cancelled event. Accept its ID
    // only when it was previously verified and persisted for this appointment.
    if (this.previouslyVerified && typeof data === 'object' && data !== null
      && 'id' in data && data.id === this.eventId
      && 'status' in data && data.status === 'cancelled') return { kind: 'missing' };
    return { kind: 'found', event: await this.parse(response) };
  }

  private eventBody(appointment: SyncAppointment) {
    if (appointment.durationMinutes === undefined) return null;
    const times = calendarEventTimes(appointment.date, appointment.time, appointment.durationMinutes);
    if (!times) return null;
    return {
      summary: `${appointment.clientName} · ${appointment.service}`,
      start: { dateTime: times.start, timeZone: 'America/Sao_Paulo' },
      end: { dateTime: times.end, timeZone: 'America/Sao_Paulo' },
    };
  }

  async createEvent(appointment: SyncAppointment): Promise<Write> {
    const body = this.eventBody(appointment);
    if (!body) return { kind: 'review', reason: 'invalid_local_time' };
    const response = await this.send(this.base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...body, id: this.eventId,
        extendedProperties: { private: { kitoTenant: this.tenantId, kitoAppointment: this.appointmentId } },
      }),
    });
    // A previous attempt may have created an event without saving its baseline.
    // Its contents cannot be safely adopted without review.
    if (response.status === 409) return { kind: 'conflict' };
    return { kind: 'written', event: await this.parse(response) };
  }

  async updateEvent(appointment: SyncAppointment, etag: string): Promise<Write> {
    const body = this.eventBody(appointment);
    if (!body) return { kind: 'review', reason: 'invalid_local_time' };
    const response = await this.send(`${this.base}/${encodeURIComponent(this.eventId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'If-Match': etag },
      body: JSON.stringify(body),
    });
    if (response.status === 412 || response.status === 404 || response.status === 410) return { kind: 'conflict' };
    return { kind: 'written', event: await this.parse(response) };
  }

  async deleteEvent(etag: string): Promise<Removal> {
    const response = await this.send(`${this.base}/${encodeURIComponent(this.eventId)}`, {
      method: 'DELETE', headers: { 'If-Match': etag },
    });
    if (response.status === 412) return { kind: 'conflict' };
    if (!response.ok && response.status !== 404 && response.status !== 410) {
      throw new Error(`Google Calendar returned HTTP ${response.status}`);
    }
    return { kind: 'removed' };
  }
}
