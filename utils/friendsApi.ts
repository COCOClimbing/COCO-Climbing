import { supabase } from './supabase';
import { awardsFromIds, BadgeId, Trophy } from './achievements';
import { Image } from 'react-native';
import { isDeadMediaUrl } from './cloudSync';
import { getGradeDifficulty } from './theme';
import { isCustomGrade } from './gradeUtils';
import { trainingKind, TrainingKind, climbCount, sessionStartTime } from './sessionHelpers';
import { format } from 'date-fns';
import type { ShareClimb } from '../components/share/shareStats';

// A climb (database row or local Climb), cut down to what share cards read.
export function toShareClimb(c: any): ShareClimb {
  return { type: c.type, outcome: c.outcome, grade: c.grade ?? '', gradeSystem: c.grade_system ?? c.gradeSystem, attempts: c.attempts ?? 1 };
}

export interface FriendProfile {
  id: string;
  name: string;
  username: string;
  avatar_url: string | null;
  hometown?: string | null;
  bio?: string | null;
  is_private?: boolean;
}

export interface FriendRequest {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  profile: FriendProfile; // the OTHER person's profile
}

export interface FriendActivity {
  friend: FriendProfile;
  recentClimbs: any[]; // climbs from last 30 days
}

export interface FriendCounts {
  followers: number;
  following: number;
}

export type SessionSummary = {
  friend: FriendProfile;
  sessionDate: string;
  sessionId?: string;
  sessionTime?: string;
  climbCount: number;
  sends: number;
  flashes: number;
  hardestGrade: string | null;
  hardestGradeSystem: string | null;
  environment?: string;
  climbType?: string;
  // The session's climbs, slimmed to what share cards need, so sharing a feed
  // post gets the same Type ("Boulder + TR", "Ropes"), Hardest and Attempts
  // as sharing from Sessions.
  climbs?: ShareClimb[];
  training?: TrainingKind | null; // set when the session is only hangboard/lift
  partners?: { id: string; name: string; avatar_url?: string | null }[];
  sessionPhotos?: string[];
  photoWidths?: Record<string, number>;
  notes?: string;
  title?: string;
  location?: string;
  streakWeeks?: number; // set on the post that started a 2+ week streak's last week
};

// Streak banner data for a batch of feed posts: session id → weeks reached.
// One per streak: the post that started the streak's last week, with its length.
// Empty if supabase_streaks.sql hasn't been run yet, so the feed just shows no banners.
export async function getSessionStreaks(sessionIds: string[]): Promise<Record<string, number>> {
  if (sessionIds.length === 0) return {};
  const { data, error } = await supabase.rpc('session_streaks', { p_session_ids: sessionIds });
  if (error || !data) return {};
  return Object.fromEntries((data as { session_id: string; streak_weeks: number }[]).map(r => [r.session_id, r.streak_weeks]));
}

// A user's current weekly streak, for their profile. `today` is the viewer's local date.
export async function getWeekStreak(userId: string): Promise<number> {
  const { data, error } = await supabase.rpc('get_week_streak', {
    target_user_id: userId,
    p_today: format(new Date(), 'yyyy-MM-dd'),
  });
  if (error || typeof data !== 'number') return 0;
  return data;
}

const SUMMARY_PHOTO_HEIGHT = 220;

// Build one friend's session_id-grouped, paginated activity summaries for the
// last `daysBack` days. Mirrors the per-friend grouping logic in
// app/friends.tsx's loadFeed (the main Activity feed), but as a standalone
// call for a single friend instead of a Promise.all over every friend —
// used by a friend's profile view, which only ever needs this one person's
// sessions. Deliberately duplicated rather than shared with loadFeed to
// avoid any risk of regressing the already-shipped main feed.
// Days from a session date ("yyyy-MM-dd…") until today, plus a little slack
export function daysSinceSession(date: string): number {
  const d = new Date(`${(date ?? '').slice(0, 10)}T00:00:00`);
  const days = Math.ceil((Date.now() - d.getTime()) / 86400000);
  return Number.isFinite(days) ? Math.max(1, days + 2) : 30;
}

