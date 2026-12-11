// Lock-screen Live Activity for the active session (iOS 17+, prototype).
//
// The activity shows the session timer and climb count, and has buttons to
// step a grade, cycle a hold color and log Flash / Send / Attempt without
// unlocking. Those buttons run native App Intents that queue the climb in App
// Group storage; importPendingLockScreenClimbs() turns the queue into normal
// climbs (flagged needsDetails) the next time JS runs.
import { Platform } from 'react-native';
import { CocoLiveActivity, PendingLockScreenClimb, LiveActivityState, LiveActivityConfig } from '../modules/coco-live-activity';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import {
  CLIMB_TYPES, HOLD_COLORS, V_GRADES, YDS_GRADES, FONT_GRADES, FRENCH_GRADES, BRITISH_GRADES, Climb, Session,
} from './theme';
import {
  getAllClimbs, getAllSessions, getActiveSessionId, getLastClimbType, getLastGrade, getLastGradeSystem,
  saveLastGrade, getCloudUserId, getDeletedClimbIds, deleteClimb,
} from './storage';
import { isTrainingClimb } from './sessionHelpers';

const LADDERS: Record<string, readonly string[]> = {
  'v-scale': V_GRADES, yds: YDS_GRADES, font: FONT_GRADES, french: FRENCH_GRADES, british: BRITISH_GRADES,
};

// Lock-screen widget behavior and wording. Sent with every start/update, so
// changing these ships by OTA. The layout and set of buttons need an App Store build.
export const LIVE_ACTIVITY_CONFIG: LiveActivityConfig = {
  undoSeconds: 8,
  showFlash: true,
  showSameClimb: true,
  sameAfterAttempt: true,
  newAfterSend: true,
  changeResetsToNew: true,
  showColors: true,
  showTimer: false,
  labels: {
    flash: 'Flash',
    send: 'Send',
    attempt: 'Attempt',
    attemptSame: '+1 Attempt',
    newClimb: 'New climb',
    sameClimb: 'Same climb',
    undo: 'Undo',
    undone: 'Undone',
    logged: 'Logged',
    hint: 'Tap an outcome to log',
  },
};

// Master switch while the widget is being tested. Off in release builds (App
// Store and TestFlight): no lock-screen card and no Settings row. Dev builds
// keep it on. Set to true and push an OTA to runtime 1.1.7+ to launch it.
export const LOCK_SCREEN_WIDGET_LAUNCHED = false;
const widgetOn = LOCK_SCREEN_WIDGET_LAUNCHED || __DEV__;

function available() {
  return widgetOn && Platform.OS === 'ios' && !!CocoLiveActivity && CocoLiveActivity.isSupported();
}

// ─── "Lock Screen Controls" setting (per device, on by default) ──────────────

const ENABLED_KEY = 'pref_lock_screen_controls';
let enabled = true;
let enabledLoaded = false;
const enabledListeners = new Set<(v: boolean) => void>();

async function loadEnabled(): Promise<boolean> {
  if (enabledLoaded) return enabled;
  try {
    const raw = await AsyncStorage.getItem(ENABLED_KEY);
    enabled = raw === null ? true : raw === 'true';
  } catch {}
  enabledLoaded = true;
  return enabled;
}

// Whether this phone can show the widget at all (iOS 17+, Live Activities allowed)
export function lockScreenControlsSupported(): boolean {
  return available();
}

// Turning it off removes the card now; on brings it back for the active session
export async function setLockScreenControls(value: boolean): Promise<void> {
  enabled = value;
  enabledLoaded = true;
  enabledListeners.forEach(l => l(value));
  try { await AsyncStorage.setItem(ENABLED_KEY, String(value)); } catch {}
  await syncLiveActivity();
}

export function useLockScreenControls(): boolean {
  const [value, setValue] = useState(enabled);
  useEffect(() => {
    let alive = true;
    loadEnabled().then(v => { if (alive) setValue(v); });
    enabledListeners.add(setValue);
    return () => { alive = false; enabledListeners.delete(setValue); };
  }, []);
  return value;
}

function defaultSystem(type: string) {
  return type === 'boulder' || type === 'board' ? 'v-scale' : 'yds';
}

