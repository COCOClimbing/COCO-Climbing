import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabase';
import { getAllClimbs, getAllSessions, getAllNamedProjects, bulkSaveClimbs, bulkSaveSessions, bulkSaveNamedProjects, NamedProject, triggerClimbsRefresh, triggerFeedRefresh, getDeletedClimbIds, getDeletedSessionIds, getPendingDeletes, removePendingDelete } from './storage';
import { listMediaKeys, deleteMedia, compressAndUpload, uploadExt } from './mediaUpload';
import { healMediaPaths } from './localMedia';
import { createMediaRetryScheduler, hasPendingLocalMedia, uploadedMedia, clipUploadPath, mergeCloudMedia } from './mediaRetry';

const SUPABASE_STORAGE_HOST = 'oexaqytotrxqbxmzqabu.supabase.co/storage';
const R2_MIGRATION_FLAG = 'coco_r2_migration_v3';
// Was the r2.dev address until 2026-11-24; old links saved with it still work.
const R2_PUBLIC_BASE_URL = 'https://media.cococlimbing.com';

// The storage key of one of our uploaded files, from its public link — or null
// if the link isn't one of ours. Keys look like "<user id>/<file>", e.g.
// "<uuid>/session_abc_0.jpg". Read from the link's path, not its domain:
// media is on r2.dev today and will move to COCO's own domain, and a cleanup
// that only recognised the r2.dev address would treat files on the new domain
// as unused and DELETE them. This keeps working for any domain we serve from.
const MEDIA_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+$/i;
export function mediaKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/^https?:\/\/[^/?#]+\/([^?#]+)/i);
  if (!m) return null;
  let key = m[1];
  try { key = decodeURIComponent(key); } catch { /* keep as-is */ }
  return MEDIA_KEY_RE.test(key) ? key : null;
}
const R2_ORPHAN_RECOVERY_FLAG = 'coco_r2_recovery_v1';

// Returns true if a URL points to deleted Supabase Storage (bucket was wiped)
export function isDeadMediaUrl(url: string): boolean {
  return url.includes(SUPABASE_STORAGE_HOST);
}

// Photos moved from Cloudflare's rate-limited, uncached r2.dev address to
// COCO's own domain on 2026-11-24 (same files, same paths). Links saved on
// the phone still say r2.dev; this rewrites them once, before sync uploads
// them, so the phone doesn't put the old address back in the database.
const OLD_MEDIA_HOST = 'https://pub-e8f4259d0a3b483390deba3d351353b6.r2.dev/';
const MEDIA_HOST_MIGRATION_FLAG = 'coco_media_host_v1';
export function toCurrentMediaHost(uri: string): string;
export function toCurrentMediaHost(uri: string | undefined): string | undefined;
export function toCurrentMediaHost(uri: string | undefined): string | undefined {
  return uri && uri.startsWith(OLD_MEDIA_HOST) ? `${R2_PUBLIC_BASE_URL}/${uri.slice(OLD_MEDIA_HOST.length)}` : uri;
}
export async function migrateLocalMediaHost(): Promise<void> {
  if (await AsyncStorage.getItem(MEDIA_HOST_MIGRATION_FLAG)) return;
  const [climbs, sessions, projects] = await Promise.all([getAllClimbs(), getAllSessions(), getAllNamedProjects()]);
  const hasOld = (x: { mediaUri?: string; mediaUris?: string[] }) =>
    !!x.mediaUri?.startsWith(OLD_MEDIA_HOST) || !!x.mediaUris?.some(u => u.startsWith(OLD_MEDIA_HOST));
  const fix = <T extends { mediaUri?: string; mediaUris?: string[] }>(x: T): T =>
    hasOld(x) ? { ...x, mediaUri: toCurrentMediaHost(x.mediaUri), mediaUris: x.mediaUris?.map(u => toCurrentMediaHost(u)) } : x;
  const work: Promise<unknown>[] = [];
  if (climbs.some(hasOld)) work.push(bulkSaveClimbs(climbs.map(fix)));
  if (sessions.some(hasOld)) work.push(bulkSaveSessions(sessions.map(fix)));
  if (projects.some(hasOld)) work.push(bulkSaveNamedProjects(projects.map(fix)));
  await Promise.all(work);
  await AsyncStorage.setItem(MEDIA_HOST_MIGRATION_FLAG, '1');
}

export async function migrateLocalMediaUrls(): Promise<boolean> {
  const done = await AsyncStorage.getItem(R2_MIGRATION_FLAG);
  if (done) return false;

  const [climbs, sessions] = await Promise.all([getAllClimbs(), getAllSessions()]);

  const migratedClimbs = climbs.map(c => {
    const uris = c.mediaUris ?? (c.mediaUri ? [c.mediaUri] : []);
    const liveUris = uris.filter(u => !isDeadMediaUrl(u));
    if (liveUris.length === uris.length) return c;
    return { ...c, mediaUris: liveUris.length > 0 ? liveUris : undefined, mediaUri: liveUris[0] };
  });

  const migratedSessions = sessions.map(s => {
    const uris = s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []);
    const liveUris = uris.filter(u => !isDeadMediaUrl(u));
    if (liveUris.length === uris.length) return s;
    return { ...s, mediaUris: liveUris.length > 0 ? liveUris : undefined, mediaUri: liveUris[0] };
  });

  await Promise.all([
    bulkSaveClimbs(migratedClimbs),
    bulkSaveSessions(migratedSessions),
  ]);

  await AsyncStorage.setItem(R2_MIGRATION_FLAG, '1');
  triggerClimbsRefresh();
  triggerFeedRefresh();
  return true;
}
import { Climb, Session } from './theme';

