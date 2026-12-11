import { Alert } from 'react-native';
import type * as ImagePicker from 'expo-image-picker';
import { getAllClimbs, getAllSessions } from './storage';
import { isVideoUri } from './media';
import { PICKER_OPTIONS } from './mediaUpload';

// A session holds at most this many videos for now, counting the session's
// own media and every climb logged in it (they show together on the session
// card and in the feed). Photos aren't limited.
export const MAX_SESSION_VIDEOS = 3;

type WithMedia = {
  mediaUri?: string;
  mediaType?: 'photo' | 'video';
  mediaUris?: string[];
  mediaTypes?: ('photo' | 'video')[];
};

// Media fields are parallel arrays, with a single legacy uri/type on older records
export function videoCount(m: WithMedia): number {
  if (m.mediaUris && m.mediaUris.length > 0) {
    return m.mediaUris.filter((u, i) => (m.mediaTypes?.[i] ?? (isVideoUri(u) ? 'video' : 'photo')) === 'video').length;
  }
  return m.mediaUri && (m.mediaType === 'video' || (!m.mediaType && isVideoUri(m.mediaUri))) ? 1 : 0;
}

export function countItems(items: { type: 'photo' | 'video' }[]): number {
  return items.filter(i => i.type === 'video').length;
}

// Videos already saved in a session. The screen adding media passes what it
// holds in memory itself, so leave that part out here:
// - skipSessionMedia: the session's own media (the session screens)
// - skipClimbId: the climb being edited (Log/Edit Climb)
export function savedSessionVideos(
  sessionId: string,
  sessions: (WithMedia & { id: string })[],
  climbs: (WithMedia & { id: string; sessionId: string })[],
  opts: { skipSessionMedia?: boolean; skipClimbId?: string } = {},
): number {
  const session = sessions.find(s => s.id === sessionId);
  const own = session && !opts.skipSessionMedia ? videoCount(session) : 0;
  return own + climbs
    .filter(c => c.sessionId === sessionId && c.id !== opts.skipClimbId)
    .reduce((n, c) => n + videoCount(c), 0);
}

// How many more videos the session can take, given the unsaved items on screen
export async function videosLeftInSession(
  sessionId: string | undefined,
  onScreen: { type: 'photo' | 'video' }[],
  opts: { skipSessionMedia?: boolean; skipClimbId?: string } = {},
): Promise<number> {
  let saved = 0;
  if (sessionId) {
    const [sessions, climbs] = await Promise.all([getAllSessions(), getAllClimbs()]);
    saved = savedSessionVideos(sessionId, sessions, climbs, opts);
  }
  return Math.max(0, MAX_SESSION_VIDEOS - saved - countItems(onScreen));
}

// Once the session is full the picker offers photos only
export function pickerOptionsFor(videosLeft: number) {
  return videosLeft > 0 ? PICKER_OPTIONS : { ...PICKER_OPTIONS, mediaTypes: ['images'] as ImagePicker.MediaType[] };
}

// Subtitle for the "Add Photo or Video" source menu
export function sourceMenuMessage(videosLeft: number): string {
  return videosLeft > 0
    ? 'Choose a source'
    : `This session has ${MAX_SESSION_VIDEOS} videos, the most for now. You can still add photos.`;
}

// Keeps every photo and only as many videos as the session has room for
export function keepVideosWithinLimit<T extends ImagePicker.ImagePickerAsset>(assets: T[], videosLeft: number): T[] {
  let left = videosLeft;
  const kept = assets.filter(a => a.type !== 'video' || left-- > 0);
  if (kept.length < assets.length) {
    Alert.alert(
      `Up to ${MAX_SESSION_VIDEOS} videos per session`,
      videosLeft > 0
        ? `Only the first ${videosLeft === 1 ? 'video was' : `${videosLeft} videos were`} added. Photos aren't limited.`
        : `This session already has ${MAX_SESSION_VIDEOS} videos. Photos aren't limited.`,
    );
  }
  return kept;
}
