import { CLIMB_TYPES, GRADE_DIFFICULTY } from './theme';
import { Discipline, gradeDiscipline } from './gradeUtils';

// Data for the session grade graph: every climb in the order it was logged
// (or the order the climber arranged it in), placed at its grade. Sends/flashes are filled dots, attempts open circles.

type GraphClimb = {
  type: string;
  grade: string;
  gradeSystem: string;
  outcome?: string;
  date?: string | null;
};

export interface GraphPoint {
  grade: string;
  score: number;  // GRADE_DIFFICULTY score — shared by every system in a discipline
  sent: boolean;  // send or flash
  type: string;   // climb type, for its color
}

export interface SessionGraph {
  discipline: Discipline;
  label: string;          // "Boulder", "Top Rope", … or "Rope" when rope types are mixed
  points: GraphPoint[];   // in logged order
  total: number;          // climbs of this discipline, custom grades included
  hardest?: GraphPoint;   // hardest send; undefined when nothing was sent
  unplaced: number;       // custom/unknown grades that can't go on the ladder
}

const BOULDER_TYPES = new Set(['boulder', 'board']);
const TRAINING_TYPES = new Set(['hangboard', 'lift']);

function climbDiscipline(c: GraphClimb): Discipline {
  return gradeDiscipline(c.gradeSystem) ?? (BOULDER_TYPES.has(c.type) ? 'boulder' : 'rope');
}

// One graph per discipline (boulder + board share the V/Font ladder; the rope
// types share YDS/French/British), the one with more climbs first. Training
// entries have no grade and are left out; disciplines with nothing placeable
// on the ladder get no graph.
//
// listOrder: the climbs were rearranged, so follow the list instead of the
// clock. The list shows the latest climb on top, so the graph reads it bottom
// to top: an unrearranged session looks the same either way, and a climb
// dragged up moves right, later in the session.
export function sessionGraphs(climbs: GraphClimb[], opts?: { listOrder?: boolean }): SessionGraph[] {
  const ordered = opts?.listOrder
    ? [...climbs].reverse().filter(c => !TRAINING_TYPES.has(c.type))
    : climbs
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => !TRAINING_TYPES.has(c.type))
      .sort((a, b) => (a.c.date ?? '').localeCompare(b.c.date ?? '') || a.i - b.i)
      .map(({ c }) => c);

  const groups: Partial<Record<Discipline, GraphClimb[]>> = {};
  ordered.forEach(c => { (groups[climbDiscipline(c)] ??= []).push(c); });

  const graphs: SessionGraph[] = [];
  (Object.keys(groups) as Discipline[]).forEach(discipline => {
    const group = groups[discipline]!;
    const points: GraphPoint[] = [];
    group.forEach(c => {
      const score = GRADE_DIFFICULTY[c.gradeSystem]?.[c.grade];
      if (score == null) return;
      points.push({ grade: c.grade, score, sent: c.outcome === 'send' || c.outcome === 'flash', type: c.type });
    });
    if (points.length === 0) return;

    const hardest = points.reduce<GraphPoint | undefined>(
      (best, p) => (p.sent && (!best || p.score > best.score) ? p : best), undefined);
    const types = new Set(group.map(c => c.type));
    const label = types.size === 1
      ? (CLIMB_TYPES.find(t => t.id === group[0].type)?.label ?? (discipline === 'boulder' ? 'Boulder' : 'Rope'))
      : (discipline === 'boulder' ? 'Boulder' : 'Rope');

    graphs.push({ discipline, label, points, total: group.length, hardest, unplaced: group.length - points.length });
  });
  return graphs.sort((a, b) => b.total - a.total);
}

// Placeholder start times from before sessions stored a real one.
function realTime(iso?: string | null): string | undefined {
  return iso && !iso.endsWith('T00:00:00.000Z') && !isNaN(Date.parse(iso)) ? iso : undefined;
}

// Session length in whole minutes: from when the session was started (or its
// first climb) to its last climb. Ending the session later doesn't add time.
// The last climb comes from the climbs' times, else lastClimbAt. null when it
// can't be worked out or looks wrong (under a minute, over a day).
export function sessionMinutes(
  startedAt: string | undefined,
  climbs: { date?: string | null }[],
  lastClimbAt?: string,
): number | null {
  const dates = climbs.map(c => realTime(c.date)).filter((d): d is string => !!d).sort();
  const start = realTime(startedAt) ?? dates[0];
  const end = dates[dates.length - 1] ?? realTime(lastClimbAt);
  if (!start || !end) return null;
  const mins = Math.round((Date.parse(end) - Date.parse(start)) / 60000);
  return mins >= 1 && mins <= 24 * 60 ? mins : null;
}
