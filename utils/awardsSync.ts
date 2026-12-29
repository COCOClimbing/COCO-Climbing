// Keeps this user's rows in public.session_awards (supabase_session_awards.sql)
// in step with what their sessions earned, so the Activity feed can show a
// friend's awards without downloading their whole climb history.
//
// The phone works awards out from its full local history (utils/achievements.ts),
// compares them with what it last uploaded (kept in AsyncStorage), and writes
// only the difference. The first run — and the first run after
// AWARD_RULES_VERSION changes — rewrites everything, which also backfills past
// sessions. Runs after climb saves/deletes and after the login sync.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { getAllClimbs, getAllSessions, getCloudUserId, isInitialSyncSettled } from './storage';
import { computeAchievements, awardIdsBySession, AWARD_RULES_VERSION } from './achievements';

type AwardMap = Record<string, string[]>;
const CHUNK = 500;
const STALE = ['__stale__'];  // matches no real awards, so the row is rewritten or deleted

const snapshotKey = (uid: string) => `@coco_awards_synced_v${AWARD_RULES_VERSION}_${uid}`;
const same = (a?: string[], b?: string[]) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

let running: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

// Debounced: sending a project or deleting a session saves several climbs in a row
export function syncMyAwards(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    running = (running ?? Promise.resolve()).then(runSync).catch(() => {});
  }, 1500);
}

async function runSync() {
  const uid = getCloudUserId();
  if (!uid || !isInitialSyncSettled()) return;

  const [climbs, sessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
  const next: AwardMap = awardIdsBySession(computeAchievements(climbs, sessions));

  const raw = await AsyncStorage.getItem(snapshotKey(uid));
  let prev: AwardMap | null = raw ? JSON.parse(raw) : null;

  // No snapshot (first run, or rules changed): start from what's on the server
  if (!prev) {
    const { data, error } = await supabase.from('session_awards').select('session_id, awards').eq('user_id', uid);
    if (error) return;  // table missing or offline: try again next time
    prev = Object.fromEntries((data ?? []).map((r: any) => [r.session_id, STALE]));
  }

  const now = new Date().toISOString();
  const upserts = Object.entries(next)
    .filter(([sid, ids]) => !same(prev![sid], ids))
    .map(([sid, ids]) => ({ session_id: sid, user_id: uid, awards: ids, rules_version: AWARD_RULES_VERSION, updated_at: now }));
  const deletes = Object.keys(prev).filter(sid => !next[sid]);

  if (upserts.length === 0 && deletes.length === 0) {
    if (!raw) await AsyncStorage.setItem(snapshotKey(uid), JSON.stringify(next));
    return;
  }

  // Before writing, note which rows are about to change. A write can reach the
  // server and still look failed here (reply lost, app closed); without this
  // the phone wouldn't know the row exists and could never take it back.
  const pending: AwardMap = { ...prev };
  for (const u of upserts) pending[u.session_id] = STALE;
  for (const sid of deletes) pending[sid] = STALE;
  await AsyncStorage.setItem(snapshotKey(uid), JSON.stringify(pending));

  for (let i = 0; i < upserts.length; i += CHUNK) {
    const { error } = await supabase.from('session_awards').upsert(upserts.slice(i, i + CHUNK), { onConflict: 'session_id' });
    if (error) return;
  }
  for (let i = 0; i < deletes.length; i += CHUNK) {
    const { error } = await supabase.from('session_awards').delete().eq('user_id', uid).in('session_id', deletes.slice(i, i + CHUNK));
    if (error) return;
  }

  // Only after every write went through, so a failure retries the rest next time
  await AsyncStorage.setItem(snapshotKey(uid), JSON.stringify(next));
}
