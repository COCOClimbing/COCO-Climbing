// Number-crunching behind the Stats page's visuals, kept apart from the
// drawing so it can be tested.
import { addDays, addWeeks, differenceInCalendarWeeks, format, parseISO, subDays } from 'date-fns';
import { Climb, convertGrade, GRADE_DIFFICULTY } from './theme';
import { gradeScore } from './gradeUtils';
import { weekStartOf } from './streaks';

export type StatsRange = 'ALL' | '30D';

export const isSend = (c: Pick<Climb, 'outcome'>) => c.outcome === 'send' || c.outcome === 'flash';

// First day (yyyy-MM-dd) of the last `days` days, today included
export const lastDaysStart = (days: number, today = new Date()) => format(subDays(today, days - 1), 'yyyy-MM-dd');

// First day (yyyy-MM-dd) the range covers, or null for all time
export function rangeStart(range: StatsRange, today = new Date()): string | null {
  return range === 'ALL' ? null : lastDaysStart(30, today);
}

export type WallRow = { grade: string; score: number; sends: number; total: number };

// Climbs per grade, hardest first, labelled in the viewer's own system.
// Custom gym grades can't be ranked, so they're left out.
export function gradeWall(climbs: Climb[], system: string): WallRow[] {
  const rows = new Map<string, WallRow>();
  for (const c of climbs) {
    if (gradeScore(c.grade, c.gradeSystem) < 0) continue;
    const grade = convertGrade(c.grade, c.gradeSystem, system);
    const row = rows.get(grade) ?? { grade, score: gradeScore(grade, system), sends: 0, total: 0 };
    row.total += 1;
    if (isSend(c)) row.sends += 1;
    rows.set(grade, row);
  }
  return [...rows.values()].sort((a, b) => b.score - a.score);
}

export type Route = { steps: WallRow[]; frontier: { grade: string; tries: number } | null };

// The progression route: the grades sent, easiest first (the hardest few if
// there are many), then the next grade up: one already tried if there is one.
export function progressionRoute(wall: WallRow[], system: string, maxSteps = 6): Route {
  const sent = wall.filter(r => r.sends > 0).reverse();
  if (sent.length === 0) return { steps: [], frontier: null };
  const top = sent[sent.length - 1].score;
  const tried = [...wall].reverse().find(r => r.score > top);
  const next = Object.entries(GRADE_DIFFICULTY[system] ?? {})
    .filter(([, d]) => d > top)
    .sort((a, b) => a[1] - b[1])[0];
  return {
    steps: sent.slice(-maxSteps),
    frontier: tried ? { grade: tried.grade, tries: tried.total } : next ? { grade: next[0], tries: 0 } : null,
  };
}

export type HeatDay = { date: string; level: 0 | 1 | 2 | 3 | 4; climbs: number; future: boolean; today: boolean };
export type HeatWeek = { start: string; days: HeatDay[] };

// Calendar heat, Monday to Sunday, oldest week first. `page` 0 ends this week,
// 1 is the block before it. Training-only days (active, no climbs) get the
// lightest shade.
export function heatWeeks(
  climbsByDay: Record<string, number>, activeDates: Set<string>, page: number, today = new Date(), count = 6,
): HeatWeek[] {
  const max = Math.max(1, ...Object.values(climbsByDay));
  const todayIso = format(today, 'yyyy-MM-dd');
  const lastWeek = addWeeks(parseISO(weekStartOf(today)), -page * count);
  return Array.from({ length: count }, (_, w) => {
    const start = addWeeks(lastWeek, w - count + 1);
    return {
      start: format(start, 'yyyy-MM-dd'),
      days: Array.from({ length: 7 }, (_, d) => {
        const date = format(addDays(start, d), 'yyyy-MM-dd');
        const climbs = climbsByDay[date] ?? 0;
        const level = climbs > 0 ? Math.ceil((climbs / max) * 4) : activeDates.has(date) ? 1 : 0;
        return { date, climbs, level: level as HeatDay['level'], future: date > todayIso, today: date === todayIso };
      }),
    };
  });
}

// The furthest back page that still has a session on it
export function lastHeatPage(dates: string[], today = new Date(), count = 6): number {
  if (dates.length === 0) return 0;
  const first = dates.reduce((a, b) => (a < b ? a : b));
  const weeks = differenceInCalendarWeeks(parseISO(weekStartOf(today)), parseISO(first), { weekStartsOn: 1 });
  return Math.max(0, Math.floor(weeks / count));
}

// The Mondays on the streak track, oldest first. The last one is always the
// week still to earn: this week until something is logged in it, then next week.
export function streakTrackWeeks(thisWeekLogged: boolean, today = new Date(), count = 6): string[] {
  const open = addWeeks(parseISO(weekStartOf(today)), thisWeekLogged ? 1 : 0);
  return Array.from({ length: count }, (_, i) => format(addWeeks(open, i - count + 1), 'yyyy-MM-dd'));
}
