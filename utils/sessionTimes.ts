// Start/end times for the Edit Date sheet. Sessions store ISO timestamps;
// the sheet edits the time of day, and the session's date decides the day.
import { parseISO } from 'date-fns';

// Past sessions added from the calendar get a placeholder start of midnight UTC
export function hasRealTime(iso: string | null | undefined): iso is string {
  return !!iso && !iso.endsWith('T00:00:00.000Z') && !isNaN(new Date(iso).getTime());
}

// `time`'s hours and minutes on the local day `date` (yyyy-MM-dd)
export function atTimeOn(date: string, time: Date): Date {
  const d = parseISO(date);
  d.setHours(time.getHours(), time.getMinutes(), 0, 0);
  return d;
}

// Times to show in the sheet: the saved ones, else the first/last climb, else noon
export function sheetTimes(
  date: string,
  startedAt: string | undefined,
  endedAt: string | undefined,
  climbDates: (string | null | undefined)[],
): { start: Date; end: Date } {
  const real = climbDates.filter(hasRealTime).sort();
  const noon = atTimeOn(date, new Date(2000, 0, 1, 12, 0));
  const start = hasRealTime(startedAt) ? new Date(startedAt) : real.length ? new Date(real[0]) : noon;
  const end = hasRealTime(endedAt) ? new Date(endedAt) : real.length ? new Date(real[real.length - 1]) : start;
  return { start, end: end < start ? start : end };
}

// Timestamps to save. An end earlier in the day than the start means the
// session ran past midnight, so it lands on the next day.
export function timesToSave(date: string, start: Date, end?: Date): { startedAt: string; endedAt?: string } {
  const s = atTimeOn(date, start);
  if (!end) return { startedAt: s.toISOString() };
  const e = atTimeOn(date, end);
  if (e < s) e.setDate(e.getDate() + 1);
  return { startedAt: s.toISOString(), endedAt: e.toISOString() };
}

// Whether the end time (as picked) falls on the day after the start
export function endsNextDay(start: Date, end: Date): boolean {
  return end.getHours() * 60 + end.getMinutes() < start.getHours() * 60 + start.getMinutes();
}

// Keep a real timestamp's time of day while moving it to another date
export function moveToDate(iso: string | undefined, date: string, dayOffset = 0): string | undefined {
  if (!hasRealTime(iso)) return iso;
  const d = atTimeOn(date, new Date(iso));
  d.setDate(d.getDate() + dayOffset);
  return d.toISOString();
}