// The session's main type: its most-logged climb type, else the last type the
// climber logged, else boulder. Hangboard/lift have no grade, so never those.
async function mainType(climbs: Climb[]): Promise<string> {
  const counts = new Map<string, number>();
  for (const c of climbs) if (!isTrainingClimb(c)) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  let best: string | null = null;
  for (const [t, n] of counts) if (!best || n > counts.get(best)!) best = t;
  if (best) return best;
  const last = await getLastClimbType();
  return last && last !== 'hangboard' && last !== 'lift' ? last : 'boulder';
}

async function buildState(session: Session, climbs: Climb[]): Promise<LiveActivityState> {
  const type = await mainType(climbs);
  let system = (await getLastGradeSystem(type)) ?? defaultSystem(type);
  if (!LADDERS[system]) system = defaultSystem(type); // custom grades can't be stepped
  const grades = [...LADDERS[system]];
  // Start from the last grade used for this type (the log sheet's default too)
  const lastGrade = await getLastGrade(type);
  let gradeIndex = lastGrade ? grades.indexOf(lastGrade) : -1;
  if (gradeIndex < 0) gradeIndex = Math.min(5, grades.length - 1); // V3 / 5.10a
  const graded = climbs.filter(c => !isTrainingClimb(c));
  return {
    sessionId: session.id,
    climbCount: graded.length,
    sendCount: graded.filter(c => c.outcome === 'send' || c.outcome === 'flash').length,
    climbType: type,
    climbTypeLabel: CLIMB_TYPES.find(t => t.id === type)?.label ?? 'Climb',
    gradeSystem: system,
    grades,
    gradeIndex,
    config: LIVE_ACTIVITY_CONFIG,
  };
}

async function loadSession(id: string): Promise<{ session: Session; climbs: Climb[] } | null> {
  const [sessions, all] = await Promise.all([getAllSessions(), getAllClimbs()]);
  const session = sessions.find(s => s.id === id);
  if (!session) return null;
  return { session, climbs: all.filter(c => c.sessionId === id) };
}

// Shows (or refreshes) the activity for the given session.
export async function startLiveActivity(sessionId: string): Promise<void> {
  if (!available() || !(await loadEnabled())) return;
  try {
    const loaded = await loadSession(sessionId);
    if (!loaded) return;
    const { session, climbs } = loaded;
    const state = await buildState(session, climbs);
    await CocoLiveActivity!.start({
      sessionId,
      startedAtMs: new Date(session.startedAt).getTime() || Date.now(),
      indoor: session.environment !== 'outdoor',
      colorIds: HOLD_COLORS.map(c => c.id),
      colorLabels: HOLD_COLORS.map(c => c.label),
      colorHexes: HOLD_COLORS.map(c => c.hex),
    }, state);
  } catch (e) {
    console.warn('[liveActivity] start failed', e);
  }
}

// After a climb is saved/deleted in the app: refresh the count (and the grade
// ladder if the main type changed). Keeps the climber's lock-screen grade/color.
export async function refreshLiveActivity(sessionId: string): Promise<void> {
  if (!available() || !(await loadEnabled())) return;
  try {
    const loaded = await loadSession(sessionId);
    if (!loaded) return;
    await CocoLiveActivity!.update(await buildState(loaded.session, loaded.climbs));
  } catch (e) {
    console.warn('[liveActivity] update failed', e);
  }
}

export async function endLiveActivity(): Promise<void> {
  if (!available()) return;
  try { await CocoLiveActivity!.end(); } catch {}
}

// Makes the lock screen match the app: an activity for the active session, none otherwise.
export async function syncLiveActivity(): Promise<void> {
  if (!available()) return;
  const active = getActiveSessionId();
  if (active && (await loadEnabled())) await startLiveActivity(active);
  else if (CocoLiveActivity!.currentSessionId()) await endLiveActivity();
}

const CLIMBS_KEY = 'coco_climbs'; // KEYS.CLIMBS in storage.ts
const SESSIONS_KEY = 'coco_sessions'; // KEYS.SESSIONS

let importing: Promise<number> | null = null;