// ─── Upload all local data to Supabase ───────────────────────────────────────
export async function uploadAllLocalData(userId: string): Promise<void> {
  const [climbs, sessions, projects] = await Promise.all([
    getAllClimbs(),
    getAllSessions(),
    getAllNamedProjects(),
  ]);

  if (sessions.length > 0) {
    const rows = sessions.map(s => {
      const { uris, types } = uploadedMedia(s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []), s.mediaTypes, s.mediaType ?? 'photo');
      // Omit media_uris entirely when local has none — undefined is stripped from
      // JSON, so the DB's existing R2 URL is preserved rather than overwritten with null.
      return {
        id: s.id,
        user_id: userId,
        date: s.date,
        environment: s.environment,
        location: s.location ?? null,
        notes: s.notes ?? null,
        title: s.title ?? null,
        friends: s.friends ?? null,
        ...(uris.length > 0 ? { media_uris: uris, media_types: types } : {}),
        started_at: s.startedAt ?? null,
        ended_at: s.endedAt ?? null,
      };
    });
    const { error: sessErr } = await supabase.from('sessions').upsert(rows, { onConflict: 'id' });
    if (sessErr) console.warn('[uploadAllLocalData] sessions upsert failed:', sessErr.message, sessErr.code);
  }

  if (climbs.length > 0) {
    const rows = climbs.map(c => {
      const { uris: httpUris, types: httpTypes } = uploadedMedia(c.mediaUris ?? (c.mediaUri ? [c.mediaUri] : []), c.mediaTypes, c.mediaType ?? 'photo');
      const base = climbToRow(c, userId);
      if (httpUris.length > 0) {
        // Sync the http URIs explicitly
        return { ...base, media_uris: httpUris, media_uri: httpUris[0], media_types: httpTypes, media_type: httpTypes[0] };
      }
      // No http media locally: omit media fields so the DB's existing R2 URL is preserved.
      const { media_uris, media_uri, media_type, media_types, ...rest } = base;
      return rest;
    });
    const { error: climbErr } = await supabase.from('climbs').upsert(rows, { onConflict: 'id' });
    if (climbErr) console.warn('[uploadAllLocalData] climbs upsert failed:', climbErr.message, climbErr.code);
  }

  if (projects.length > 0) {
    await upsertProjectRows(projects.map(p => projectToRow(p, userId)));
  }
}

// ─── Pull all cloud data and overwrite local ──────────────────────────────────
export async function pullCloudData(userId: string): Promise<void> {
  const [sessionsRes, climbsRes, projectsRes] = await Promise.all([
    supabase.from('sessions').select('*').eq('user_id', userId),
    supabase.from('climbs').select('*').eq('user_id', userId),
    supabase.from('projects').select('*').eq('user_id', userId),
  ]);

  if (sessionsRes.data) {
    await bulkSaveSessions(sessionsRes.data.map(rowToSession));
  }

  if (climbsRes.data) {
    await bulkSaveClimbs(climbsRes.data.map(rowToClimb));
  }

  if (projectsRes.data) {
    await bulkSaveNamedProjects(projectsRes.data.map(rowToProject));
  }
}

// ─── Merge local + cloud by ID union (no data loss) ──────────────────────────
// Records with the same ID are the same record (IDs are device-generated UUIDs).
// Records only on one side are copied to the other. Nothing is ever deleted.
export async function mergeData(userId: string): Promise<void> {
  const [localClimbs, localSessions, localProjects] = await Promise.all([
    getAllClimbs(),
    getAllSessions(),
    getAllNamedProjects(),
  ]);

  const [sessionsRes, climbsRes, projectsRes] = await Promise.all([
    supabase.from('sessions').select('*').eq('user_id', userId),
    supabase.from('climbs').select('*').eq('user_id', userId),
    supabase.from('projects').select('*').eq('user_id', userId),
  ]);

  const cloudSessions = sessionsRes.data ?? [];
  const cloudClimbs   = climbsRes.data   ?? [];
  const cloudProjects = projectsRes.data ?? [];

  // Remove local climbs whose session was deleted (orphans from prior bug)
  const localSessionIds = new Set(localSessions.map(s => s.id));
  const cleanedLocalClimbs = localClimbs.filter(c => !c.sessionId || localSessionIds.has(c.sessionId));
  if (cleanedLocalClimbs.length < localClimbs.length) {
    await AsyncStorage.setItem('coco_climbs', JSON.stringify(cleanedLocalClimbs));
  }

  const localClimbIds   = new Set(cleanedLocalClimbs.map(c => c.id));
  const localProjectIds = new Set(localProjects.map(p => p.id));

  // Load tombstones so locally-deleted records aren't re-imported from cloud
  const [deletedClimbIds, deletedSessionIds] = await Promise.all([
    getDeletedClimbIds(),
    getDeletedSessionIds(),
  ]);

  // Records that exist in cloud but not locally — pull them in (skip tombstoned)
  const newSessions = cloudSessions.filter(r => !localSessionIds.has(r.id) && !deletedSessionIds.has(r.id)).map(rowToSession);
  const newClimbs   = cloudClimbs.filter(r => !localClimbIds.has(r.id) && !deletedClimbIds.has(r.id)).map(rowToClimb);
  const newProjects = cloudProjects.filter(r => !localProjectIds.has(r.id)).map(rowToProject);

  // For records that exist in both, take uploaded media from the DB when local
  // has none: after migrateLocalMediaUrls stripped dead Supabase URLs, or when
  // local only has file:// paths (iOS cleared a file before its upload, or a
  // clip is still uploading). See mergeCloudMedia: links the user removed are
  // skipped and clips still uploading from this phone are kept.
  const cloudSessionById = new Map(cloudSessions.map(r => [r.id, r]));
  const cloudClimbById   = new Map(cloudClimbs.map(r => [r.id, r]));
  const removedMedia = await getRemovedMedia();

  async function withCloudMedia<T extends { id: string; mediaUris?: string[]; mediaUri?: string; mediaTypes?: ('photo' | 'video')[]; mediaType?: 'photo' | 'video' }>(
    rec: T, cloud: any,
  ): Promise<T | null> {
    if (!cloud?.media_uris?.length) return null;
    const localUris = rec.mediaUris ?? (rec.mediaUri ? [rec.mediaUri] : []);
    if (localUris.some(u => u.startsWith('http'))) return null;
    const exists = new Set<string>();
    for (const u of localUris) {
      const info = await FileSystem.getInfoAsync(u).catch(() => ({ exists: false }));
      if (info.exists) exists.add(u);
    }
    const merged = mergeCloudMedia(
      { uris: localUris, types: localUris.map((_, i) => rec.mediaTypes?.[i] ?? rec.mediaType) },
      { uris: cloud.media_uris as string[], types: (cloud.media_types ?? []) as ('photo' | 'video')[] },
      { removed: removedMedia, isLive: u => !isDeadMediaUrl(u), localExists: u => exists.has(u) },
    );
    if (!merged) return null;
    return { ...rec, mediaUris: merged.uris, mediaTypes: merged.types, mediaUri: merged.uris[0], mediaType: merged.types[0] };
  }

  let sessionsMediaChanged = 0;
  const mergedSessions: Session[] = [];
  for (const s of localSessions) {
    const m = await withCloudMedia(s, cloudSessionById.get(s.id));
    if (m) sessionsMediaChanged++;
    mergedSessions.push(m ?? s);
  }
  let climbsMediaChanged = 0;
  const mergedClimbs: Climb[] = [];
  for (const c of cleanedLocalClimbs) {
    const m = await withCloudMedia(c, cloudClimbById.get(c.id));
    if (m) climbsMediaChanged++;
    mergedClimbs.push(m ?? c);
  }
  const allSessions = [...mergedSessions, ...newSessions];
  const allClimbs   = [...mergedClimbs,   ...newClimbs];

  if (newSessions.length > 0 || sessionsMediaChanged > 0) await bulkSaveSessions(allSessions);
  if (newClimbs.length > 0 || climbsMediaChanged > 0) await bulkSaveClimbs(allClimbs);
  if (newProjects.length > 0) await bulkSaveNamedProjects([...localProjects, ...newProjects]);

  // If new cloud data was pulled into local storage, reload the activity feed
  if (newSessions.length > 0 || newClimbs.length > 0 || sessionsMediaChanged > 0 || climbsMediaChanged > 0) triggerFeedRefresh();

  // Upload everything local to cloud (covers records only on device)
  await uploadAllLocalData(userId);
}

