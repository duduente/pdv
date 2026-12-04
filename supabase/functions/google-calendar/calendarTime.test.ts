import { describe, expect, it } from 'vitest';
import { calendarEventTimes } from './calendarTime';

describe('Google Calendar event times', () => {
  it('converts the store time zone to UTC and carries duration across midnight', () => {
    expect(calendarEventTimes('2026-12-10', '23:45', 30)).toEqual({
      start: '2026-12-11T02:45:00.000Z',
      end: '2026-12-11T03:15:00.000Z',
    });
  });

  it('requires review for invalid dates, unknown durations and DST gaps or ambiguous times', () => {
    expect(calendarEventTimes('2026-02-31', '10:00', 30)).toBeNull();
    expect(calendarEventTimes('2026-12-10', '10:00', 0)).toBeNull();
    expect(calendarEventTimes('2018-11-04', '00:30', 30)).toBeNull();
    expect(calendarEventTimes('2018-02-17', '23:30', 30)).toBeNull();
  });
});
