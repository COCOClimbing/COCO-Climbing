// Trophies and badges, worked out on the phone from a climber's climbs and
// sessions — the same way streaks are (utils/streaks.ts). Nothing is stored:
// unlock dates come from the data itself (the date of the 100th climb), and a
// friend's trophy case runs the same function over the climbs their profile
// already loads, so RLS decides who sees what.
//
// Trophies are one-time (Grade Chaser and Project Completed also keep a
// count). Badges are earned per session and can be won again and again.

import { gradeScore, gradeDiscipline, Discipline } from './gradeUtils';
import { computeStreak } from './streaks';

// Just the fields the rules read, so local climbs and raw Supabase rows both fit
export interface AchClimb {
  id: string;
  date: string;              // 'yyyy-MM-dd', sometimes with a time after it
  sessionId?: string | null;
  type: string;
  outcome: string;
  grade?: string | null;
  gradeSystem?: string | null;
  projectId?: string | null;
}

export interface AchSession {
  id: string;
  date: string;
  startedAt?: string | null;
}

// Raw `climbs` / `sessions` rows from Supabase (friend profiles)
export function achClimbFromRow(r: any): AchClimb {
  return {
    id: r.id,
    date: r.date ?? '',
    sessionId: r.session_id ?? r.sessionId ?? null,
    type: r.type,
    outcome: r.outcome,
    grade: r.grade,
    gradeSystem: r.grade_system ?? r.gradeSystem,
    projectId: r.project_id ?? r.projectId ?? null,
  };
}
export function achSessionFromRow(r: any): AchSession {
  return { id: r.id, date: r.date ?? '', startedAt: r.started_at ?? r.startedAt ?? null };
}

// ─── Definitions ─────────────────────────────────────────────────────────────

export const CLIMB_MILESTONES = [1, 10, 25, 50, 100, 200, 300, 400, 500, 600, 700, 800, 1000, 1500, 2000, 2500];
export const STREAK_STEP = 10;             // 10, 20, 30, 40, 50 weeks… then every 10
export const SILVER_MIN_CLIMBS = 4;        // so 1-for-1 isn't a 100% send rate
export const SILVER_SEND_RATE = 0.75;
export const BRONZE_MIN_CLIMBS = 20;

export type FirstSendType = 'boulder' | 'top_rope' | 'auto_belay' | 'board' | 'sport' | 'trad';
export const FIRST_SEND_TYPES: { type: FirstSendType; title: string }[] = [
  { type: 'boulder',    title: '1st Boulder Send' },
  { type: 'top_rope',   title: '1st Top Rope Send' },
  { type: 'auto_belay', title: '1st Auto Belay Send' },
  { type: 'board',      title: '1st Board Send' },
  { type: 'sport',      title: '1st Sport Send' },
  { type: 'trad',       title: '1st Trad Send' },
];

export type TrophyIcon =
  | { kind: 'number'; value: number }
  | { kind: 'chalk' }        // boulder, board
  | { kind: 'carabiner' }    // rope types
  | { kind: 'check' }        // project completed
  | { kind: 'chaser' }       // new hardest send
  | { kind: 'streak'; weeks: number };

export interface Trophy {
  id: string;                // 'climbs:100', 'first:trad', 'project', 'grade-chaser', 'streak:30'
  title: string;
  description: string;
  icon: TrophyIcon;
  earned: boolean;
  earnedAt?: string;         // 'yyyy-MM-dd'
  count?: number;            // Project Completed / Grade Chaser: times earned
  progress?: { current: number; target: number };  // locked count/streak trophies
}

export type BadgeId = 'gold' | 'silver' | 'bronze';
export const BADGE_IDS: BadgeId[] = ['gold', 'silver', 'bronze'];
export const BADGE_INFO: Record<BadgeId, { title: string; description: string }> = {
  gold:   { title: 'Hardest Grade', description: 'Sent at or above your hardest grade' },
  silver: { title: 'Send Rate',     description: `Sent ${Math.round(SILVER_SEND_RATE * 100)}%+ of your climbs` },
  bronze: { title: 'High Volume',   description: `${BRONZE_MIN_CLIMBS}+ climbs in one session` },
};

