// Notices newly earned trophies and badges after a climb is saved and hands
// them to the celebration sheet (components/AchievementCelebration.tsx).
//
// "Seen" ids live in AsyncStorage per user. The first time this runs for a
// user (after the initial cloud sync, so their history is on the phone) every
// trophy they already have is marked seen without a celebration — otherwise
// existing climbers would get dozens of sheets on their next save.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAllClimbs, getAllSessions, getCloudUserId, isInitialSyncSettled, getActiveSessionId } from './storage';
import { computeAchievements, describeUnlock, Trophy, BadgeId } from './achievements';

export type Unlock = { id: string } & ({ kind: 'trophy'; trophy: Trophy } | { kind: 'badge'; badge: BadgeId });

const seenKey = () => `@coco_achievements_seen_${getCloudUserId() ?? 'local'}`;

type Listener = (unlocks: Unlock[]) => void;
const listeners = new Set<Listener>();
export function onAchievementsUnlocked(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

async function readSeen(): Promise<Set<string> | null> {
  const raw = await AsyncStorage.getItem(seenKey());
  return raw ? new Set(JSON.parse(raw) as string[]) : null;
}
async function writeSeen(ids: Set<string>) {
  await AsyncStorage.setItem(seenKey(), JSON.stringify([...ids]));
}

async function current() {
  const [climbs, sessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
  return computeAchievements(climbs, sessions);
}

// After the initial sync: mark everything already earned as seen, once per user
export async function primeAchievements(): Promise<void> {
  try {
    if (await readSeen()) return;
    await writeSeen(new Set((await current()).unlockIds));
  } catch {}
}

let running: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

// Called after climb saves, when a session ends, and when the Awards tab
// opens. Nothing celebrates while a session is in progress: what it earned
// waits (unseen) until the session ends. Debounced, since sending a project
// re-saves several climbs in a row.
export function checkForNewAchievements(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    running = (running ?? Promise.resolve()).then(runCheck).catch(() => {});
  }, 400);
}

async function runCheck() {
  if (!isInitialSyncSettled()) return;
  if (getActiveSessionId()) return;  // left unseen, so it shows once the session ends
  const seen = await readSeen();
  const a = await current();
  if (!seen) { await writeSeen(new Set(a.unlockIds)); return; }
  const fresh = a.unlockIds.filter(id => !seen.has(id));
  if (fresh.length === 0) return;
  fresh.forEach(id => seen.add(id));
  await writeSeen(seen);
  const unlocks: Unlock[] = [];
  for (const id of fresh) {
    const d = describeUnlock(id, a);
    if (d) unlocks.push({ id, ...d } as Unlock);
  }
  // Trophies first, then badges in gold → silver → bronze order
  const rank = (u: Unlock) => (u.kind === 'trophy' ? 0 : 1 + ['gold', 'silver', 'bronze'].indexOf(u.badge));
  unlocks.sort((x, y) => rank(x) - rank(y));
  if (unlocks.length) listeners.forEach(fn => fn(unlocks));
}
