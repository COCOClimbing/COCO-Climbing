import { supabase } from './supabase';
import { getAllSessions, getAllClimbs, getAllNamedProjects, NamedProject } from './storage';
import { Climb, Session } from './theme';
import * as FileSystem from 'expo-file-system/legacy';
import { isDeadMediaUrl } from './cloudSync';
import { finishedSessions } from './friendsApi';

// Photos for a profile's Gallery tab: every session photo plus every climb
// photo, newest session first. Videos are left out.

// Media fields are parallel arrays (uri i has type i), with a single legacy
// uri/type pair on older records.
function photosOf(uris: string[] | null | undefined, types: (string | null)[] | null | undefined, legacyUri?: string | null, legacyType?: string | null): string[] {
  if (uris && uris.length > 0) return uris.filter((_, i) => types?.[i] !== 'video');
  if (legacyUri && legacyType !== 'video') return [legacyUri];
  return [];
}

// Photos and videos alike, for places that can play video (a project's page)
function mediaOf(uris: string[] | null | undefined, legacyUri?: string | null): string[] {
  if (uris && uris.length > 0) return uris;
  return legacyUri ? [legacyUri] : [];
}

function dedupe(uris: string[]): string[] {
  return [...new Set(uris)];
}

// The signed-in user's photos, from local storage (so they include photos
// that haven't finished uploading yet).
export async function getMyGalleryPhotos(): Promise<string[]> {
  const [sessions, climbs] = await Promise.all([getAllSessions(), getAllClimbs()]);
  const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date) || (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
  const uris = sorted.flatMap(s => [
    ...photosOf(s.mediaUris, s.mediaTypes, s.mediaUri, s.mediaType),
    ...climbs
      .filter(c => c.sessionId === s.id)
      .flatMap(c => photosOf(c.mediaUris, c.mediaTypes, c.mediaUri, c.mediaType)),
  ]);
  return viewablePhotos(uris);
}

// Local file:// paths can outlive their file (e.g. image-picker cache
// cleared, or a reinstall), so drop any that no longer exist.
async function viewablePhotos(uris: string[]): Promise<string[]> {
  const candidates = dedupe(uris.filter(u => !isDeadMediaUrl(u)));
  const exists = await Promise.all(candidates.map(u =>
    u.startsWith('file:')
      ? FileSystem.getInfoAsync(u).then(i => i.exists).catch(() => false)
      : Promise.resolve(true),
  ));
  return candidates.filter((_, i) => exists[i]);
}

// A project's photos and videos: the ones added to the project itself, then,
// newest climb first, those from every climb logged on it and the session it
// was logged in (media added when ending a session is saved on the session,
// not a climb). Videos are told apart by URL (isVideoUri) where they're shown.
// They're read from the climbs and sessions rather than copied onto the
// project, so adding, removing or uploading one there always shows here too.
export function projectPhotoUris(
  project: Pick<NamedProject, 'id' | 'mediaUris' | 'mediaTypes'>, climbs: Climb[], sessions: Session[],
): string[] {
  const sessionById = new Map(sessions.map(s => [s.id, s]));
  return dedupe([
    ...mediaOf(project.mediaUris),
    ...climbs
      .filter(c => c.projectId === project.id)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .flatMap(c => {
        const s = sessionById.get(c.sessionId);
        return [
          ...mediaOf(c.mediaUris, c.mediaUri),
          ...(s ? mediaOf(s.mediaUris, s.mediaUri) : []),
        ];
      }),
  ]);
}

export async function getProjectPhotos(projectId: string): Promise<string[]> {
  const [projects, climbs, sessions] = await Promise.all([getAllNamedProjects(), getAllClimbs(), getAllSessions()]);
  const project = projects.find(p => p.id === projectId) ?? { id: projectId };
  return viewablePhotos(projectPhotoUris(project, climbs, sessions));
}

// Another user's photos. `climbs` is their full climb list (already loaded by
// the profile view); sessions are fetched here, ended ones only, matching
// what the activity feed shows. Only uploaded (http) media is visible to others.
export async function getFriendGalleryPhotos(friendId: string, climbs: any[]): Promise<string[]> {
  const { data } = await supabase
    .from('sessions')
    .select('id, date, started_at, ended_at, media_uris, media_types')
    .eq('user_id', friendId)
    .order('date', { ascending: false });
  // Finished sessions only: ended, or idle 1.5h since the last climb
  const sessions = finishedSessions(data ?? [], climbs);
  const climbsBySession = new Map<string, any[]>();
  for (const c of climbs) {
    if (!c.session_id) continue;
    if (!climbsBySession.has(c.session_id)) climbsBySession.set(c.session_id, []);
    climbsBySession.get(c.session_id)!.push(c);
  }
  const uris = sessions.flatMap((s: any) => [
    ...photosOf(s.media_uris, s.media_types),
    ...(climbsBySession.get(s.id) ?? []).flatMap((c: any) => photosOf(c.media_uris, c.media_types, c.media_uri, c.media_type)),
  ]);
  return dedupe(uris.filter(u => u.startsWith('http') && !isDeadMediaUrl(u)));
}
