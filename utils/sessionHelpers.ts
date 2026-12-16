import { Climb } from './theme';
import { gradeToNum, isCustomGrade } from './gradeUtils';
import { getTodayISO } from './storage';
import { format, parseISO } from 'date-fns';

export interface DaySession {
  date: string;
  sessionId: string;
  climbs: Climb[];
  climbOrder?: string[];  // set once the climbs have been rearranged (climbs is already in this order)
  startedAt: string;
  lastClimbAt?: string;
  endedAt?: string;
  title?: string;
  notes?: string;
  friends?: { id: string; name: string }[];
  location?: string;
  mediaUris?: string[];
  mediaTypes?: ('photo' | 'video')[];
}

// Hangboard and lift entries are training, not climbs — they never count towards climb totals.
export function isTrainingClimb(c: Pick<Climb, 'type'>): boolean {
  return c.type === 'hangboard' || c.type === 'lift';
}

export type TrainingKind = 'lift' | 'hangboard' | 'both';

// For a session made up only of hangboard/lift entries, which kind(s) it holds; null if it has any climbs.
export function trainingKind(climbs: Pick<Climb, 'type'>[]): TrainingKind | null {
  if (climbs.length === 0 || !climbs.every(isTrainingClimb)) return null;
  const hasLift = climbs.some(c => c.type === 'lift');
  const hasHang = climbs.some(c => c.type === 'hangboard');
  return hasLift && hasHang ? 'both' : hasLift ? 'lift' : 'hangboard';
}

export const TRAINING_KIND_LABEL: Record<TrainingKind, string> = { lift: 'Lift', hangboard: 'Hangboard', both: 'Lift + Hang' };

// Session "Climbs" stat: one per problem tried, regardless of attempts
export function climbCount(c: Pick<Climb, 'type'>): number {
  return isTrainingClimb(c) ? 0 : 1;
}

export function sessionStats(day: DaySession) {
  const gradedClimbs = day.climbs.filter(c => c.type !== 'hangboard' && c.type !== 'lift');
  const sends = gradedClimbs.filter(c => c.outcome === 'send' || c.outcome === 'flash').length;
  const hardest = [...gradedClimbs]
    .filter(c => (c.outcome === 'send' || c.outcome === 'flash') && !isCustomGrade(c.gradeSystem))
    .sort((a, b) => gradeToNum(b.grade, b.gradeSystem) - gradeToNum(a.grade, a.gradeSystem))[0];
  const projecting = sends === 0 && gradedClimbs.length > 0 && gradedClimbs.every(c => c.projectId);
  const gradedCount = day.climbs.reduce((sum, c) => sum + climbCount(c), 0);
  const training = trainingKind(day.climbs);
  return { sends, hardest, projecting, gradedCount, training };
}

// A session's climbs in the order the user arranged them. Climbs missing from the
// saved order (logged after the last rearrange) keep their usual spot at the top,
// newest first, so a new climb still appears where it always has.
export function orderClimbs<T extends { id: string }>(climbs: T[], order?: string[] | null): T[] {
  if (!order?.length) return climbs;
  const pos = new Map(order.map((id, i) => [id, i]));
  const unordered = climbs.filter(c => !pos.has(c.id));
  const ordered = climbs.filter(c => pos.has(c.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  return [...unordered, ...ordered];
}

// The order to save after rearranging the list shown on screen. A past session
// shows a project's attempts as one merged row (mergeClimbs), so the climbs that
// row stands for are kept right after it.
export function climbOrderFromDisplayed(displayed: Climb[], all: Climb[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => { if (!seen.has(id)) { seen.add(id); out.push(id); } };
  for (const d of displayed) {
    push(d.id);
    if (d.projectId && d.outcome === 'attempt') {
      for (const c of all) if (c.projectId === d.projectId && c.outcome === 'attempt') push(c.id);
    }
  }
  for (const c of all) push(c.id);
  return out;
}

export function mergeClimbs(climbs: Climb[]): Climb[] {
  const groups: Record<string, { total: number; notes: string[]; rep: Climb }> = {};
  const result: Climb[] = [];
  climbs.forEach(c => {
    const key = c.projectId && c.outcome === 'attempt' ? c.projectId : null;
    if (key) {
      if (!groups[key]) { groups[key] = { total: 0, notes: [], rep: c }; result.push(c); }
      groups[key].total += c.attempts ?? 0;
      if (c.notes?.trim()) groups[key].notes.push(c.notes.trim());
    } else {
      result.push(c);
    }
  });
  return result.map(c => {
    const key = c.projectId && c.outcome === 'attempt' ? c.projectId : null;
    if (key && groups[key]) {
      const g = groups[key];
      return { ...g.rep, attempts: g.total, notes: g.notes.length > 1 ? g.notes.map(n => `• ${n}`).join('\n') : g.notes[0] };
    }
    return c;
  });
}

// Default title for an untitled session, e.g. "Afternoon Climb", or "Morning Lift" /
// "Evening Hang" when the session is only lifting/hangboarding.
export function defaultSessionTitle(isoTime: string | undefined, training?: TrainingKind | null): string {
  const activity = training === 'lift' ? 'Lift' : training === 'hangboard' ? 'Hang' : training === 'both' ? 'Training' : 'Climb';
  const d = isoTime ? new Date(isoTime) : null;
  if (!d || isNaN(d.getTime())) return activity === 'Climb' ? 'Climbing Session' : `${activity} Session`;
  const hour = d.getHours();
  if (hour < 12) return `Morning ${activity}`;
  if (hour < 17) return `Afternoon ${activity}`;
  return `Evening ${activity}`;
}

// Time of a session's first climb — the fallback start time for sessions
// that don't have startedAt (older ones, and every session on the server
// until the app started uploading it).
export function earliestClimbDate(climbs: { date?: string | null }[]): string | undefined {
  let first: string | undefined;
  for (const c of climbs) {
    if (c.date && (!first || c.date < first)) first = c.date;
  }
  return first;
}

// When a session started, for the time shown on its card
export function sessionStartTime(startedAt: string | null | undefined, climbs: { date?: string | null }[]): string | undefined {
  return startedAt || earliestClimbDate(climbs);
}

export function sessionTimeOfDay(day: DaySession): string {
  return defaultSessionTitle(sessionStartTime(day.startedAt, day.climbs), trainingKind(day.climbs));
}

export function formatSessionLabel(s: DaySession): { top: string; bottom: string } {
  const todayISO = getTodayISO();
  const hasRealTime = !!s.startedAt && s.startedAt.length > 0 && !s.startedAt.endsWith('T00:00:00.000Z');

  if (s.date === todayISO) {
    const timeStr = hasRealTime ? format(new Date(s.startedAt), 'h:mm a') : null;
    return { top: 'TODAY', bottom: timeStr ?? format(new Date(), 'MMM d, yyyy') };
  }
  const date = parseISO(s.date);
  return {
    top: format(date, 'EEE').toUpperCase(),
    bottom: format(date, 'MMM d, yyyy'),
  };
}

// "Kilter 40°", or just "Kilter" with no angle
export function boardLabel(name?: string, angle?: string | number) {
  const a = angle != null && String(angle).trim() !== '' ? ` ${String(angle).trim()}°` : '';
  return `${(name ?? '').trim()}${a}`;
}