// One post as a feed entry, for opening a session that isn't in your feed —
// e.g. a notification about someone you don't follow (an @mention). Returns
// null if it's gone or you can't see it.
export async function getSessionSummaryById(sessionId: string): Promise<SessionSummary | null> {
  const { data: row } = await supabase
    .from('sessions')
    .select('id, user_id, date')
    .eq('id', sessionId)
    .maybeSingle();
  if (!row) return null;
  const owner = await getProfileById(row.user_id);
  if (!owner) return null;
  const summaries = await getFriendSessionSummaries(owner, daysSinceSession(row.date));
  return summaries.find(s => s.sessionId === sessionId) ?? null;
}

export async function getFriendSessionSummaries(friend: FriendProfile, daysBack: number): Promise<SessionSummary[]> {
  const normDate = (d: string) => (d ?? '').slice(0, 10);
  const summaries: SessionSummary[] = [];

  const [climbs, recentSessions] = await Promise.all([
    getFriendRecentClimbs(friend.id, daysBack),
    getFriendRecentSessions(friend.id, daysBack),
  ]);
  const friendSessions = finishedSessions(recentSessions, climbs);

  const sessionMediaMap = new Map<string, string[]>(
    friendSessions.map((s: any) => [s.id, (s.media_uris ?? []).filter((u: string) => u.startsWith('http'))])
  );
  const sessionFriendsMap = new Map<string, any[]>(
    friendSessions.map((s: any) => [s.id, s.friends ?? []])
  );
  const sessionNotesMap = new Map<string, string>(
    friendSessions.filter((s: any) => s.notes).map((s: any) => [s.id, s.notes])
  );
  const sessionTitleMap = new Map<string, string>(
    friendSessions.filter((s: any) => s.title).map((s: any) => [s.id, s.title])
  );
  const sessionLocationMap = new Map<string, string>(
    friendSessions.filter((s: any) => s.location).map((s: any) => [s.id, s.location])
  );
  const sessionDateMap = new Map<string, string>(
    friendSessions.filter((s: any) => s.date).map((s: any) => [s.id, normDate(s.date)])
  );
  const sessionStartedAtMap = new Map<string, string>(
    friendSessions.filter((s: any) => s.started_at).map((s: any) => [s.id, s.started_at])
  );

  const endedSessionIds = new Set(friendSessions.map((s: any) => s.id));
  const eligibleClimbs = climbs.filter((c: any) => !c.session_id || endedSessionIds.has(c.session_id));
  if (eligibleClimbs.length === 0) return [];

  const sessionIdByDate = new Map<string, string>(
    friendSessions.map((s: any) => [normDate(s.date), s.id])
  );

  const sessionGroups = new Map<string, any[]>();
  for (const c of eligibleClimbs) {
    const key = c.session_id ?? sessionIdByDate.get(normDate(c.date)) ?? normDate(c.date);
    if (!sessionGroups.has(key)) sessionGroups.set(key, []);
    sessionGroups.get(key)!.push(c);
  }

  for (const sessionClimbs of sessionGroups.values()) {
    const sends = sessionClimbs.filter((c: any) => (c.outcome === 'send' || c.outcome === 'flash') && c.type !== 'hangboard' && c.type !== 'lift').length;
    const flashes = sessionClimbs.filter((c: any) => c.outcome === 'flash').length;
    let hardestGrade: string | null = null;
    let hardestGradeSystem: string | null = null;
    let hardestClimb: any = sessionClimbs[0];
    const gradedClimbs = sessionClimbs.filter((c: any) => (c.outcome === 'send' || c.outcome === 'flash') && c.grade && c.grade_system && !isCustomGrade(c.grade_system));
    if (gradedClimbs.length > 0) {
      gradedClimbs.sort((a: any, b: any) => getGradeDifficulty(b.grade, b.grade_system) - getGradeDifficulty(a.grade, a.grade_system));
      hardestGrade = gradedClimbs[0].grade;
      hardestGradeSystem = gradedClimbs[0].grade_system;
      hardestClimb = gradedClimbs[0];
    }
    const friendSessionId = sessionClimbs[0]?.session_id ?? undefined;
    const sessionDate = (friendSessionId ? sessionDateMap.get(friendSessionId) : undefined) ?? normDate(sessionClimbs[0].date);
    const environment = sessionClimbs[0]?.environment ?? 'indoor';
    const firstClimbTime = sessionStartTime(friendSessionId ? sessionStartedAtMap.get(friendSessionId) : undefined, sessionClimbs);
    // Lift/hangboard-only sessions have no graded climbs, so show their training type instead.
    const climbType = hardestClimb?.type ?? (sessionClimbs.length > 0 && sessionClimbs.every((c: any) => c.type === 'hangboard' || c.type === 'lift') ? sessionClimbs[0].type : undefined);
    const climbPhotos = sessionClimbs.flatMap((c: any) => c.media_uris ?? (c.media_uri ? [c.media_uri] : [])).filter((u: string) => u.startsWith('http') && !isDeadMediaUrl(u));
    const sessionLevelPhotos = (friendSessionId ? (sessionMediaMap.get(friendSessionId) ?? []) : []).filter((u: string) => !isDeadMediaUrl(u));
    const sessionPhotos = [...sessionLevelPhotos, ...climbPhotos];
    const rawFriends: { id: string; name: string }[] = friendSessionId ? (sessionFriendsMap.get(friendSessionId) ?? []) : [];
    const partnerIds = rawFriends.map((p: any) => p.id).filter((id: string) => id !== friend.id);
    let partners: { id: string; name: string; avatar_url: string | null }[] | undefined;
    if (partnerIds.length > 0) {
      const { data: partnerProfiles } = await supabase.from('profiles').select('id, name, avatar_url').in('id', partnerIds);
      const profileMap = new Map((partnerProfiles ?? []).map((p: any) => [p.id, p]));
      partners = rawFriends.map((p: any) => ({ id: p.id, name: profileMap.get(p.id)?.name ?? p.name, avatar_url: profileMap.get(p.id)?.avatar_url ?? null }));
    }
    const sessionNotes = friendSessionId ? (sessionNotesMap.get(friendSessionId) ?? undefined) : undefined;
    const sessionTitle = friendSessionId ? (sessionTitleMap.get(friendSessionId) ?? undefined) : undefined;
    const sessionLocation = friendSessionId ? (sessionLocationMap.get(friendSessionId) ?? undefined) : undefined;
    summaries.push({ friend, sessionDate, sessionTime: firstClimbTime, climbCount: sessionClimbs.reduce((sum: number, c: any) => sum + climbCount(c), 0), sends, flashes, hardestGrade, hardestGradeSystem, environment, climbType, climbs: sessionClimbs.map(toShareClimb), training: trainingKind(sessionClimbs), sessionPhotos: sessionPhotos.length > 0 ? sessionPhotos : undefined, sessionId: friendSessionId, partners, notes: sessionNotes, title: sessionTitle, location: sessionLocation });
  }

  summaries.sort((a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime());

  // Pre-fetch photo dimensions so NaturalPhoto renders at the correct size immediately
  const allUris = [...new Set(summaries.flatMap(e => e.sessionPhotos ?? []))];
  const widthCache: Record<string, number> = {};
  const [, streaks] = await Promise.all([
    // Capped: photos not sized by then size themselves when they render
    Promise.race([
      Promise.all(
        allUris.map(uri => new Promise<void>(resolve => {
          Image.getSize(uri, (w, h) => { widthCache[uri] = Math.round(SUMMARY_PHOTO_HEIGHT * w / h); resolve(); }, () => resolve());
        }))
      ),
      new Promise<void>(resolve => setTimeout(resolve, 3000)),
    ]),
    getSessionStreaks(summaries.map(e => e.sessionId).filter((id): id is string => !!id)),
  ]);
  return summaries.map(e => ({
    ...e,
    streakWeeks: e.sessionId ? streaks[e.sessionId] : undefined,
    photoWidths: e.sessionPhotos ? Object.fromEntries(e.sessionPhotos.filter(u => widthCache[u]).map(u => [u, widthCache[u]])) : undefined,
  }));
}

// Search users by name or username (partial match). Uses the search_profiles RPC so
// private profiles are findable too; the RPC excludes self and blocked users server-side.
export async function searchByUsername(query: string, currentUserId: string, excludeIds: string[] = []): Promise<FriendProfile[]> {
  if (!query.trim()) return [];
  const { data, error } = await supabase.rpc('search_profiles', { q: query.trim(), max_results: 10 });
  if (error || !data) return [];
  return (data as FriendProfile[]).filter(p => p.id !== currentUserId && !excludeIds.includes(p.id));
}

export async function getProfileById(id: string): Promise<FriendProfile | null> {
  const { data } = await supabase
    .from('profiles')
    .select('id, name, username, avatar_url, hometown, bio, is_private')
    .eq('id', id)
    .single();
  return data ?? null;
}

export interface SuggestedClimber extends FriendProfile {
  followsYou: boolean;
  mutualCount: number;      // people you follow who follow them
  mutualName: string | null; // one of them, for "Followed by Milo"
}

// Find Friends → Suggested: people who follow you, and people followed by
// people you follow. See supabase_suggested_climbers.sql.
export async function getSuggestedClimbers(limit = 30): Promise<SuggestedClimber[]> {
  const { data, error } = await supabase.rpc('suggested_climbers', { max_results: limit });
  if (error || !Array.isArray(data)) return [];
  return data.map((r: any) => ({
    id: r.id,
    name: r.name ?? '',
    username: r.username ?? '',
    avatar_url: r.avatar_url ?? null,
    hometown: r.hometown ?? null,
    is_private: false,
    followsYou: !!r.follows_you,
    mutualCount: r.mutual_count ?? 0,
    mutualName: r.mutual_name ?? null,
  }));
}

// Opens a profile from a scanned QR code (coco://u/<username>). Uses the same
// search as Find Friends, so private profiles are found too (to request).
export async function findProfileByUsername(username: string): Promise<FriendProfile | null> {
  const u = username.trim().replace(/^@/, '').toLowerCase();
  if (!u) return null;
  const { data, error } = await supabase.rpc('search_profiles', { q: u, max_results: 10 });
  if (error || !Array.isArray(data)) return null;
  return (data as FriendProfile[]).find(p => (p.username ?? '').toLowerCase() === u) ?? null;
}

export interface GymClimber extends FriendProfile {
  gym: string;            // your session location they matched
  sharedSessions: number; // how many of their recent sessions were there
}

// Public climbers who've logged sessions near where you have (by distance,
// or the same gym name). See supabase_climbers_at_my_gyms.sql.
export async function getClimbersAtMyGyms(limit = 20): Promise<GymClimber[]> {
  const { data, error } = await supabase.rpc('climbers_at_my_gyms', { max_results: limit });
  if (error || !Array.isArray(data)) return [];
  // Hometown for the second line (all suggestions are public profiles, so this is readable)
  const hometowns = new Map<string, string | null>();
  if (data.length > 0) {
    const { data: rows } = await supabase.from('profiles').select('id, hometown').in('id', data.map((r: any) => r.id));
    for (const r of rows ?? []) hometowns.set(r.id, r.hometown ?? null);
  }
  return data.map((r: any) => ({
    id: r.id,
    name: r.name ?? '',
    username: r.username ?? '',
    avatar_url: r.avatar_url ?? null,
    hometown: hometowns.get(r.id) ?? null,
    is_private: false,
    gym: r.gym ?? '',
    sharedSessions: r.shared_sessions ?? 1,
  }));
}

// Follow a user. Public profiles are auto-accepted; private profiles create a pending request.
export async function sendFriendRequest(senderId: string, receiverId: string, isPrivate = false): Promise<{ error: string | null }> {
  // Reject if either party has blocked the other
  const { data: block } = await supabase
    .from('blocked_users')
    .select('id')
    .or(`and(blocker_id.eq.${senderId},blocked_id.eq.${receiverId}),and(blocker_id.eq.${receiverId},blocked_id.eq.${senderId})`)
    .limit(1);
  if (block && block.length > 0) return { error: 'Unable to follow this user.' };

  const { error } = await supabase.from('friendships').insert({
    sender_id: senderId,
    receiver_id: receiverId,
    status: isPrivate ? 'pending' : 'accepted',
  });
  if (error) return { error: error.message };
  return { error: null };
}

// Get pending incoming requests for a user
export async function getPendingRequests(userId: string): Promise<FriendRequest[]> {
  const { data, error } = await supabase
    .from('friendships')
    .select('id, sender_id, receiver_id, status, created_at')
    .eq('receiver_id', userId)
    .eq('status', 'pending');
  if (error || !data) return [];

  // Fetch sender profiles
  const senderIds = data.map(r => r.sender_id);
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, username, avatar_url, hometown')
    .in('id', senderIds);

  return data.map(r => ({
    ...r,
    profile: (profiles ?? []).find(p => p.id === r.sender_id) ?? { id: r.sender_id, name: 'Unknown', username: '', avatar_url: null },
  })) as FriendRequest[];
}

// Get users this person is following (sender)
export async function getFollowing(userId: string): Promise<FriendProfile[]> {
  const { data, error } = await supabase.rpc('get_following', { target_user_id: userId });
  if (error || !data) return [];
  return data as FriendProfile[];
}

// Get users who follow this person (receiver)
export async function getFollowers(userId: string): Promise<FriendProfile[]> {
  const { data, error } = await supabase.rpc('get_followers', { target_user_id: userId });
  if (error || !data) return [];
  return data as FriendProfile[];
}

// Get accepted friends list
export async function getAcceptedFriends(userId: string): Promise<FriendProfile[]> {
  const { data, error } = await supabase
    .from('friendships')
    .select('sender_id, receiver_id')
    .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
    .eq('status', 'accepted');
  if (error || !data) return [];

  const friendIds = data.map(r => r.sender_id === userId ? r.receiver_id : r.sender_id);
  if (friendIds.length === 0) return [];

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, username, avatar_url, hometown')
    .in('id', friendIds);

  return (profiles ?? []) as FriendProfile[];
}

// Accept a friend request
export async function acceptFriendRequest(requestId: string): Promise<void> {
  await supabase.from('friendships').update({ status: 'accepted' }).eq('id', requestId);
}

// Decline a friend request
export async function declineFriendRequest(requestId: string): Promise<void> {
  await supabase.from('friendships').update({ status: 'declined' }).eq('id', requestId);
}

// Unfollow: only removes the row where userId is the sender (directional)
export async function removeFriend(userId: string, friendId: string): Promise<void> {
  await supabase.from('friendships')
    .delete()
    .eq('sender_id', userId)
    .eq('receiver_id', friendId);
}

// Whether followerId currently follows userId (accepted, not a pending request)
export async function isFollowedBy(userId: string, followerId: string): Promise<boolean> {
  const { data } = await supabase
    .from('friendships')
    .select('id')
    .eq('sender_id', followerId)
    .eq('receiver_id', userId)
    .eq('status', 'accepted')
    .limit(1);
  return (data?.length ?? 0) > 0;
}

// Remove someone from your followers: deletes the row where they follow you.
// The receiver may delete it (friendships delete policy), and the follow-count
// trigger updates both profiles.
export async function removeFollower(userId: string, followerId: string): Promise<void> {
  const { error } = await supabase.from('friendships')
    .delete()
    .eq('sender_id', followerId)
    .eq('receiver_id', userId);
  if (error) throw new Error(error.message);
}

// Get a friend's session IDs from the last 14 days
export async function getFriendEndedSessionIds(friendId: string): Promise<Set<string>> {
  const fourteenDaysAgo = new Date();
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const cutoff = fourteenDaysAgo.toISOString().split('T')[0];

  const { data } = await supabase
    .from('sessions')
    .select('id')
    .eq('user_id', friendId)
    .gte('date', cutoff);
  return new Set((data ?? []).map((s: any) => s.id));
}

// Get a friend's climbs from the last `daysBack` days
export async function getFriendRecentClimbs(friendId: string, daysBack: number): Promise<any[]> {
  const daysAgo = new Date();
  daysAgo.setDate(daysAgo.getDate() - daysBack);
  const cutoff = daysAgo.toISOString().split('T')[0];

  const { data } = await supabase
    .from('climbs')
    .select('*')
    .eq('user_id', friendId)
    .gte('date', cutoff)
    .order('date', { ascending: false });

  return data ?? [];
}

// The order the owner dragged a session's climbs into (null = logged order)
export async function getSessionClimbOrder(sessionId: string): Promise<string[] | null> {
  const { data } = await supabase.from('sessions').select('climb_order').eq('id', sessionId).maybeSingle();
  return (data as any)?.climb_order ?? null;
}

// Sessions auto-end 1.5 hours after the last climb. The owner's phone only
// applies that the next time the app opens, so viewers apply it themselves:
// a session counts as finished once it's ended, or once it's been idle that long.
export const SESSION_IDLE_MS = 1.5 * 60 * 60 * 1000;

export function lastClimbAtBySession(climbs: any[]): Map<string, string> {
  const last = new Map<string, string>();
  for (const c of climbs) {
    if (!c.session_id || !c.date) continue;
    const prev = last.get(c.session_id);
    if (!prev || c.date > prev) last.set(c.session_id, c.date);
  }
  return last;
}

export function isSessionFinished(
  session: { ended_at?: string | null; started_at?: string | null },
  lastClimbAt?: string | null,
): boolean {
  if (session.ended_at) return true;
  const t = lastClimbAt ?? session.started_at;
  if (!t) return false;
  const ms = new Date(t).getTime();
  return !Number.isNaN(ms) && Date.now() - ms > SESSION_IDLE_MS;
}

// Keep only finished sessions; `climbs` must include each session's climbs
export function finishedSessions<T extends { id: string; ended_at?: string | null; started_at?: string | null }>(
  sessions: T[], climbs: any[],
): T[] {
  const last = lastClimbAtBySession(climbs);
  return sessions.filter(s => isSessionFinished(s, last.get(s.id)));
}

// Ids of a user's sessions still in progress (not ended and not idle 1.5h).
// Their climbs stay out of profile stats until the session is closed.
export async function getOpenSessionIds(userId: string, climbs: any[]): Promise<Set<string>> {
  const { data } = await supabase
    .from('sessions')
    .select('id, started_at, ended_at')
    .eq('user_id', userId)
    .is('ended_at', null);
  const last = lastClimbAtBySession(climbs);
  return new Set((data ?? []).filter((s: any) => !isSessionFinished(s, last.get(s.id))).map((s: any) => s.id));
}

// Get a friend's recent sessions from the last `daysBack` days (for media)
export async function getFriendRecentSessions(friendId: string, daysBack: number): Promise<any[]> {
  const daysAgo = new Date();
  daysAgo.setDate(daysAgo.getDate() - daysBack);
  const cutoff = daysAgo.toISOString().split('T')[0];

  const { data } = await supabase
    .from('sessions')
    .select('id, date, started_at, ended_at, media_uris, media_types, friends, notes, title, location')
    .eq('user_id', friendId)
    .gte('date', cutoff);
  // Callers keep finished ones with finishedSessions()
  return data ?? [];
}

// Same as getFriendRecentClimbs, but for every friend id in one query instead of
// one query per friend. RLS still filters per-row against each row's own user_id,
// so this returns exactly the union of what N individual calls would have returned.
export async function getFriendsRecentClimbsBatch(friendIds: string[], daysBack: number): Promise<any[]> {
  if (friendIds.length === 0) return [];
  const daysAgo = new Date();
  daysAgo.setDate(daysAgo.getDate() - daysBack);
  const cutoff = daysAgo.toISOString().split('T')[0];

  const { data } = await supabase
    .from('climbs')
    .select('*')
    .in('user_id', friendIds)
    .gte('date', cutoff)
    .order('date', { ascending: false });
  return data ?? [];
}

// Same as getFriendRecentSessions, but for every friend id in one query instead of
// one query per friend. Includes user_id (unlike getFriendRecentSessions) so callers
// can group the flat result back per friend.
export async function getFriendsRecentSessionsBatch(friendIds: string[], daysBack: number): Promise<any[]> {
  if (friendIds.length === 0) return [];
  const daysAgo = new Date();
  daysAgo.setDate(daysAgo.getDate() - daysBack);
  const cutoff = daysAgo.toISOString().split('T')[0];

  const { data } = await supabase
    .from('sessions')
    .select('id, date, started_at, ended_at, media_uris, media_types, friends, notes, title, location, user_id')
    .in('user_id', friendIds)
    .gte('date', cutoff);
  // Callers keep finished ones with finishedSessions()
  return data ?? [];
}

// Get ended sessions from the last `daysBack` days where userId was tagged, with the session owner's profile
export async function getTaggedSessions(userId: string, daysBack: number): Promise<{ session: any; profile: any }[]> {
  const daysAgo = new Date();
  daysAgo.setDate(daysAgo.getDate() - daysBack);
  const cutoff = daysAgo.toISOString().split('T')[0];

  const { data: allTagged } = await supabase
    .from('sessions')
    .select('*')
    .gte('date', cutoff)
    .contains('friends', [{ id: userId }]);

  if (!allTagged || allTagged.length === 0) return [];

  // Finished = ended, or idle 1.5h since its last climb
  const openIds = allTagged.filter((s: any) => !s.ended_at).map((s: any) => s.id);
  const { data: openClimbs } = openIds.length > 0
    ? await supabase.from('climbs').select('session_id, date').in('session_id', openIds)
    : { data: [] as any[] };
  const sessions = finishedSessions(allTagged, openClimbs ?? []);
  if (sessions.length === 0) return [];

  const ownerIds = [...new Set(sessions.map((s: any) => s.user_id))];
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, username, avatar_url, hometown, is_private')
    .in('id', ownerIds);

  const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  return sessions.map((s: any) => ({ session: s, profile: profileMap.get(s.user_id) ?? null }));
}

// Get ALL of a friend's climbs (for their profile view)
export async function getFriendAllClimbs(friendId: string): Promise<any[]> {
  const { data } = await supabase
    .from('climbs')
    .select('*')
    .eq('user_id', friendId)
    .order('date', { ascending: false });
  return data ?? [];
}

// Stored awards (supabase_session_awards.sql) for these sessions, ready for
// the cards. RLS only returns sessions this viewer can already see. Sessions
// with no awards come back empty, so an open feed drops ones since removed; a
// failed load returns nothing, so the feed keeps what it had.
export async function getSessionAwards(sessionIds: string[]): Promise<Record<string, { badges: BadgeId[]; trophies: Trophy[] }>> {
  const out: Record<string, { badges: BadgeId[]; trophies: Trophy[] }> = {};
  if (sessionIds.length === 0) return out;
  const { data, error } = await supabase.from('session_awards').select('session_id, awards').in('session_id', sessionIds);
  if (error || !data) return out;
  for (const id of sessionIds) out[id] = { badges: [], trophies: [] };
  for (const r of data as any[]) out[r.session_id] = awardsFromIds(r.awards);
  return out;
}

// Get friendship status between two users (directional: from userId's perspective)
// 'accepted'         = userId is following otherId
// 'pending_sent'     = userId sent a follow request to otherId (private account), awaiting approval
// 'pending_received' = otherId sent a follow request to userId, awaiting userId's approval
// 'none'             = userId is not following otherId (otherId may still follow userId)
export async function getFriendshipStatus(userId: string, otherId: string): Promise<'none' | 'pending_sent' | 'pending_received' | 'accepted'> {
  const { data } = await supabase
    .from('friendships')
    .select('sender_id, status')
    .or(`and(sender_id.eq.${userId},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${userId})`);

  if (!data || data.length === 0) return 'none';

  for (const row of data) {
    if (row.sender_id === userId && row.status === 'accepted') return 'accepted';
    if (row.sender_id === userId && row.status === 'pending')  return 'pending_sent';
    if (row.sender_id === otherId && row.status === 'pending') return 'pending_received';
  }
  return 'none';
}

export async function getFriendCounts(userId: string): Promise<FriendCounts> {
  // Read from profile columns instead of counting friendships rows directly —
  // the friendships RLS only exposes rows the viewer is party to, which gives
  // wrong counts for other users.
  const { data } = await supabase
    .from('profiles')
    .select('followers_count, following_count')
    .eq('id', userId)
    .single();
  return {
    followers: data?.followers_count ?? 0,
    following: data?.following_count ?? 0,
  };
}

// ─── Likes ────────────────────────────────────────────────────────────────────

export interface SessionLike {
  id: string;
  session_id: string;
  user_id: string;
  created_at: string;
  profile?: { name: string; avatar_url: string | null };
}

export async function getSessionLikes(sessionId: string): Promise<SessionLike[]> {
  const { data } = await supabase
    .from('session_likes')
    .select('*')
    .eq('session_id', sessionId);
  if (!data || data.length === 0) return [];
  const userIds = data.map((l: SessionLike) => l.user_id);
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, avatar_url')
    .in('id', userIds);
  return data.map((l: SessionLike) => ({
    ...l,
    profile: (profiles ?? []).find((p: any) => p.id === l.user_id) ?? { name: 'Unknown', avatar_url: null },
  }));
}

export async function likeSession(sessionId: string, userId: string): Promise<void> {
  await supabase.from('session_likes').insert({ session_id: sessionId, user_id: userId });
}

export async function unlikeSession(sessionId: string, userId: string): Promise<void> {
  await supabase.from('session_likes')
    .delete()
    .eq('session_id', sessionId)
    .eq('user_id', userId);
}

// ─── Comments ─────────────────────────────────────────────────────────────────

export interface SessionComment {
  id: string;
  session_id: string;
  user_id: string;
  text: string;
  created_at: string;
  profile?: { name: string; username: string; avatar_url: string | null };
}

export async function getSessionComments(sessionId: string): Promise<SessionComment[]> {
  const { data } = await supabase
    .from('session_comments')
    .select('id, session_id, user_id, text, created_at')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: true });
  if (!data || data.length === 0) return [];

  const userIds = [...new Set(data.map(c => c.user_id))];
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, name, username, avatar_url')
    .in('id', userIds);

  return data.map(c => ({
    ...c,
    profile: (profiles ?? []).find(p => p.id === c.user_id) ?? { name: 'Unknown', username: '', avatar_url: null },
  }));
}

