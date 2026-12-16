import { hasRealTime, sheetTimes, timesToSave, endsNextDay, moveToDate } from '../sessionTimes';

const at = (h: number, m = 0) => new Date(2000, 0, 1, h, m);

describe('sessionTimes', () => {
  it('treats the midnight-UTC placeholder as no time', () => {
    expect(hasRealTime('2026-12-01T00:00:00.000Z')).toBe(false);
    expect(hasRealTime('')).toBe(false);
    expect(hasRealTime(new Date(2026, 11, 1, 18, 5).toISOString())).toBe(true);
  });

  it('saves picked times on the session date', () => {
    const { startedAt, endedAt } = timesToSave('2026-12-10', at(17, 30), at(19, 45));
    const s = new Date(startedAt), e = new Date(endedAt!);
    expect([s.getFullYear(), s.getMonth(), s.getDate(), s.getHours(), s.getMinutes()]).toEqual([2026, 11, 10, 17, 30]);
    expect([e.getDate(), e.getHours(), e.getMinutes()]).toEqual([10, 19, 45]);
  });

  it('rolls an end before the start to the next day', () => {
    const { endedAt } = timesToSave('2026-12-10', at(22), at(1));
    expect(new Date(endedAt!).getDate()).toBe(11);
    expect(endsNextDay(at(22), at(1))).toBe(true);
    expect(endsNextDay(at(18), at(20))).toBe(false);
  });

  it('leaves the end out for a session still going', () => {
    expect(timesToSave('2026-12-10', at(9)).endedAt).toBeUndefined();
  });

  it('falls back to the first and last climb, then noon', () => {
    const c1 = new Date(2026, 11, 10, 18, 0).toISOString();
    const c2 = new Date(2026, 11, 10, 20, 15).toISOString();
    const { start, end } = sheetTimes('2026-12-10', '2026-12-10T00:00:00.000Z', undefined, [c2, c1]);
    expect([start.getHours(), end.getHours(), end.getMinutes()]).toEqual([18, 20, 15]);
    const none = sheetTimes('2026-12-10', '', undefined, []);
    expect([none.start.getHours(), none.end.getHours()]).toEqual([12, 12]);
  });

  it('keeps the time of day when moving a session to another date', () => {
    const moved = new Date(moveToDate(new Date(2026, 11, 10, 18, 30).toISOString(), '2026-12-03')!);
    expect([moved.getDate(), moved.getHours(), moved.getMinutes()]).toEqual([3, 18, 30]);
    expect(moveToDate('2026-12-10T00:00:00.000Z', '2026-12-03')).toBe('2026-12-10T00:00:00.000Z');
  });
});