// ─── Single-item sync (called after each save) ───────────────────────────────
export async function syncClimbToCloud(climb: Climb, userId: string): Promise<void> {
  const uris = climb.mediaUris ?? (climb.mediaUri ? [climb.mediaUri] : []);
  const hasLocalMedia = uris.some(u => !u.startsWith('http'));

  if (hasLocalMedia) {
    // Upload local photos to Storage first, then sync the updated climb
    await uploadClimbMedia(climb, userId);
    return;
  }

  // Retry up to 3 times with backoff in case the parent session sync hasn't
  // completed yet — the session_id FK constraint will reject the climb insert
  // if the session row doesn't exist in Supabase yet (race condition).
  const row = climbToRow(climb, userId);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, attempt * 1000));
    const { error } = await supabase.from('climbs').upsert(row, { onConflict: 'id' });
    if (!error || (error as any).code !== '23503') return;
  }
}

// Media edits found by an upload pass, per climb id: local uri → uploaded URL, and
// local uris whose files are gone.
type MediaPatch = { uploaded: Map<string, string>; dropped: Set<string> };

// Apply media patches to the *current* stored climbs, touching only media fields.
// Uploads take seconds; the climb may have been edited meanwhile (routine, notes…),
// and writing back the snapshot taken before the upload silently undid those edits.
// Climbs deleted during the upload are skipped rather than resurrected.
async function applyClimbMediaPatches(patches: Map<string, MediaPatch>): Promise<Climb[]> {
  const latest = await getAllClimbs();
  const patched: Climb[] = [];
  for (const c of latest) {
    const p = patches.get(c.id);
    if (!p) continue;
    const uris = c.mediaUris ?? (c.mediaUri ? [c.mediaUri] : []);
    const types = c.mediaTypes ?? (c.mediaType ? [c.mediaType] : uris.map(() => 'photo' as const));
    const newUris: string[] = [];
    const newTypes: ('photo' | 'video')[] = [];
    uris.forEach((uri, i) => {
      if (p.dropped.has(uri)) return;
      newUris.push(p.uploaded.get(uri) ?? uri);
      newTypes.push(types[i] ?? 'photo');
    });
    const updated: Climb = {
      ...c,
      mediaUris: newUris.length ? newUris : undefined,
      mediaTypes: newUris.length ? newTypes : undefined,
      mediaUri: newUris[0],
      mediaType: newTypes[0],
    };
    patched.push(updated);
  }
  if (patched.length > 0) await bulkSaveClimbs(patched);
  return patched;
}

async function uploadClimbMedia(climb: Climb, userId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    await supabase.from('climbs').upsert(climbToRow(climb, userId), { onConflict: 'id' });
    return;
  }

  const uris = climb.mediaUris ?? (climb.mediaUri ? [climb.mediaUri] : []);
  const types = climb.mediaTypes ?? (climb.mediaType ? [climb.mediaType] : uris.map(() => 'photo' as const));
  const uploaded = new Map<string, string>();

  for (let i = 0; i < uris.length; i++) {
    const uri = uris[i];
    const type: 'photo' | 'video' = types[i] ?? 'photo';
    if (uri.startsWith('http')) continue;
    try {
      const ext = type === 'video' ? 'mp4' : 'jpg';
      const path = clipUploadPath(userId, climb.id, uri, ext);
      uploaded.set(uri, await compressAndUpload(uri, type, path, session.access_token));
    } catch {
      // Keep the local uri and try again shortly (and on the next foreground)
      scheduleMediaRetry(userId);
    }
  }

  // Sync whatever is stored now (with the new URLs), not the pre-upload snapshot
  const latest = uploaded.size > 0
    ? (await applyClimbMediaPatches(new Map([[climb.id, { uploaded, dropped: new Set<string>() }]])))[0]
    : (await getAllClimbs()).find(c => c.id === climb.id);
  if (!latest) return; // deleted while uploading

  await supabase.from('climbs').upsert(climbToRow(latest, userId), { onConflict: 'id' });
}

// Links the user removed (or that were deleted from R2 for another reason), so
// the launch merge never brings them back from a database row that still lists
// them. Newest last, capped: a row is cleaned up at its next sync anyway.
const REMOVED_MEDIA_KEY = 'coco_removed_media_v1';
const REMOVED_MEDIA_MAX = 500;

export async function getRemovedMedia(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(REMOVED_MEDIA_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : []);
  } catch {
    return new Set();
  }
}

async function rememberRemovedMedia(urls: string[]): Promise<void> {
  if (!urls.length) return;
  const known = await getRemovedMedia();
  urls.forEach(u => { known.delete(u); known.add(u); });
  const list = [...known].slice(-REMOVED_MEDIA_MAX);
  try { await AsyncStorage.setItem(REMOVED_MEDIA_KEY, JSON.stringify(list)); } catch {}
}

// A row's DB media minus removed links, ready to upsert; null if nothing to drop
async function dbMediaWithoutRemoved(
  table: 'sessions' | 'climbs',
  id: string,
): Promise<{ media_uris: string[] | null; media_types: string[] | null } | null> {
  const removed = await getRemovedMedia();
  if (removed.size === 0) return null;
  const { data } = await supabase.from(table).select('media_uris, media_types').eq('id', id).maybeSingle();
  const uris: string[] = data?.media_uris ?? [];
  if (!uris.some(u => removed.has(u))) return null;
  const types: string[] = data?.media_types ?? [];
  const keep = uris.map((u, i) => ({ u, t: types[i] ?? 'photo' })).filter(x => !removed.has(x.u));
  return keep.length
    ? { media_uris: keep.map(x => x.u), media_types: keep.map(x => x.t) }
    : { media_uris: null, media_types: null };
}

export async function deleteR2MediaUrls(urls: string[]): Promise<void> {
  const httpUrls = urls.filter(u => u.startsWith('http'));
  if (!httpUrls.length) return;
  await rememberRemovedMedia(httpUrls);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const keys = httpUrls.map(mediaKeyFromUrl).filter((k): k is string => !!k);
  await Promise.all(keys.map(k => deleteMedia(k, session.access_token).catch(() => {})));
}