// Likes and comments for many sessions in three requests in total (likes,
// comments, then one profiles lookup), instead of three per session. On a
// distant or slow connection the per-session version meant dozens of round
// trips before the feed could show.
export async function getSocialForSessions(sessionIds: string[]): Promise<{
  likes: Record<string, SessionLike[]>;
  comments: Record<string, SessionComment[]>;
}> {
  const likes: Record<string, SessionLike[]> = {};
  const comments: Record<string, SessionComment[]> = {};
  const ids = [...new Set(sessionIds)];
  for (const id of ids) { likes[id] = []; comments[id] = []; }
  if (ids.length === 0) return { likes, comments };

  // Chunked so the id list never makes the request URL too long
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const [likeRows, commentRows] = await Promise.all([
    Promise.all(chunks.map(c => supabase.from('session_likes').select('*').in('session_id', c)))
      .then(rs => rs.flatMap(r => (r.data ?? []) as SessionLike[])),
    Promise.all(chunks.map(c => supabase.from('session_comments')
      .select('id, session_id, user_id, text, created_at')
      .in('session_id', c)
      .order('created_at', { ascending: true })))
      .then(rs => rs.flatMap(r => (r.data ?? []) as SessionComment[])),
  ]);

  const userIds = [...new Set([...likeRows, ...commentRows].map(r => r.user_id))];
  const profileMap = new Map<string, { name: string; username: string; avatar_url: string | null }>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, name, username, avatar_url')
      .in('id', userIds);
    for (const p of profiles ?? []) profileMap.set(p.id, p);
  }

  for (const l of likeRows) {
    const p = profileMap.get(l.user_id);
    (likes[l.session_id] ??= []).push({ ...l, profile: p ? { name: p.name, avatar_url: p.avatar_url } : { name: 'Unknown', avatar_url: null } });
  }
  commentRows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const c of commentRows) {
    (comments[c.session_id] ??= []).push({ ...c, profile: profileMap.get(c.user_id) ?? { name: 'Unknown', username: '', avatar_url: null } });
  }
  return { likes, comments };
}

