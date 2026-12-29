import { lastDaysStart, gradeWall, progressionRoute, heatWeeks, lastHeatPage, rangeStart, streakTrackWeeks } from '../statsView';
import { Climb } from '../theme';

const climb = (grade: string, outcome: string, gradeSystem = 'v-scale') =>
  ({ grade, outcome, gradeSystem, styles: [] }) as unknown as Climb;
const TODAY = new Date(2026, 11, 29); // Tuesday

describe('gradeWall', () => {
  it('counts sends and flashes per grade, hardest first, and skips custom grades', () => {
    const wall = gradeWall([climb('V3', 'send'), climb('V3', 'attempt'), climb('V10', 'attempt'), climb('V9', 'flash'), climb('Red', 'send', 'custom')], 'v-scale');
    expect(wall.map(r => [r.grade, r.sends, r.total])).toEqual([['V10', 0, 1], ['V9', 1, 1], ['V3', 1, 2]]);
  });
  it('merges systems into the viewer\'s own', () => {
    expect(gradeWall([climb('7a', 'send', 'font'), climb('V6', 'attempt')], 'v-scale')).toEqual([{ grade: 'V6', score: 70, sends: 1, total: 2 }]);
  });
});

describe('progressionRoute', () => {
  it('climbs through sent grades to the next one tried', () => {
    const r = progressionRoute(gradeWall([climb('V1', 'send'), climb('V2', 'attempt'), climb('V4', 'send'), climb('V6', 'attempt'), climb('V7', 'attempt')], 'v-scale'), 'v-scale');
    expect(r.steps.map(s => s.grade)).toEqual(['V1', 'V4']);
    expect(r.frontier).toEqual({ grade: 'V6', tries: 1 });
  });
  it('falls back to the next grade up, and to nothing at the top or without sends', () => {
    expect(progressionRoute(gradeWall([climb('V4', 'send')], 'v-scale'), 'v-scale').frontier).toEqual({ grade: 'V5', tries: 0 });
    expect(progressionRoute(gradeWall([climb('V17', 'send')], 'v-scale'), 'v-scale').frontier).toBeNull();
    expect(progressionRoute(gradeWall([climb('V4', 'attempt')], 'v-scale'), 'v-scale').steps).toEqual([]);
  });
});

describe('heat calendar', () => {
  it('ends on this week, and marks today, future and training days', () => {
    const weeks = heatWeeks({ '2026-12-28': 10, '2026-12-22': 1 }, new Set(['2026-12-28', '2026-12-22', '2026-12-24']), 0, TODAY);
    expect(weeks).toHaveLength(6);
    expect(weeks[5].start).toBe('2026-12-28');
    expect(weeks[5].days.map(d => d.level)).toEqual([4, 0, 0, 0, 0, 0, 0]);
    expect(weeks[5].days[1].today).toBe(true);
    expect(weeks[5].days[2].future).toBe(true);
    expect(weeks[4].days[1].level).toBe(1);
    expect(weeks[4].days[3]).toMatchObject({ level: 1, climbs: 0 });
  });
  it('pages back only as far as the first session', () => {
    expect(heatWeeks({}, new Set(), 1, TODAY)[5].start).toBe('2026-11-16');
    expect(lastHeatPage(['2026-12-28'], TODAY)).toBe(0);
    expect(lastHeatPage(['2026-11-23'], TODAY)).toBe(0);
    expect(lastHeatPage(['2026-11-22', '2026-12-28'], TODAY)).toBe(1);
  });
});

it('a rolling year is 365 days including today', () => {
  expect(lastDaysStart(365, TODAY)).toBe('2025-12-30');
});

it('30 days includes today', () => {
  expect(rangeStart('30D', TODAY)).toBe('2026-11-30');
  expect(rangeStart('ALL', TODAY)).toBeNull();
});

describe('streakTrackWeeks', () => {
  it('ends on next week once this week is logged', () => {
    expect(streakTrackWeeks(true, new Date(2026, 11, 29))).toEqual(
      ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
  });

  it('ends on this week while it is still empty, Sunday included', () => {
    const weeks = streakTrackWeeks(false, new Date(2027, 0, 3));
    expect(weeks).toHaveLength(6);
    expect(weeks[5]).toBe('2026-12-28');
  });
});