export async function deleteClimbFromCloud(id: string): Promise<void> {
  // Photos are NOT deleted here: they stay in R2 as long as the soft-deleted
  // row does, so a restore within the 30-day window gets them back. Once
  // purge_soft_deleted_records() removes the row, cleanupOrphanedR2Media
  // sees them as unreferenced and deletes them.
  // Soft delete via RPC (see supabase_soft_delete_via_rpc.sql): every SELECT
  // policy on climbs requires deleted_at IS NULL, and Postgres re-checks that
  // same combined policy against the row an UPDATE produces — so a plain
  // client-side `.update({ deleted_at })` can never succeed, since the
  // resulting row can never satisfy deleted_at IS NULL. The RPC runs as
  // SECURITY DEFINER to bypass that recheck, while still scoping the update
  // to auth.uid() internally.
  const { error } = await supabase.rpc('soft_delete_climb', { p_climb_id: id });
  if (error) throw error;
}

export async function syncSessionToCloud(sessionArg: Session, userId: string): Promise<void> {
  let session = sessionArg;
  const uris = session.mediaUris ?? (session.mediaUri ? [session.mediaUri] : []);
  const hasLocalMedia = uris.some(u => !u.startsWith('http'));

  let mediaUris = uris;
  let mediaTypes = session.mediaTypes ?? (session.mediaType ? [session.mediaType] : uris.map(() => 'photo' as const));

  if (hasLocalMedia) {
    const { data: { session: authSession } } = await supabase.auth.getSession();
    if (authSession) {
      const uploaded = new Map<string, string>();
      for (let i = 0; i < uris.length; i++) {
        const uri = uris[i];
        const type: 'photo' | 'video' = mediaTypes[i] ?? 'photo';
        if (uri.startsWith('http')) continue;
        try {
          const ext = type === 'video' ? 'mp4' : 'jpg';
          const path = clipUploadPath(userId, `session_${session.id}`, uri, ext);
          uploaded.set(uri, await compressAndUpload(uri, type, path, authSession.access_token));
        } catch {
          // Keep the local uri and try again shortly (and on the next foreground)
          scheduleMediaRetry(userId);
        }
      }
      if (uploaded.size > 0) {
        // Patch the session as stored *now* (media only) — writing back the copy
        // taken before the upload would undo title/notes/location edits made
        // while it ran. Then sync that fresh copy.
        const { getAllSessions } = await import('./storage');
        const fresh = (await getAllSessions()).find(s => s.id === session.id);
        if (!fresh) return; // deleted while uploading
        const freshUris = fresh.mediaUris ?? (fresh.mediaUri ? [fresh.mediaUri] : []);
        mediaUris = freshUris.map(u => uploaded.get(u) ?? u);
        mediaTypes = freshUris.map((_, i) => fresh.mediaTypes?.[i] ?? fresh.mediaType ?? 'photo');
        session = { ...fresh, mediaUris, mediaTypes, mediaUri: mediaUris[0], mediaType: mediaTypes[0] };
        await bulkSaveSessions([session]);
        triggerFeedRefresh();
      }
    }
  }

  const finalUris = mediaUris.filter(u => u.startsWith('http'));
  // uris.length === 0 means the session has NO media at all (explicitly cleared).
  // uris.length > 0 but finalUris.length === 0 means upload failed (file:// pending) —
  // in that case, omit media_uris so the existing DB value (R2 URL) is preserved.
  const explicitlyNoMedia = uris.length === 0;
  // Everything left is still uploading, so the DB keeps its list, but not the
  // links the user removed: the launch merge and friends' feeds read them back.
  const pendingCleanup = finalUris.length === 0 && !explicitlyNoMedia
    ? await dbMediaWithoutRemoved('sessions', session.id)
    : null;
  await supabase.from('sessions').upsert({
    id: session.id,
    user_id: userId,
    date: session.date,
    environment: session.environment,
    location: session.location ?? null,
    notes: session.notes ?? null,
    title: session.title ?? null,
    friends: session.friends ?? null,
    ...(finalUris.length > 0
      ? { media_uris: finalUris, media_types: mediaTypes.filter((_, i) => mediaUris[i]?.startsWith('http')) }
      : explicitlyNoMedia
      ? { media_uris: null, media_types: null }
      : pendingCleanup ?? {}),
    started_at: session.startedAt ?? null,
    ended_at: session.endedAt ?? null,
    // Only sent once the climbs have been rearranged, so sessions keep syncing
    // even before supabase_session_climb_order.sql has been run.
    ...(session.climbOrder?.length ? { climb_order: session.climbOrder } : {}),
  }, { onConflict: 'id' });

  // Notify newly tagged friends only after session has ended
  if (session.friends?.length && session.endedAt) {
    import('./notifications').then(({ sendTagNotificationsIfNeeded }) =>
      sendTagNotificationsIfNeeded(session.id, session.friends!, userId).catch(() => {})
    );
  }
}

export async function deleteSessionFromCloud(id: string): Promise<void> {
  // Photos are NOT deleted here: they stay in R2 as long as the soft-deleted
  // session does, so a restore within the 30-day window gets them back. Once
  // purge_soft_deleted_records() removes the row, cleanupOrphanedR2Media
  // sees them as unreferenced and deletes them.
  // Soft delete via RPC — see deleteClimbFromCloud for why a plain
  // client-side UPDATE of deleted_at can never pass RLS.
  const { error } = await supabase.rpc('soft_delete_session', { p_session_id: id });
  if (error) throw error;
}

function mediaColumns(p: NamedProject) {
  const uris = p.mediaUris ?? [];
  const keep = uris.map((u, i) => ({ u, t: p.mediaTypes?.[i] ?? 'photo' })).filter(x => x.u.startsWith('http'));
  if (keep.length === 0 && uris.length === 0) return {};
  return { media_uris: keep.map(x => x.u), media_types: keep.map(x => x.t) };
}

function projectToRow(p: NamedProject, userId: string) {
  return {
    id: p.id,
    user_id: userId,
    name: p.name,
    grade: p.grade,
    type: p.type,
    styles: p.styles ?? [],
    created_at_local: p.createdAt,
    notes: p.notes ?? null,
    location: p.location ?? null,
    // Only sent when set (see supabase_project_hold_color.sql / _environment.sql / _media.sql)
    ...(p.holdColor ? { hold_color: p.holdColor } : {}),
    ...(p.environment ? { environment: p.environment } : {}),
    // Only uploaded photos go to the cloud; local files are still uploading
    ...mediaColumns(p),
  };
}

