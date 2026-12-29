import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { generateId, getCloudUserId } from './storage';
import { Climb, CLIMB_TYPES, ClimbTypeId, EnvironmentId, HoldColorId, StyleId } from './theme';
import { isTrainingClimb } from './sessionHelpers';

// ─── Climb presets ───────────────────────────────────────────────────────────
// A preset is a saved, ordered list of climbs, hangs and lifts (e.g. a board or
// hangboard warmup). Loading
// one into a session adds its climbs as grey placeholders. A placeholder is NOT
// a climb: it never reaches stats, the feed, achievements or the climbs table.
// Logging it saves a normal climb and removes the placeholder.

export const PRESETS_KEY = 'coco_climb_presets';
export const SESSION_PENDING_KEY = 'coco_session_pending';

export interface PresetClimb {
  id: string;
  type: ClimbTypeId;
  environment: EnvironmentId;
  grade: string;
  gradeSystem: Climb['gradeSystem'];
  routeName?: string;
  boardName?: string;
  boardAngle?: number;
  holdColor?: HoldColorId;
  styles?: StyleId[];
  routine?: string; // hangboard/lift only; those have no grade ('')
}

export interface ClimbPreset {
  id: string;
  name: string;
  climbs: PresetClimb[];
  createdAt: string;
  updatedAt: string;
}

// A preset climb waiting to be logged in one session
export interface PendingPresetClimb extends PresetClimb {
  pendingId: string;
  presetId: string;
  presetName: string;
}

let _onPresetsRefresh: (() => void) | null = null;
export function setPresetsRefreshCallback(cb: (() => void) | null) { _onPresetsRefresh = cb; }

// ─── Presets ─────────────────────────────────────────────────────────────────

