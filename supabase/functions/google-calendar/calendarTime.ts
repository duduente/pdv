const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function wallParts(timestamp: number): number[] {
  const parts = formatter.formatToParts(new Date(timestamp));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value);
  return [part('year'), part('month'), part('day'), part('hour'), part('minute'), part('second')];
}

export function calendarEventTimes(date: string, time: string, durationMinutes: number): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const checked = new Date(wall);
  if (checked.getUTCFullYear() !== year || checked.getUTCMonth() !== month - 1 || checked.getUTCDate() !== day) return null;

  const offsets = new Set<number>();
  for (const deltaHours of [-36, -12, 0, 12, 36]) {
    const sample = wall + deltaHours * 3_600_000;
    const [y, m, d, h, min, sec] = wallParts(sample);
    offsets.add(Date.UTC(y, m - 1, d, h, min, sec) - sample);
  }
  const candidates = [...offsets]
    .map((offset) => wall - offset)
    .filter((timestamp) => {
      const parts = wallParts(timestamp);
      return parts[0] === year && parts[1] === month && parts[2] === day && parts[3] === hour && parts[4] === minute && parts[5] === 0;
    });
  if (candidates.length !== 1) return null;
  return {
    start: new Date(candidates[0]).toISOString(),
    end: new Date(candidates[0] + durationMinutes * 60_000).toISOString(),
  };
}