export interface Achievements {
  trophies: Trophy[];
  badgesBySession: Record<string, BadgeId[]>;
  // Trophies won in each session (a Grade Chaser or Project Completed shows up
  // in every session that earned one), for the session card's achievements
  trophiesBySession: Record<string, Trophy[]>;
  badgeTotals: Record<BadgeId, number>;
  // Ids worth celebrating once each. Grade Chaser and Project Completed add one
  // id per time earned ('grade-chaser:3'), badges one per session.
  unlockIds: string[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const day = (d: string) => (d ?? '').slice(0, 10);
export const isTraining = (c: { type: string }) => c.type === 'hangboard' || c.type === 'lift';
export const isSend = (c: { outcome: string }) => c.outcome === 'send' || c.outcome === 'flash';

// A graded send's discipline and score, or null when it can't be ranked
function rankedSend(c: AchClimb): { disc: Discipline; score: number } | null {
  if (!isSend(c) || isTraining(c) || !c.grade || !c.gradeSystem) return null;
  const disc = gradeDiscipline(c.gradeSystem);
  if (!disc) return null;
  const score = gradeScore(c.grade, c.gradeSystem);
  return score < 0 ? null : { disc, score };
}

// Oldest first: by day, then the session's start, then the climb id (which
// starts with a base-36 timestamp, so it follows logging order).
export function sortClimbs(climbs: AchClimb[], sessions: AchSession[]): AchClimb[] {
  const started = new Map(sessions.map(s => [s.id, s.startedAt ?? '']));
  const key = (c: AchClimb) => `${day(c.date)}|${started.get(c.sessionId ?? '') ?? ''}|${c.id}`;
  return [...climbs].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

// ─── Badges ──────────────────────────────────────────────────────────────────

// Badges for one session's climbs. `hardestBefore` is the best ranked send per
// discipline from earlier sessions (no entry = no baseline yet).
export function sessionBadges(
  climbs: AchClimb[],
  hardestBefore: Partial<Record<Discipline, number>>,
): BadgeId[] {
  const real = climbs.filter(c => !isTraining(c));
  const out: BadgeId[] = [];
  const gold = real.some(c => {
    const r = rankedSend(c);
    const best = r ? hardestBefore[r.disc] : undefined;
    return r !== null && best !== undefined && r.score >= best;
  });
  if (gold) out.push('gold');
  if (real.length >= SILVER_MIN_CLIMBS && real.filter(isSend).length / real.length >= SILVER_SEND_RATE) out.push('silver');
  if (real.length >= BRONZE_MIN_CLIMBS) out.push('bronze');
  return out;
}

// ─── Everything ──────────────────────────────────────────────────────────────

export function computeAchievements(
  climbsIn: AchClimb[],
  sessions: AchSession[],
  today: Date = new Date(),
): Achievements {
  const climbs = sortClimbs(climbsIn, sessions);
  const real = climbs.filter(c => !isTraining(c));
  const trophies: Trophy[] = [];
  const unlockIds: string[] = [];
  const earnedIn: [trophyId: string, sessionId: string | null | undefined][] = [];

  // Climb count
  for (const n of CLIMB_MILESTONES) {
    const hit = real[n - 1];
    trophies.push({
      id: `climbs:${n}`,
      title: n === 1 ? '1st Climb' : `${n}th Climb`,
      description: n === 1 ? 'Log your first climb' : `Log ${n} climbs`,
      icon: { kind: 'number', value: n },
      earned: !!hit,
      earnedAt: hit ? day(hit.date) : undefined,
      progress: hit ? undefined : { current: real.length, target: n },
    });
    if (hit) earnedIn.push([`climbs:${n}`, hit.sessionId]);
  }

  // First send of each type
  for (const { type, title } of FIRST_SEND_TYPES) {
    const first = real.find(c => c.type === type && isSend(c));
    trophies.push({
      id: `first:${type}`,
      title,
      description: `Send your first ${title.replace(/^1st | Send$/g, '').toLowerCase()} climb`,
      icon: type === 'boulder' || type === 'board' ? { kind: 'chalk' } : { kind: 'carabiner' },
      earned: !!first,
      earnedAt: first ? day(first.date) : undefined,
    });
    if (first) earnedIn.push([`first:${type}`, first.sessionId]);
  }

  // Project Completed: each project counts once, on its first send
  const projectSends: AchClimb[] = [];
  const seenProjects = new Set<string>();
  for (const c of real) {
    if (c.projectId && isSend(c) && !seenProjects.has(c.projectId)) {
      seenProjects.add(c.projectId);
      projectSends.push(c);
    }
  }
  trophies.push({
    id: 'project',
    title: 'Project Completed',
    description: 'Send one of your projects',
    icon: { kind: 'check' },
    earned: projectSends.length > 0,
    earnedAt: projectSends.length ? day(projectSends[projectSends.length - 1].date) : undefined,
    count: projectSends.length || undefined,
  });
  projectSends.forEach((c, i) => { unlockIds.push(`project:${i + 1}`); earnedIn.push(['project', c.sessionId]); });

  // Grade Chaser and badges walk the climbs a session at a time, so a session's
  // own sends don't raise the bar for that same session's gold badge.
  const bySession = new Map<string, AchClimb[]>();
  const sessionOrder: string[] = [];
  for (const c of climbs) {
    const sid = c.sessionId ?? `day:${day(c.date)}`;
    if (!bySession.has(sid)) { bySession.set(sid, []); sessionOrder.push(sid); }
    bySession.get(sid)!.push(c);
  }

  const hardest: Partial<Record<Discipline, number>> = {};
  const chaserDates: string[] = [];
  const badgesBySession: Record<string, BadgeId[]> = {};
  const badgeTotals: Record<BadgeId, number> = { gold: 0, silver: 0, bronze: 0 };

  for (const sid of sessionOrder) {
    const sc = bySession.get(sid)!;
    const badges = sessionBadges(sc, { ...hardest });
    if (badges.length) {
      badgesBySession[sid] = badges;
      badges.forEach(b => { badgeTotals[b]++; unlockIds.push(`badge:${b}:${sid}`); });
    }
    // Grade Chaser: strictly above everything sent before, once a baseline exists
    for (const c of sc) {
      const r = rankedSend(c);
      if (!r) continue;
      const best = hardest[r.disc];
      if (best === undefined) { hardest[r.disc] = r.score; continue; }
      if (r.score > best) {
        hardest[r.disc] = r.score;
        chaserDates.push(day(c.date));
        earnedIn.push(['grade-chaser', c.sessionId]);
      }
    }
  }

  trophies.push({
    id: 'grade-chaser',
    title: 'Grade Chaser',
    description: 'Send a new hardest grade',
    icon: { kind: 'chaser' },
    earned: chaserDates.length > 0,
    earnedAt: chaserDates[chaserDates.length - 1],
    count: chaserDates.length || undefined,
  });
  chaserDates.forEach((_, i) => unlockIds.push(`grade-chaser:${i + 1}`));

  // Streaks: every session with an entry counts (training too), like utils/streaks.ts
  const withEntries = new Set(climbs.map(c => c.sessionId).filter(Boolean) as string[]);
  const dates = sessions.filter(s => withEntries.has(s.id)).map(s => day(s.date));
  const longest = computeStreak(dates, today).longest;
  // Which session first took the longest streak past each step
  if (longest >= STREAK_STEP) {
    const started = new Map(sessions.map(s => [s.id, s.startedAt ?? '']));
    const ordered = sessions
      .filter(s => withEntries.has(s.id))
      .sort((a, b) => (`${day(a.date)}|${started.get(a.id)}` < `${day(b.date)}|${started.get(b.id)}` ? -1 : 1));
    let reached = 0;
    for (let i = 0; i < ordered.length && reached < longest; i++) {
      const best = computeStreak(ordered.slice(0, i + 1).map(s => day(s.date)), today).longest;
      for (let w = (Math.floor(reached / STREAK_STEP) + 1) * STREAK_STEP; w <= best; w += STREAK_STEP) {
        earnedIn.push([`streak:${w}`, ordered[i].id]);
      }
      reached = Math.max(reached, best);
    }
  }
  // 10–50 always show; past 50, everything earned plus the next one to chase
  const streakTop = Math.max(50, (Math.floor(longest / STREAK_STEP) + 1) * STREAK_STEP);
  for (let w = STREAK_STEP; w <= streakTop; w += STREAK_STEP) {
    const earned = longest >= w;
    trophies.push({
      id: `streak:${w}`,
      title: `${w} Week Streak`,
      description: `Climb ${w} weeks in a row`,
      icon: { kind: 'streak', weeks: w },
      earned,
      progress: earned ? undefined : { current: longest, target: w },
    });
  }

  for (const t of trophies) {
    if (t.earned && t.id !== 'project' && t.id !== 'grade-chaser') unlockIds.push(t.id);
  }

  const byId = new Map(trophies.map(t => [t.id, t]));
  const trophiesBySession: Record<string, Trophy[]> = {};
  for (const [id, sid] of earnedIn) {
    const t = byId.get(id);
    if (!t || !sid) continue;
    const list = (trophiesBySession[sid] ??= []);
    if (!list.includes(t)) list.push(t);
  }

  return { trophies, badgesBySession, trophiesBySession, badgeTotals, unlockIds };
}

// What to show in the celebration sheet for an unlock id
export function describeUnlock(
  id: string,
  a: Achievements,
): { kind: 'trophy'; trophy: Trophy } | { kind: 'badge'; badge: BadgeId } | null {
  if (id.startsWith('badge:')) return { kind: 'badge', badge: id.split(':')[1] as BadgeId };
  const base = id.startsWith('grade-chaser:') ? 'grade-chaser' : id.startsWith('project:') ? 'project' : id;
  const trophy = a.trophies.find(t => t.id === base);
  return trophy ? { kind: 'trophy', trophy } : null;
}

// ─── Stored session awards (supabase_session_awards.sql) ────────────────────

// Bump when a rule or threshold changes, so every phone rewrites its stored
// awards once (utils/awardsSync.ts). 2 = High Volume at 20+ climbs.
// 3 = same rules; clears awards left behind when an upload's reply was lost.
export const AWARD_RULES_VERSION = 3;

// Each session's awards as ids, trophies then badges: { sid: ['grade-chaser', 'gold'] }
export function awardIdsBySession(a: Achievements): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const sids = new Set([...Object.keys(a.trophiesBySession), ...Object.keys(a.badgesBySession)]);
  for (const sid of sids) {
    if (sid.startsWith('day:')) continue;  // climbs with no session; nothing to attach to
    const ids = [...(a.trophiesBySession[sid] ?? []).map(t => t.id), ...(a.badgesBySession[sid] ?? [])];
    if (ids.length) out[sid] = ids;
  }
  return out;
}

// A trophy's display details from its id alone (for awards read back from the
// table, where there's no climb history to work them out from)
export function trophyFromId(id: string): Trophy | null {
  const base = { earned: true } as const;
  const [kind, arg] = id.split(':');
  if (kind === 'climbs' && Number(arg) > 0) {
    const n = Number(arg);
    return { ...base, id, title: n === 1 ? '1st Climb' : `${n}th Climb`, description: n === 1 ? 'Log your first climb' : `Log ${n} climbs`, icon: { kind: 'number', value: n } };
  }
  if (kind === 'first') {
    const f = FIRST_SEND_TYPES.find(x => x.type === arg);
    if (!f) return null;
    return { ...base, id, title: f.title, description: `Send your first ${f.title.replace(/^1st | Send$/g, '').toLowerCase()} climb`, icon: f.type === 'boulder' || f.type === 'board' ? { kind: 'chalk' } : { kind: 'carabiner' } };
  }
  if (id === 'project') return { ...base, id, title: 'Project Completed', description: 'Send one of your projects', icon: { kind: 'check' } };
  if (id === 'grade-chaser') return { ...base, id, title: 'Grade Chaser', description: 'Send a new hardest grade', icon: { kind: 'chaser' } };
  if (kind === 'streak' && Number(arg) > 0) {
    const w = Number(arg);
    return { ...base, id, title: `${w} Week Streak`, description: `Climb ${w} weeks in a row`, icon: { kind: 'streak', weeks: w } };
  }
  return null;
}

// Stored ids back into what the cards draw; unknown ids (from a newer app
// version) are skipped
export function awardsFromIds(ids: unknown): { badges: BadgeId[]; trophies: Trophy[] } {
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  return {
    badges: list.filter((x): x is BadgeId => (BADGE_IDS as string[]).includes(x)),
    trophies: list.map(trophyFromId).filter((t): t is Trophy => t !== null),
  };
}