// Returns the new comment's id (used for @mention notifications)
export async function addSessionComment(sessionId: string, userId: string, text: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('session_comments')
    .insert({ session_id: sessionId, user_id: userId, text })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return (data as any)?.id ?? null;
}

export async function deleteSessionComment(commentId: string): Promise<void> {
  await supabase.from('session_comments').delete().eq('id', commentId);
}

// ─── Comment Likes ────────────────────────────────────────────────────────────

export async function getCommentLikes(commentIds: string[]): Promise<Record<string, string[]>> {
  if (commentIds.length === 0) return {};
  const { data } = await supabase
    .from('comment_likes')
    .select('comment_id, user_id')
    .in('comment_id', commentIds);
  const map: Record<string, string[]> = {};
  for (const row of data ?? []) {
    if (!map[row.comment_id]) map[row.comment_id] = [];
    map[row.comment_id].push(row.user_id);
  }
  return map;
}

export async function likeComment(commentId: string, userId: string): Promise<void> {
  await supabase.from('comment_likes').insert({ comment_id: commentId, user_id: userId });
}

export async function unlikeComment(commentId: string, userId: string): Promise<void> {
  await supabase.from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', userId);
}

// ─── Username ─────────────────────────────────────────────────────────────────

// Check if a username is available
export async function isUsernameAvailable(username: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_username_available', { check_username: username });
  if (error) throw new Error(error.message);
  return data === true;
}