// If a newer column (hold_color, environment) isn't in the database yet, the
// upsert fails; retry without them so the project itself still syncs.
async function upsertProjectRows(rows: Record<string, any>[]): Promise<void> {
  const { error } = await supabase.from('projects').upsert(rows, { onConflict: 'id' });
  if (error) {
    const stripped = rows.map(({ hold_color, environment, media_uris, media_types, notes, location, ...rest }) => rest);
    await supabase.from('projects').upsert(stripped, { onConflict: 'id' });
  }
}

export async function syncProjectToCloud(projectArg: NamedProject, userId: string): Promise<void> {
  let project = projectArg;
  const uris = project.mediaUris ?? [];
  if (uris.some(u => !u.startsWith('http'))) {
    const { data: { session: authSession } } = await supabase.auth.getSession();
    if (authSession) {
      const uploaded = new Map<string, string>();
      for (let i = 0; i < uris.length; i++) {
        const uri = uris[i];
        if (uri.startsWith('http')) continue;
        const type: 'photo' | 'video' = project.mediaTypes?.[i] ?? 'photo';
        try {
          const path = `${userId}/project_${project.id}_${Date.now()}_${i}.${uploadExt(type)}`;
          // Don't let a stalled upload hang forever; the next sync tries again
          const url = await Promise.race([
            compressAndUpload(uri, type, path, authSession.access_token),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error('upload timed out')), 60000)),
          ]);
          uploaded.set(uri, url);
        } catch { /* keep the local file for the next attempt */ }
      }
      if (uploaded.size > 0) {
        // Patch the project as stored now (photos only), so edits made while
        // uploading aren't undone, then sync that fresh copy
        const fresh = (await getAllNamedProjects()).find(p => p.id === project.id);
        if (!fresh) return; // deleted while uploading
        const mediaUris = (fresh.mediaUris ?? []).map(u => uploaded.get(u) ?? u);
        project = { ...fresh, mediaUris };
        const { saveNamedProjectLocal } = await import('./storage');
        await saveNamedProjectLocal(project);
      }
    }
  }
  await upsertProjectRows([projectToRow(project, userId)]);
}

export async function deleteProjectFromCloud(id: string): Promise<void> {
  await supabase.from('projects').delete().eq('id', id);
}

export async function getCloudProfile(userId: string): Promise<{ name: string; avatar_url: string | null; username?: string | null; hometown?: string | null; onboarded?: boolean } | null> {
  const { data } = await supabase.from('profiles').select('name, avatar_url, username, hometown, onboarded').eq('id', userId).single();
  return data ?? null;
}