// Turns lock-screen climbs into normal climbs. Writes storage directly (not
// via saveClimb) so the session's lastClimbAt is the time the climb was
// logged, not the time the app was opened — this runs before the 1.5-hour
// idle check, so lock-screen climbs keep the session open. Returns how many
// were imported.
export function importPendingLockScreenClimbs(): Promise<number> {
  if (Platform.OS !== 'ios' || !CocoLiveActivity) return Promise.resolve(0);
  if (!importing) importing = doImport().finally(() => { importing = null; });
  return importing;
}

async function doImport(): Promise<number> {
  let pending: PendingLockScreenClimb[] = [];
  try { pending = JSON.parse(CocoLiveActivity!.getPendingClimbs()); } catch { return 0; }
  if (pending.length === 0) return 0;

  const [[, climbsRaw], [, sessionsRaw]] = await AsyncStorage.multiGet([CLIMBS_KEY, SESSIONS_KEY]);
  const climbs: Climb[] = climbsRaw ? JSON.parse(climbsRaw) : [];
  const sessions: Session[] = sessionsRaw ? JSON.parse(sessionsRaw) : [];
  const tombstones = await getDeletedClimbIds();

  const changed: Climb[] = [];
  const toDelete: string[] = [];
  let lastNew: Climb | null = null;
  for (const p of [...pending].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const idx = climbs.findIndex(c => c.id === p.id);
    if (p.deleted) {
      // Undone on the lock screen after the app had already imported it
      if (idx >= 0) toDelete.push(p.id);
      continue;
    }
    if (tombstones.has(p.id)) continue; // deleted in the app; don't bring it back
    const session = sessions.find(s => s.id === p.sessionId);
    if (!session) continue; // session deleted meanwhile; drop the climb
    const environment = session.environment ?? 'indoor';
    const holdColor = environment === 'indoor' ? (p.holdColor as Climb['holdColor']) : undefined;

    if (idx >= 0) {
      // More goes on the same climb ("Same climb"), or an undo of one. Grade and
      // color only change while the climber hasn't edited the climb in the app.
      const prev = climbs[idx];
      const updated: Climb = {
        ...prev,
        outcome: p.outcome,
        attempts: p.attempts,
        ...(prev.needsDetails ? { grade: p.grade, gradeSystem: p.gradeSystem as Climb['gradeSystem'], holdColor } : {}),
      };
      climbs[idx] = updated;
      changed.push(updated);
    } else {
      const climb: Climb = {
        id: p.id,
        date: p.loggedAt,
        sessionId: p.sessionId,
        type: p.type as Climb['type'],
        outcome: p.outcome,
        styles: [],
        environment,
        grade: p.grade,
        gradeSystem: p.gradeSystem as Climb['gradeSystem'],
        attempts: p.attempts || 1,
        holdColor,
        needsDetails: true,
      };
      climbs.unshift(climb);
      changed.push(climb);
      lastNew = climb;
    }
    if (!session.lastClimbAt || session.lastClimbAt < p.updatedAt) session.lastClimbAt = p.updatedAt;
  }

  if (changed.length > 0) {
    await AsyncStorage.multiSet([
      [CLIMBS_KEY, JSON.stringify(climbs)],
      [SESSIONS_KEY, JSON.stringify(sessions)],
    ]);
    if (lastNew) await saveLastGrade(lastNew.type, lastNew.grade);
  }
  // Same delete path as the app's own (tombstone + cloud)
  for (const id of toDelete) await deleteClimb(id);
  CocoLiveActivity!.removePendingClimbs(pending.map(p => `${p.id}:${p.rev}`));

  // Same cloud path as any other climb
  const userId = getCloudUserId();
  if (userId && changed.length > 0) {
    import('./cloudSync').then(async ({ syncClimbToCloud }) => {
      for (const c of changed) await syncClimbToCloud(c, userId).catch(() => {});
    });
  }
  return changed.length + toDelete.length;
}

// While JS is running, import lock-screen climbs as soon as they're logged.
export function subscribeToLockScreenLogs(onImported: () => void): () => void {
  if (Platform.OS !== 'ios' || !CocoLiveActivity) return () => {};
  const sub = CocoLiveActivity.addListener('onChange', () => {
    importPendingLockScreenClimbs().then(n => { if (n > 0) onImported(); });
  });
  return () => sub.remove();
}