export async function getAllPresets(): Promise<ClimbPreset[]> {
  try {
    const raw = await AsyncStorage.getItem(PRESETS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function writePresets(presets: ClimbPreset[]) {
  await AsyncStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
  _onPresetsRefresh?.();
}

export async function savePreset(preset: ClimbPreset): Promise<void> {
  const stamped = { ...preset, updatedAt: new Date().toISOString() };
  const presets = await getAllPresets();
  const idx = presets.findIndex(p => p.id === stamped.id);
  if (idx >= 0) presets[idx] = stamped; else presets.unshift(stamped);
  await writePresets(presets);

  const userId = getCloudUserId();
  if (userId) syncPresetToCloud(stamped, userId).catch(() => {});
}

export async function deletePreset(id: string): Promise<void> {
  const presets = await getAllPresets();
  await writePresets(presets.filter(p => p.id !== id));
  if (getCloudUserId()) {
    supabase.from('climb_presets').delete().eq('id', id).then(() => {}, () => {});
  }
}

// The template for a preset climb, taken from a logged climb
export function presetClimbFromClimb(c: Climb): PresetClimb {
  return {
    id: generateId(),
    type: c.type,
    environment: c.environment,
    grade: c.grade,
    gradeSystem: c.gradeSystem,
    routeName: c.routeName,
    boardName: c.boardName,
    boardAngle: c.boardAngle,
    holdColor: c.holdColor,
    styles: c.styles?.length ? c.styles : undefined,
    routine: isTrainingClimb(c) ? c.routine : undefined,
  };
}

// What LogClimbModal fills in when a placeholder is tapped
export function prefillFromPending(p: PresetClimb): Partial<Climb> {
  return {
    type: p.type,
    environment: p.environment,
    grade: p.grade,
    gradeSystem: p.gradeSystem,
    routeName: p.routeName,
    boardName: p.boardName,
    boardAngle: p.boardAngle,
    holdColor: p.holdColor,
    styles: p.styles ?? [],
    routine: p.routine,
  };
}

const typeLabel = (type: ClimbTypeId) => CLIMB_TYPES.find(t => t.id === type)?.label ?? '';

// What the badge says: the grade, or "Hangboard" / "Lift"
export const presetBadge = (c: PresetClimb) => isTrainingClimb(c) ? typeLabel(c.type) : c.grade;

// "2 climbs", "1 hang", "3 climbs + 1 hang + 1 lift"
export function presetCount(climbs: PresetClimb[]): string {
  const part = (n: number, word: string) => n ? `${n} ${word}${n === 1 ? '' : 's'}` : '';
  const of = (type: ClimbTypeId) => climbs.filter(c => c.type === type).length;
  return [
    part(climbs.filter(c => !isTrainingClimb(c)).length, 'climb'),
    part(of('hangboard'), 'hang'),
    part(of('lift'), 'lift'),
  ].filter(Boolean).join(' + ') || '0 climbs';
}

// ─── Placeholders in a session ───────────────────────────────────────────────

async function readPending(): Promise<Record<string, PendingPresetClimb[]>> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_PENDING_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function getPendingForSession(sessionId: string): Promise<PendingPresetClimb[]> {
  return (await readPending())[sessionId] ?? [];
}

export async function addPresetToSession(sessionId: string, preset: ClimbPreset): Promise<void> {
  const all = await readPending();
  const added = preset.climbs.map(c => ({
    ...c, pendingId: generateId(), presetId: preset.id, presetName: preset.name,
  }));
  all[sessionId] = [...(all[sessionId] ?? []), ...added];
  await AsyncStorage.setItem(SESSION_PENDING_KEY, JSON.stringify(all));
}

export async function removePending(sessionId: string, pendingId: string): Promise<void> {
  const all = await readPending();
  const left = (all[sessionId] ?? []).filter(p => p.pendingId !== pendingId);
  if (left.length) all[sessionId] = left; else delete all[sessionId];
  await AsyncStorage.setItem(SESSION_PENDING_KEY, JSON.stringify(all));
}

// Placeholders only live while their session is active: drop every other
// session's (unlogged warmup climbs just disappear when the session ends).
export async function prunePending(activeSessionId: string | null): Promise<void> {
  const all = await readPending();
  const keys = Object.keys(all).filter(k => k !== activeSessionId);
  if (keys.length === 0) return;
  keys.forEach(k => delete all[k]);
  await AsyncStorage.setItem(SESSION_PENDING_KEY, JSON.stringify(all));
}

// ─── Cloud sync (table: climb_presets, see supabase_climb_presets.sql) ──────

function presetToRow(p: ClimbPreset, userId: string) {
  return {
    id: p.id,
    user_id: userId,
    name: p.name,
    climbs: p.climbs,
    created_at_local: p.createdAt,
    updated_at_local: p.updatedAt,
  };
}

function rowToPreset(row: any): ClimbPreset {
  return {
    id: row.id,
    name: row.name,
    climbs: row.climbs ?? [],
    createdAt: row.created_at_local,
    updatedAt: row.updated_at_local ?? row.created_at_local,
  };
}

export async function syncPresetToCloud(p: ClimbPreset, userId: string): Promise<void> {
  const { error } = await supabase.from('climb_presets').upsert(presetToRow(p, userId), { onConflict: 'id' });
  if (error) throw error;
}

// After login: union local and cloud by id, newest edit wins, then upload.
// Fails quietly if the climb_presets table hasn't been created yet.
export async function mergePresets(userId: string): Promise<void> {
  const { data, error } = await supabase.from('climb_presets').select('*').eq('user_id', userId);
  if (error || !data) return;
  const byId = new Map<string, ClimbPreset>();
  for (const p of await getAllPresets()) byId.set(p.id, p);
  for (const cloud of data.map(rowToPreset)) {
    const local = byId.get(cloud.id);
    if (!local || cloud.updatedAt > local.updatedAt) byId.set(cloud.id, cloud);
  }
  const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  await writePresets(merged);
  if (merged.length) {
    await supabase.from('climb_presets').upsert(merged.map(p => presetToRow(p, userId)), { onConflict: 'id' });
  }
}