export async function upsertProfile(userId: string, name: string, avatarUrl?: string, username?: string, hometown?: string, bio?: string, isPrivate?: boolean, onboarded?: boolean): Promise<void> {
  const { error } = await supabase.from('profiles').upsert({
    id: userId,
    name,
    avatar_url: avatarUrl ?? null,
    ...(username ? { username } : {}),
    ...(hometown !== undefined ? { hometown: hometown || null } : {}),
    ...(bio !== undefined ? { bio: bio || null } : {}),
    ...(isPrivate !== undefined ? { is_private: isPrivate } : {}),
    ...(onboarded !== undefined ? { onboarded } : {}),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function climbToRow(c: Climb, userId: string) {
  return {
    id: c.id,
    user_id: userId,
    session_id: c.sessionId,
    date: c.date,
    type: c.type,
    outcome: c.outcome,
    styles: c.styles,
    environment: c.environment,
    grade: c.grade,
    grade_system: c.gradeSystem,
    route_name: c.routeName ?? null,
    // Only sent when set, so climbs without a hold color keep syncing even
    // if the hold_color column hasn't been added to the database yet.
    ...(c.holdColor ? { hold_color: c.holdColor } : {}),
    // Board fields: same rule, so only Board climbs need supabase_board_fields.sql
    ...(c.boardName ? { board_name: c.boardName } : {}),
    ...(c.boardAngle != null ? { board_angle: c.boardAngle } : {}),
    location: c.location ?? null,
    notes: c.notes ?? null,
    // Always sent so clearing a routine also clears it in the cloud. Requires
    // the routine column (supabase_climb_routine.sql) before this ships.
    routine: c.routine ?? null,
    attempts: c.attempts ?? 1,
    project_id: c.projectId ?? null,
    project_name: c.projectName ?? null,
    media_uri: c.mediaUri ?? null,
    media_type: c.mediaType ?? null,
    media_uris: c.mediaUris ?? null,
    media_types: c.mediaTypes ?? null,
  };
}

export function rowToSession(row: any): Session {
  return {
    id: row.id,
    date: row.date,
    environment: row.environment,
    location: row.location ?? undefined,
    notes: row.notes ?? undefined,
    title: row.title ?? undefined,
    startedAt: row.started_at ?? undefined,
    endedAt: row.ended_at ?? undefined,
    lastClimbAt: row.last_climb_at ?? undefined,
    climbOrder: row.climb_order ?? undefined,
    friends: row.friends ?? undefined,
    mediaUris: row.media_uris ?? undefined,
    mediaTypes: row.media_types ?? undefined,
    mediaUri: row.media_uris?.[0] ?? undefined,
    mediaType: row.media_types?.[0] ?? undefined,
  };
}

function rowToProject(row: any): NamedProject {
  return {
    id: row.id,
    name: row.name,
    grade: row.grade,
    type: row.type,
    styles: row.styles ?? [],
    holdColor: row.hold_color ?? undefined,
    environment: row.environment ?? undefined,
    notes: row.notes ?? undefined,
    location: row.location ?? undefined,
    mediaUris: row.media_uris ?? undefined,
    mediaTypes: row.media_types ?? undefined,
    createdAt: row.created_at_local,
  };
}

export function rowToClimb(row: any): Climb {
  return {
    id: row.id,
    date: row.date,
    sessionId: row.session_id,
    type: row.type,
    outcome: row.outcome,
    styles: row.styles ?? [],
    environment: row.environment,
    grade: row.grade,
    gradeSystem: row.grade_system,
    routeName: row.route_name ?? undefined,
    holdColor: row.hold_color ?? undefined,
    boardName: row.board_name ?? undefined,
    boardAngle: row.board_angle ?? undefined,
    location: row.location ?? undefined,
    notes: row.notes ?? undefined,
    routine: row.routine ?? undefined,
    attempts: row.attempts ?? 1,
    projectId: row.project_id ?? undefined,
    projectName: row.project_name ?? undefined,
    mediaUri: row.media_uri ?? undefined,
    mediaType: row.media_type ?? undefined,
    mediaUris: row.media_uris ?? undefined,
    mediaTypes: row.media_types ?? undefined,
  };
}

// Saves local media paths rebased onto the current Documents folder (see
// utils/localMedia), so the rest of the app and later raw reads see them too.
// Reads already heal them; this makes it stick.
async function saveHealedMediaPaths(): Promise<void> {
  try {
    const [[, climbsRaw], [, sessionsRaw]] = await AsyncStorage.multiGet(['coco_climbs', 'coco_sessions']);
    const writes: [string, string][] = [];
    for (const [key, raw] of [['coco_climbs', climbsRaw], ['coco_sessions', sessionsRaw]] as const) {
      if (!raw) continue;
      const items = JSON.parse(raw);
      const healed = healMediaPaths(items);
      if (healed.some((h: unknown, i: number) => h !== items[i])) writes.push([key, JSON.stringify(healed)]);
    }
    if (writes.length) await AsyncStorage.multiSet(writes);
  } catch { /* reads still heal; try again next run */ }
}

// ─── Re-upload media that failed to upload originally ────────────────────────
// Launch sync and pull-to-refresh both call this; a long video upload meant a
// second run could start before the first finished. Callers share the run
// that's already going.
let reuploadRun: Promise<void> | null = null;

export function reuploadMissingMedia(userId: string): Promise<void> {
  if (!reuploadRun) {
    reuploadRun = runReuploadMissingMedia(userId).finally(() => { reuploadRun = null; });
    // Anything still local after this pass gets another go in a little while
    reuploadRun.then(async () => { if (await pendingLocalMediaExists()) scheduleMediaRetry(userId); }).catch(() => {});
  }
  return reuploadRun;
}

// True if a climb or session on this phone still has media that never reached R2
export async function pendingLocalMediaExists(): Promise<boolean> {
  const [climbs, sessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
  return hasPendingLocalMedia(climbs) || hasPendingLocalMedia(sessions);
}

let retryUserId: string | null = null;
const mediaRetry = createMediaRetryScheduler({
  run: () => (retryUserId ? reuploadMissingMedia(retryUserId) : Promise.resolve()),
  hasPending: pendingLocalMediaExists,
  isActive: () => AppState.currentState === 'active',
});

// Retry un-uploaded media after a delay (backing off), while the app is open
export function scheduleMediaRetry(userId: string): void {
  retryUserId = userId;
  mediaRetry.schedule();
}

// The app came back to the foreground: upload anything still local now. A
// clip whose upload was cut off when the app went to the background used to
// wait for the next cold launch, which can be days away.
export async function retryPendingMediaOnForeground(userId: string): Promise<void> {
  retryUserId = userId;
  mediaRetry.reset();
  if (await pendingLocalMediaExists()) await reuploadMissingMedia(userId);
}

async function runReuploadMissingMedia(userId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  await saveHealedMediaPaths();

  const climbs = await getAllClimbs();
  const patches = new Map<string, MediaPatch>();
  // Climbs that got new R2 URLs go to the DB too. Ones that only dropped stale
  // file:// paths stay local, so the DB's R2 URL survives for mergeData backfill.
  const uploadedIds = new Set<string>();

  for (const climb of climbs) {
    const uris = climb.mediaUris ?? (climb.mediaUri ? [climb.mediaUri] : []);
    if (uris.length === 0) continue;
    if (uris.every(u => u.startsWith('http'))) continue; // already uploaded

    const patch: MediaPatch = { uploaded: new Map(), dropped: new Set() };
    for (let i = 0; i < uris.length; i++) {
      const uri = uris[i];
      if (uri.startsWith('http')) continue;
      const type: 'photo' | 'video' = climb.mediaTypes?.[i] ?? climb.mediaType ?? 'photo';

      // Drop file:// paths whose local file no longer exists so mergeData can
      // backfill the R2 URL from DB rather than keeping a stale reference.
      const info = await FileSystem.getInfoAsync(uri).catch(() => ({ exists: false }));
      if (!info.exists) { patch.dropped.add(uri); continue; }

      try {
        const ext = type === 'video' ? 'mp4' : 'jpg';
        const path = clipUploadPath(userId, climb.id, uri, ext);
        patch.uploaded.set(uri, await compressAndUpload(uri, type, path, session.access_token));
      } catch {
        // keep the local uri for the next attempt
      }
    }
    if (patch.uploaded.size > 0) uploadedIds.add(climb.id);
    if (patch.uploaded.size > 0 || patch.dropped.size > 0) patches.set(climb.id, patch);
  }

  // Patch the climbs as stored *now*: this pass can run for a while at launch and
  // the user may edit climbs meanwhile — saving the list read above undid those edits.
  if (patches.size > 0) {
    const patched = await applyClimbMediaPatches(patches);
    const toSyncDB = patched.filter(c => uploadedIds.has(c.id));
    if (toSyncDB.length > 0) {
      await supabase.from('climbs').upsert(
        toSyncDB.map(c => climbToRow(c, userId)),
        { onConflict: 'id' }
      );
    }
  }

  // ── Upload session-level media ──────────────────────────────────────────────
  const { getAllSessions, bulkSaveSessions } = await import('./storage');
  const sessions = await getAllSessions();
  // Sessions that now have R2 URLs (or already did) → sync media to DB too.
  // Sessions that only dropped stale file:// paths stay local, so mergeData can
  // backfill from the R2 URL that may still exist in the DB row.
  const syncDBIds = new Set<string>();
  const sessionPatches = new Map<string, MediaPatch>();

  for (const s of sessions) {
    const uris = s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []);
    if (uris.length === 0) continue;
    if (uris.every(u => u.startsWith('http'))) {
      // Already uploaded locally — make sure Supabase row has the http:// URIs.
      syncDBIds.add(s.id);
      continue;
    }

    const patch: MediaPatch = { uploaded: new Map(), dropped: new Set() };

    for (let i = 0; i < uris.length; i++) {
      const uri = uris[i];
      const type: 'photo' | 'video' = s.mediaTypes?.[i] ?? s.mediaType ?? 'photo';
      if (uri.startsWith('http')) continue;

      // Drop file:// paths whose local file no longer exists so mergeData can
      // backfill the R2 URL from DB rather than keeping a stale reference.
      const info = await FileSystem.getInfoAsync(uri).catch(() => ({ exists: false }));
      if (!info.exists) { patch.dropped.add(uri); continue; }

      try {
        const ext = type === 'video' ? 'mp4' : 'jpg';
        const path = clipUploadPath(userId, `session_${s.id}`, uri, ext);
        patch.uploaded.set(uri, await compressAndUpload(uri, type, path, session.access_token));
      } catch { /* keep the local uri for the next attempt */ }
    }

    if (patch.uploaded.size > 0) syncDBIds.add(s.id);
    if (patch.uploaded.size > 0 || patch.dropped.size > 0) sessionPatches.set(s.id, patch);
  }

  // Patch sessions as stored *now*, media fields only — same reason as the climbs
  // above: a session edited during the uploads must keep its edits.
  const freshSessions = await getAllSessions();
  const patchedSessions: Session[] = [];
  for (const s of freshSessions) {
    const p = sessionPatches.get(s.id);
    if (!p) continue;
    const uris = s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []);
    const newUris: string[] = [];
    const newTypes: ('photo' | 'video')[] = [];
    uris.forEach((uri, i) => {
      if (p.dropped.has(uri)) return;
      newUris.push(p.uploaded.get(uri) ?? uri);
      newTypes.push(s.mediaTypes?.[i] ?? s.mediaType ?? 'photo');
    });
    patchedSessions.push({ ...s, mediaUris: newUris.length ? newUris : undefined, mediaTypes: newUris.length ? newTypes : undefined, mediaUri: newUris[0], mediaType: newTypes[0] });
  }
  if (patchedSessions.length > 0) await bulkSaveSessions(patchedSessions);
  const patchedById = new Map(patchedSessions.map(s => [s.id, s]));
  const sessionsToSyncDB = freshSessions
    .filter(s => syncDBIds.has(s.id))
    .map(s => patchedById.get(s.id) ?? s);
  if (sessionsToSyncDB.length > 0) {
    const rows = sessionsToSyncDB.map(s => {
      // Use s.mediaUri fallback so sessions using the legacy singular field are
      // handled the same way as when we decided to push them to sessionsToSyncDB.
      const allUris = s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []);
      const uris = allUris.filter(u => u.startsWith('http'));
      const types = allUris
        .map((_, i) => s.mediaTypes?.[i] ?? s.mediaType ?? 'photo')
        .filter((_, i) => allUris[i]?.startsWith('http'));
      return {
        id: s.id, user_id: userId,
        // Omit when empty rather than writing null — preserves any existing DB value.
        ...(uris.length > 0 ? { media_uris: uris, media_types: types } : {}),
      };
    });
    await supabase.from('sessions').upsert(rows, { onConflict: 'id' });
  }
}

// Cleanup: deletes R2 objects that no longer have a matching DB row.
// Throttled to once per 24 hours so network-failed deletes don't accumulate.
const R2_CLEANUP_TS_KEY = 'coco_r2_cleanup_ts';
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export async function cleanupOrphanedR2Media(userId: string): Promise<void> {
  const lastRun = await AsyncStorage.getItem(R2_CLEANUP_TS_KEY);
  if (lastRun && Date.now() - Number(lastRun) < CLEANUP_INTERVAL_MS) return;

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const allKeys = await listMediaKeys(session.access_token);
  if (allKeys.length === 0) {
    await AsyncStorage.setItem(R2_CLEANUP_TS_KEY, String(Date.now()));
    return;
  }

  // Use an RPC instead of plain table selects: the normal RLS-scoped query
  // can no longer see a soft-deleted row's media_uris (its SELECT policy
  // requires deleted_at IS NULL), which would make a soft-deleted session's
  // photos look orphaned and get purged from R2 well before the 30-day
  // recovery window the soft-delete is meant to provide. This RPC always
  // scopes to auth.uid() (no user_id parameter to spoof), so it's exactly as
  // safe as the query it replaces, just not blind to soft-deleted rows.
  const [mediaRes, profileRes] = await Promise.all([
    supabase.rpc('get_own_media_refs_including_deleted'),
    supabase.from('profiles').select('avatar_url').eq('id', userId).single(),
  ]);

  const validKeys = new Set<string>();
  const keep = (url: string | null | undefined) => {
    const key = mediaKeyFromUrl(url);
    if (key) validKeys.add(key);
  };

  (mediaRes.data ?? []).forEach((row: any) => {
    (row.media_uris ?? []).forEach(keep);
    keep(row.media_uri);
  });

  // Avatars were never included here, so every avatar.jpg looked orphaned and
  // got deleted on the very next sweep after upload — every account's avatar
  // was on a ~24h countdown to being wiped. Protect it two ways: from the DB
  // value (handles any future path convention) and unconditionally by its
  // fixed, reserved filename (handles today's already-broken/stale DB values
  // where the row still points at whatever got deleted).
  const avatarUrl: string | undefined = profileRes.data?.avatar_url;
  keep(avatarUrl);
  validKeys.add(`${userId}/avatar.jpg`);

  // Also keep anything referenced on this device. A climb/session whose cloud
  // upsert failed this sync (e.g. a schema mismatch) still points at its
  // uploaded photos locally; without this they'd look orphaned and be
  // permanently deleted before the next sync could save the reference.
  const [localClimbs, localSessions, localProjects] = await Promise.all([getAllClimbs(), getAllSessions(), getAllNamedProjects()]);
  [...localClimbs, ...localSessions].forEach(item => {
    [...(item.mediaUris ?? []), ...(item.mediaUri ? [item.mediaUri] : [])].forEach(keep);
  });
  // Project photos too (also returned by the RPC once supabase_project_media.sql is applied)
  localProjects.forEach(p => (p.mediaUris ?? []).forEach(keep));

  const orphaned = allKeys.filter(k => !validKeys.has(k));
  if (orphaned.length > 0) {
    await Promise.all(
      orphaned.map(k => deleteMedia(k, session.access_token).catch(() => {}))
    );
  }

  await AsyncStorage.setItem(R2_CLEANUP_TS_KEY, String(Date.now()));
}

// One-time recovery: finds session photos uploaded to R2 but never linked in local/DB
// (caused by the race condition fixed in launchSessionMedia). Runs once per install.
export async function recoverOrphanedR2Media(userId: string): Promise<void> {
  const done = await AsyncStorage.getItem(R2_ORPHAN_RECOVERY_FLAG);
  if (done) return;

  const sessions = await getAllSessions();
  const candidates = sessions.filter(s => {
    const uris = s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : []);
    return uris.length === 0;
  });

  if (candidates.length === 0) {
    await AsyncStorage.setItem(R2_ORPHAN_RECOVERY_FLAG, '1');
    return;
  }

  // Check R2 in parallel for each session that has no media
  const results = await Promise.all(
    candidates.map(async s => {
      const recovered: string[] = [];
      for (let slot = 0; slot < 10; slot++) {
        const url = `${R2_PUBLIC_BASE_URL}/${userId}/session_${s.id}_${slot}.jpg`;
        try {
          const res = await fetch(url, { method: 'HEAD' });
          if (!res.ok) break;
          recovered.push(url);
        } catch {
          break;
        }
      }
      return { session: s, recovered };
    })
  );

  const toUpdateLocal = results
    .filter(r => r.recovered.length > 0)
    .map(r => ({
      ...r.session,
      mediaUris: r.recovered,
      mediaTypes: r.recovered.map(() => 'photo' as const),
      mediaUri: r.recovered[0],
      mediaType: 'photo' as const,
    }));

  if (toUpdateLocal.length > 0) {
    await bulkSaveSessions(toUpdateLocal);
    const dbRows = toUpdateLocal.map(s => ({
      id: s.id,
      user_id: userId,
      media_uris: s.mediaUris,
      media_types: s.mediaTypes,
    }));
    await supabase.from('sessions').upsert(dbRows, { onConflict: 'id' });
  }

  await AsyncStorage.setItem(R2_ORPHAN_RECOVERY_FLAG, '1');
}

// Retry any deletes that failed silently (network down, token expired, etc.)
export async function processPendingDeletes(): Promise<void> {
  const pending = await getPendingDeletes();
  if (pending.length === 0) return;
  for (const item of pending) {
    try {
      if (item.type === 'climb') {
        await deleteClimbFromCloud(item.id);
      } else {
        await deleteSessionFromCloud(item.id);
      }
      await removePendingDelete(item.id);
    } catch {
      // Leave in queue; will retry next login
    }
  }
}

// Daily cleanup: finishes off cloud-side deletes that were made locally but
// never made it to Supabase (e.g. the delete happened offline, or the app was
// closed/uninstalled before the fire-and-forget network call completed —
// processPendingDeletes retries the same-session queue for this, but that
// queue is local-only and doesn't survive a reinstall, so this is the backstop
// for once the user is back on a device that still has the tombstone).
//
// Only acts on IDs the user actually tombstoned locally (deletedClimbIds/
// deletedSessionIds) — NOT merely "not present in local storage right now".
// An earlier version used bare absence-from-local as the signal, which is
// indistinguishable from local storage simply not having caught up yet (a
// fresh install, an interrupted previous sync, a partial merge) and ended up
// soft-deleting perfectly live sessions/climbs that just hadn't synced down
// yet. Runs after mergeData (see handleSyncOnLogin) so local storage has had
// a chance to catch up with the cloud before this ever draws a conclusion
// from what's missing from it.
const CLOUD_RECORD_CLEANUP_TS_KEY = 'coco_cloud_record_cleanup_ts';

export async function cleanupOrphanedCloudRecords(userId: string): Promise<void> {
  const last = await AsyncStorage.getItem(CLOUD_RECORD_CLEANUP_TS_KEY);
  if (last && Date.now() - Number(last) < 24 * 60 * 60 * 1000) return;

  try {
    const [deletedClimbIds, deletedSessionIds] = await Promise.all([
      getDeletedClimbIds(),
      getDeletedSessionIds(),
    ]);
    if (deletedClimbIds.size === 0 && deletedSessionIds.size === 0) {
      await AsyncStorage.setItem(CLOUD_RECORD_CLEANUP_TS_KEY, String(Date.now()));
      return;
    }

    const [climbsRes, sessionsRes] = await Promise.all([
      supabase.from('climbs').select('id').eq('user_id', userId),
      supabase.from('sessions').select('id').eq('user_id', userId),
    ]);

    // Orphans are cloud rows that are STILL ACTIVE (RLS already hides anything
    // with deleted_at set, so anything returned here has deleted_at IS NULL)
    // whose ID is also in a local tombstone — i.e. the user deleted it locally
    // and the cloud side of that delete never completed.
    const orphanClimbIds = (climbsRes.data ?? [])
      .map((r: { id: string }) => r.id)
      .filter((id: string) => deletedClimbIds.has(id));
    const orphanSessionIds = (sessionsRes.data ?? [])
      .map((r: { id: string }) => r.id)
      .filter((id: string) => deletedSessionIds.has(id));

    // Via RPC — see deleteClimbFromCloud for why a plain UPDATE of deleted_at
    // can never pass RLS on these tables.
    if (orphanClimbIds.length > 0) {
      await Promise.all(orphanClimbIds.map((id: string) => supabase.rpc('soft_delete_climb', { p_climb_id: id })));
    }
    if (orphanSessionIds.length > 0) {
      await Promise.all(orphanSessionIds.map((id: string) => supabase.rpc('soft_delete_session', { p_session_id: id })));
    }

    await AsyncStorage.setItem(CLOUD_RECORD_CLEANUP_TS_KEY, String(Date.now()));
  } catch (e) {
    console.warn('Cloud record cleanup failed:', e);
  }
}

// One-time cleanup: delete local climbs/sessions that no longer exist in Supabase.
// Safe to run after mergeData — anything cloud-only has already been pulled local,
// so local-only records at this point were either never synced or deleted from cloud.
// Only removes records older than 1 hour to protect freshly-logged offline climbs.
const LOCAL_ORPHAN_CLEANUP_FLAG = 'coco_local_orphan_cleanup_v1';

export async function cleanupOrphanedLocalRecords(userId: string): Promise<void> {
  const done = await AsyncStorage.getItem(LOCAL_ORPHAN_CLEANUP_FLAG);
  if (done) return;

  try {
    const [localClimbs, localSessions] = await Promise.all([
      getAllClimbs(),
      getAllSessions(),
    ]);

    const [climbsRes, sessionsRes] = await Promise.all([
      supabase.from('climbs').select('id').eq('user_id', userId),
      supabase.from('sessions').select('id').eq('user_id', userId),
    ]);

    const cloudClimbIds = new Set((climbsRes.data ?? []).map((r: { id: string }) => r.id));
    const cloudSessionIds = new Set((sessionsRes.data ?? []).map((r: { id: string }) => r.id));
    const oneHourAgo = Date.now() - 60 * 60 * 1000;

    const orphanClimbs = localClimbs.filter(c => {
      if (cloudClimbIds.has(c.id)) return false;
      const createdAt = new Date(c.date).getTime();
      return createdAt < oneHourAgo;
    });
    const orphanSessions = localSessions.filter(s => {
      if (cloudSessionIds.has(s.id)) return false;
      const createdAt = new Date(s.startedAt ?? s.date).getTime();
      return createdAt < oneHourAgo;
    });

    if (orphanClimbs.length > 0 || orphanSessions.length > 0) {
      const orphanClimbIds = new Set(orphanClimbs.map(c => c.id));
      const orphanSessionIds = new Set(orphanSessions.map(s => s.id));
      const allClimbs = await getAllClimbs();
      const allSessions = await getAllSessions();
      await AsyncStorage.setItem('coco_climbs', JSON.stringify(
        allClimbs.filter(c => !orphanClimbIds.has(c.id))
      ));
      await AsyncStorage.setItem('coco_sessions', JSON.stringify(
        allSessions.filter(s => !orphanSessionIds.has(s.id))
      ));
    }

    await AsyncStorage.setItem(LOCAL_ORPHAN_CLEANUP_FLAG, '1');
  } catch (e) {
    console.warn('Local orphan cleanup failed:', e);
  }
}
