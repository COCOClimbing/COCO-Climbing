import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { sessionStreakMap, computeStreak, MIN_STREAK_WEEKS } from '../utils/streaks';
import { computeAchievements, achClimbFromRow, AchSession, AchClimb, BadgeId, Trophy } from '../utils/achievements';
import TrophyCase from '../components/TrophyCase';
import { AchievementsStat, SessionAwards } from '../components/AchievementIcons';
import { StreakChip, StreakBanner } from '../components/StreakBadge';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  RefreshControl,
  Modal,
  ActivityIndicator,
  Alert,
  Image,
  Animated,
  Easing,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  Pressable,
  Share,
} from 'react-native';
import { PhotoGroup, useGroupedPhoto, preloadPhotos } from '../components/PhotoGroup';
import ShareModal from '../components/ShareModal';
import SessionBreakdown from '../components/SessionBreakdown';
import SessionGradeChart from '../components/SessionGradeChart';
import { sessionMinutes } from '../utils/sessionGraph';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { useHeaderScroll, useHideHeader } from '../utils/HeaderScroll';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNav } from '../utils/NavigationContext';
import { useAuth } from '../utils/AuthContext';
import { FONTS, SPACING, CLIMB_TYPES, getGradeDifficulty, convertGrade } from '../utils/theme';
import { gradeScore, isCustomGrade, topScoresAverage, CHART_STYLES, ChartStyle, ChartStyleSeries, chartStyleOf, chartStyleCounts, chartStylesWithData } from '../utils/gradeUtils';
import GradeChart, { GradePoint } from '../components/GradeChart';
import { Ionicons } from '@expo/vector-icons';
import { getAllSessions, getAllClimbs, getActiveSessionId, getPreferredDisplayGrades, setFeedRefreshCallback } from '../utils/storage';
import { isDeadMediaUrl } from '../utils/cloudSync';
import { DaySession, isTrainingClimb, trainingKind, TRAINING_KIND_LABEL, defaultSessionTitle, climbCount, sessionStartTime, orderClimbs } from '../utils/sessionHelpers';
import ClimbCard from '../components/ClimbCard';
import ClimbDetailModal from '../components/ClimbDetailModal';
import SwipeableComment from '../components/SwipeableComment';
import LikesAvatarRow from '../components/LikesAvatarRow';
import SessionCard from '../components/SessionCard';
import ActivityCard from '../components/ActivityCard';
import { sessionTypeSummary, stackTypeLabel } from '../components/share/shareStats';
import FeedVideo from '../components/FeedVideo';
import { isVideoUri } from '../utils/media';
import TypeStatText from '../components/TypeStatText';
import HardestText from '../components/HardestText';
import { formatRelativeDate } from '../utils/formatRelativeDate';
import { format } from 'date-fns';
import {
  FriendProfile,
  FriendRequest,
  FriendCounts,
  SessionLike,
  SessionComment,
  searchByUsername,
  getClimbersAtMyGyms,
  getSuggestedClimbers,
  getSessionSummaryById,
  daysSinceSession,
  sendFriendRequest,
  getPendingRequests,
  getAcceptedFriends,
  getFollowing,
  getFollowers,
  acceptFriendRequest,
  declineFriendRequest,
  removeFriend,
  getFriendRecentClimbs, getSessionClimbOrder,
  getFriendsRecentClimbsBatch,
  getFriendsRecentSessionsBatch,
  getFriendAllClimbs,
  getSessionAwards,
  getFriendshipStatus,
  getTaggedSessions,
  getFriendCounts,
  isFollowedBy,
  removeFollower,
  getSessionLikes,
  likeSession,
  unlikeSession,
  getSessionComments,
  getSocialForSessions,
  addSessionComment,
  deleteSessionComment,
  getCommentLikes,
  likeComment,
  unlikeComment,
  SessionSummary,
  getFriendSessionSummaries,
  getSessionStreaks,
  getWeekStreak,
  getProfileById,
  getOpenSessionIds,
  finishedSessions,
  toShareClimb,
} from '../utils/friendsApi';
import { blockUser, unblockUser, getBlockedUserIds, getBlockedByUserIds, reportContent } from '../utils/moderationApi';
import ShakaIcon from '../components/ShakaIcon';
import { supabase } from '../utils/supabase';
import { sendLikeNotification, sendCommentNotification, sendFollowRequestNotification, sendNewFollowerNotification, sendFollowRequestAcceptedNotification, sendCommentLikeNotification, sendMentionNotifications } from '../utils/notifications';
import PhotoViewer, { usePhotoOrigins, PhotoClipContext } from '../components/PhotoViewer';
import { MediaBox } from '../components/TrainingEntry';
import UnderlineTabs, { UnderlineTab } from '../components/UnderlineTabs';
import QRCode from 'react-native-qrcode-svg';
import PhotoGallery from '../components/PhotoGallery';
import { getMyGalleryPhotos, getFriendGalleryPhotos } from '../utils/gallery';
import StatusBarFade from '../components/StatusBarFade';
import DetailScreen, { useDetailTopInset } from '../components/DetailScreen';
import FloatingBackButton from '../components/FloatingBackButton';
import { useEdgeSwipeBack } from '../utils/useEdgeSwipeBack';
import { useTabSwipe, TabSwipeGuard } from '../utils/useTabSwipe';
import PushScreen from '../components/PushScreen';
import DiscussionScreen from '../components/DiscussionScreen';
import BoldIcon from '../components/BoldIcon';

// ─── Types ────────────────────────────────────────────────────────────────────


type SearchResult = FriendProfile & {
  friendshipStatus: 'none' | 'pending_sent' | 'pending_received' | 'accepted';
};

type GymClimberResult = SearchResult & { gym: string; sharedSessions: number };
type SuggestedResult = SearchResult & { followsYou: boolean; mutualCount: number; mutualName: string | null };

// Friends page tabs (under the search box). Who you follow lives on your profile.
type FriendsPageTab = 'suggested' | 'gym' | 'qr';
const FRIENDS_PAGE_TABS: UnderlineTab<FriendsPageTab>[] = [
  { id: 'suggested', label: 'Suggested', icon: 'people-outline', iconActive: 'people' },
  { id: 'gym', label: 'Gym/Crag', icon: 'location-outline', iconActive: 'location' },
  { id: 'qr', label: 'QR Code', icon: 'qr-code-outline', iconActive: 'qr-code' },
];

function suggestedReason(c: SuggestedResult): string {
  if (c.followsYou) return 'Follows you';
  if (!c.mutualName) return '';
  const others = c.mutualCount - 1;
  return others > 0 ? `Followed by ${c.mutualName} and ${others} other${others === 1 ? '' : 's'}` : `Followed by ${c.mutualName}`;
}

function gymReason(c: GymClimberResult): string {
  return `${c.sharedSessions > 1 ? `${c.sharedSessions} sessions at ` : 'Climbs at '}${c.gym}`;
}

const APP_STORE_URL = 'https://apps.apple.com/app/id6762497120';
const INVITE_MESSAGE = `Join me on COCO and track your climbs ${APP_STORE_URL}`;

type FriendWithActivity = FriendProfile & {
  recentClimbCount: number;
};

// ─── FriendDetailView ─────────────────────────────────────────────────────────

const PHOTO_HEIGHT = 220;
// Posts at the top of the feed whose photos download before it's shown.
const PRELOAD_POSTS = 2;

// Videos in the strip get the autoplaying FeedVideo tile instead
function NaturalPhoto(props: { uri: string; initialWidth?: number; onPress: () => void; viewRef?: (el: View | null) => void; suspended?: boolean }) {
  if (isVideoUri(props.uri)) {
    return <FeedVideo uri={props.uri} height={PHOTO_HEIGHT} onPress={props.onPress} viewRef={props.viewRef} suspended={props.suspended} />;
  }
  return <NaturalPhotoImage {...props} />;
}

function NaturalPhotoImage({ uri, initialWidth, onPress, viewRef }: { uri: string; initialWidth?: number; onPress: () => void; viewRef?: (el: View | null) => void }) {
  // Until the photo's real shape is known it holds a portrait-shaped spot, so
  // the post keeps its photo row from the start and nothing below it moves
  // when the photo arrives. Its true width comes from the download itself
  // (onLoad), not a separate size lookup.
  const [imgWidth, setImgWidth] = useState<number | null>(initialWidth ?? null);
  const [failed, setFailed] = useState(false);
  const shownWidth = imgWidth ?? Math.round(PHOTO_HEIGHT * 0.75);

  const { opacity, onDone } = useGroupedPhoto(uri);
  useEffect(() => { if (failed) onDone(); }, [failed]);

  if (failed) return null;
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={onPress}>
      <Animated.View ref={viewRef} style={{ width: shownWidth, height: PHOTO_HEIGHT, borderRadius: 10, overflow: 'hidden', backgroundColor: 'rgba(128,128,128,0.1)', opacity }}>
        <Image
          source={{ uri }}
          style={{ width: shownWidth, height: PHOTO_HEIGHT }}
          resizeMode="cover"
          onLoad={e => {
            const { width: w, height: h } = e.nativeEvent.source ?? {};
            if (!imgWidth && w && h) setImgWidth(Math.round(PHOTO_HEIGHT * w / h));
            onDone();
          }}
          onError={() => setFailed(true)}
        />
      </Animated.View>
    </TouchableOpacity>
  );
}

function ProfileAvatar({ name, avatarUrl, size, colors }: { name: string; avatarUrl: string | null; size: number; colors: any }) {
  const [imgError, setImgError] = useState(false);
  const initials = (name || '?').split(' ').map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);
  const isUrl = avatarUrl && (avatarUrl.startsWith('http://') || avatarUrl.startsWith('https://') || avatarUrl.startsWith('file://'));
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.accentSoft, borderWidth: 2, borderColor: colors.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {isUrl && !imgError
        ? <Image source={{ uri: avatarUrl! }} style={{ width: size, height: size }} onError={() => setImgError(true)} />
        : <Text style={{ color: colors.accent, fontSize: size * 0.32, fontFamily: FONTS.family.bold }}>{initials}</Text>
      }
    </View>
  );
}

type FriendTab = 'progress' | 'activities' | 'trophies' | 'gallery';
const FRIEND_TABS: UnderlineTab<FriendTab>[] = [
  { id: 'progress',   label: 'Progress',   icon: 'stats-chart-outline', iconActive: 'stats-chart' },
  { id: 'activities', label: 'Sessions',   icon: 'list-outline',        iconActive: 'list' },
  { id: 'trophies',   label: 'Awards',     icon: 'trophy-outline',      iconActive: 'trophy' },
  { id: 'gallery',    label: 'Gallery',    icon: 'grid-outline',        iconActive: 'grid' },
];

function FriendDetailView({
  friend,
  onBack,
  isBlocked,
  onBlock,
  onUnblock,
  colors,
  onViewProfile,
}: {
  friend: FriendProfile;
  onBack: () => void;
  isBlocked?: boolean;
  onBlock?: (friendId: string) => void;
  onUnblock?: (friendId: string) => void;
  colors: any;
  onViewProfile?: (friend: FriendProfile) => void;
}) {
  const { user, avatarUrl, localAvatarUri } = useAuth();
  const myAvatar = localAvatarUri ?? avatarUrl;
  const { navigateToSession, viewFriendProfile } = useNav();
  const handleViewProfile = onViewProfile ?? viewFriendProfile;
  const isSelf = user?.id === friend.id;
  const insets = useSafeAreaInsets();
  // Tap the profile photo to see it full-screen (only when there's a real photo, not initials)
  const [avatarViewerOpen, setAvatarViewerOpen] = useState(false);
  const { origins: avatarOrigins, register: registerAvatar } = usePhotoOrigins();
  const avatarPhotoUrl = friend.avatar_url && /^(https?|file):\/\//.test(friend.avatar_url) ? friend.avatar_url : null;
  const scrollRef = useRef<ScrollView>(null);
  const tabBarSpace = useTabBarSpace();
  // Swipe in from the left edge to close the profile (below the back button).
  const edgeSwipe = useEdgeSwipeBack(onBack, { skipTop: insets.top + 56 });
  // The app header is drawn above every screen; without hiding it, it covered
  // this profile's back button and left no way out.
  useHideHeader(true);
  const [climbs, setClimbs] = useState<any[]>([]);
  const [counts, setCounts] = useState<FriendCounts>({ followers: 0, following: 0 });
  const [loadingClimbs, setLoadingClimbs] = useState(true);
  const [friendStatus, setFriendStatus] = useState<'none' | 'pending_sent' | 'pending_received' | 'accepted'>('none');
  const [friendStatusLoaded, setFriendStatusLoaded] = useState(false);
  const [followsYou, setFollowsYou] = useState(false);
  const [friendActionLoading, setFriendActionLoading] = useState(false);
  const [listSheetOpen, setListSheetOpen] = useState(false);
  const [listSheetTab, setListSheetTab] = useState<'following' | 'followers'>('following');
  const [listSheetFollowing, setListSheetFollowing] = useState<FriendProfile[]>([]);
  const [listSheetFollowers, setListSheetFollowers] = useState<FriendProfile[]>([]);
  const [listSheetLoading, setListSheetLoading] = useState(false);
  const [listSheetProfile, setListSheetProfile] = useState<FriendProfile | null>(null);
  // The last profile opened from the list, kept so it stays drawn while its page slides out.
  const lastListProfile = useRef<FriendProfile | null>(null);
  if (listSheetProfile) lastListProfile.current = listSheetProfile;
  const shownListProfile = listSheetProfile ?? lastListProfile.current;
  const [ownDays, setOwnDays] = useState<DaySession[]>([]);
  const [ownStreaks, setOwnStreaks] = useState<Record<string, number>>({});
  // Current weekly streak for the header chip (local for you, from the server for others)
  const [profileStreak, setProfileStreak] = useState(0);
  useEffect(() => {
    if (isSelf) return;
    let cancelled = false;
    getWeekStreak(friend.id).then(n => { if (!cancelled) setProfileStreak(n); });
    return () => { cancelled = true; };
  }, [friend.id, isSelf]);
  const [friendSessions, setFriendSessions] = useState<SessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  // Starts at 30 days so the list covers everything in "Last 30 days"
  const [sessionsDaysLoaded, setSessionsDaysLoaded] = useState(30);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  // Sessions not ended yet — their climbs stay out of the stats and the list
  const [openSessionIds, setOpenSessionIds] = useState<Set<string>>(new Set());
  const canTriggerLoadMoreSessionsRef = useRef(true);
  const loadingMoreSessionsRef = useRef(false);
  const [shareDay, setShareDay] = useState<DaySession | null>(null);
  const [shareFriendEntry, setShareFriendEntry] = useState<SessionSummary | null>(null);
  const [preferredBoulder, setPreferredBoulder] = useState('v-scale');
  const [preferredRope, setPreferredRope] = useState('yds');
  const [bio, setBio] = useState<string | null>(friend.bio ?? null);
  const [profileTab, setProfileTab] = useState<FriendTab>('progress');
  const tabSwipe = useTabSwipe<FriendTab>(FRIEND_TABS.map(t => t.id), profileTab, setProfileTab);
  const [galleryUris, setGalleryUris] = useState<string[] | null>(null);

  // Trophies from the climbs the profile already loads. Session dates come
  // from the climbs too (RLS already decides which of them this viewer sees).
  const achievements = useMemo(() => {
    if (loadingClimbs) return null;
    const rows = climbs.map(achClimbFromRow);
    const sessions = new Map<string, AchSession>();
    for (const c of rows) {
      if (c.sessionId && !sessions.has(c.sessionId)) sessions.set(c.sessionId, { id: c.sessionId, date: c.date });
    }
    return computeAchievements(rows, [...sessions.values()]);
  }, [climbs, loadingClimbs]);

  // Gallery photos load the first time the tab is opened (they need the
  // climb list, which loads with the profile).
  useEffect(() => {
    if (profileTab !== 'gallery' || galleryUris !== null || loadingClimbs) return;
    (isSelf ? getMyGalleryPhotos() : getFriendGalleryPhotos(friend.id, climbs))
      .then(setGalleryUris)
      .catch(() => setGalleryUris([]));
  }, [profileTab, galleryUris, loadingClimbs]);

  useEffect(() => {
    Promise.all([loadClimbs(), loadCounts(), loadFriendStatus(), loadSessions(), loadBio()]).catch(() => {});
  }, []);

  useEffect(() => {
    getPreferredDisplayGrades().then(({ boulder, rope }) => {
      setPreferredBoulder(boulder);
      setPreferredRope(rope);
    });
  }, []);

  async function loadClimbs() {
    setLoadingClimbs(true);
    try {
      const all = await getFriendAllClimbs(friend.id);
      setOpenSessionIds(await getOpenSessionIds(friend.id, all));
      setClimbs(all);
    } catch { setClimbs([]); }
    setLoadingClimbs(false);
  }

  async function loadCounts() {
    try { setCounts(await getFriendCounts(friend.id)); } catch {}
  }

  // Most profile sources (search, follower lists, feed) don't include bio, so fetch it here
  async function loadBio() {
    try { setBio((await getProfileById(friend.id))?.bio ?? null); } catch {}
  }

  async function loadFriendStatus() {
    if (!user) return;
    try {
      const [status, followsMe] = await Promise.all([
        getFriendshipStatus(user.id, friend.id),
        isFollowedBy(user.id, friend.id),
      ]);
      setFriendStatus(status);
      setFollowsYou(followsMe);
    } catch {}
    setFriendStatusLoaded(true);
  }

  // ⋯ menu on someone else's profile: remove follower (only if they follow
  // you), block/unblock, report.
  function openProfileMenu() {
    if (!user) return;
    const buttons: any[] = [];
    if (followsYou) {
      buttons.push({
        text: 'Remove from your followers',
        onPress: () => Alert.alert(
          `Remove ${friend.name}?`,
          "They won't be notified. Your sessions will stop showing in their feed.",
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Remove', style: 'destructive', onPress: async () => {
                try {
                  await removeFollower(user.id, friend.id);
                  setFollowsYou(false);
                  loadCounts();
                } catch {
                  Alert.alert('Error', 'Could not remove follower. Please try again.');
                }
              },
            },
          ],
        ),
      });
    }
    if (isBlocked) {
      if (onUnblock) buttons.push({
        text: 'Unblock',
        onPress: () => Alert.alert(
          `Unblock ${friend.name}?`,
          'They will be able to follow you and appear in search again.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Unblock', onPress: () => onUnblock(friend.id) },
          ],
        ),
      });
    } else if (onBlock) {
      buttons.push({
        text: 'Block', style: 'destructive',
        onPress: () => Alert.alert(
          `Block ${friend.name}?`,
          "They won't appear in your feed.",
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Block', style: 'destructive', onPress: () => onBlock(friend.id) },
          ],
        ),
      });
    }
    buttons.push({
      text: 'Report', style: 'destructive',
      onPress: () => Alert.alert(
        `Report ${friend.name}`,
        'Why are you reporting this account?',
        ['Spam', 'Inappropriate Content', 'Harassment', 'Impersonation'].map(reason => ({
          text: reason,
          onPress: async () => {
            try {
              await reportContent(user.id, friend.id, 'user', friend.id, reason);
              Alert.alert('Report Submitted', 'Thank you. We review all reports within 24 hours.');
            } catch {
              Alert.alert('Error', 'Could not submit report. Please try again.');
            }
          },
        })).concat([{ text: 'Cancel', style: 'cancel' } as any]),
      ),
    });
    buttons.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert(friend.name, undefined, buttons);
  }

  async function loadSessions(days: number = sessionsDaysLoaded, showLoading: boolean = true): Promise<number> {
    if (!user) return 0;
    if (showLoading) setLoadingSessions(true);
    try {
      if (isSelf) {
        const [sessions, allClimbs] = await Promise.all([getAllSessions(), getAllClimbs()]);
        const activeId = getActiveSessionId();
        const daysAgo = new Date();
        daysAgo.setDate(daysAgo.getDate() - days);
        const cutoff = daysAgo.toISOString().slice(0, 10);
        const sessionIdsWithClimbs = new Set(allClimbs.map(c => c.sessionId));
        // From every session, not just the loaded window, so early streak weeks still count
        setOwnStreaks(sessionStreakMap(sessions.filter(s => sessionIdsWithClimbs.has(s.id))));
        setProfileStreak(computeStreak(sessions.filter(s => sessionIdsWithClimbs.has(s.id)).map(s => s.date)).current);
        const result: DaySession[] = sessions
          .filter(s => s.id !== activeId && sessionIdsWithClimbs.has(s.id) && s.date >= cutoff)
          .map(s => ({
            date: s.date,
            sessionId: s.id,
            climbs: orderClimbs(allClimbs.filter(c => c.sessionId === s.id), s.climbOrder),
            startedAt: s.startedAt ?? '',
            lastClimbAt: s.lastClimbAt,
            title: s.title,
            notes: s.notes,
            friends: s.friends,
            location: s.location,
            mediaUris: s.mediaUris && s.mediaUris.length > 0 ? s.mediaUris : s.mediaUri ? [s.mediaUri] : [],
            mediaTypes: s.mediaUris && s.mediaUris.length > 0 ? (s.mediaTypes ?? []) : s.mediaType ? [s.mediaType] : [],
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        setOwnDays(result);
        if (showLoading) setLoadingSessions(false);
        return result.length;
      } else {
        const result = await getFriendSessionSummaries(friend, days);
        setFriendSessions(result);
        if (showLoading) setLoadingSessions(false);
        return result.length;
      }
    } catch {
      if (showLoading) setLoadingSessions(false);
      return 0;
    }
  }

  // Climbs in a session still in progress don't count anywhere on the profile
  // (stats, chart, Sessions list) until it's closed or idle for 1.5 hours.
  const countedClimbs = climbs.filter(c => !c.session_id || !openSessionIds.has(c.session_id));
  // Dates of climbs the Sessions list can show
  const listableClimbDates = countedClimbs
    .map(c => (c.date ?? '').slice(0, 10))
    .filter(Boolean);
  function cutoffFor(days: number) {
    const d = new Date(); d.setDate(d.getDate() - days);
    return d.toISOString().slice(0, 10);
  }
  // Caught up only once the loaded range reaches back past every climb
  const sessionsCaughtUp = !loadingClimbs && !listableClimbDates.some(d => d < cutoffFor(sessionsDaysLoaded));

  async function loadMoreSessions() {
    if (sessionsCaughtUp || loadingMoreSessionsRef.current || !canTriggerLoadMoreSessionsRef.current) return;
    loadingMoreSessionsRef.current = true;
    canTriggerLoadMoreSessionsRef.current = false;
    setLoadingMoreSessions(true);
    // Jump far enough back to reach the next older climb, so gaps of more
    // than a week don't end the list early.
    const cutoff = cutoffFor(sessionsDaysLoaded);
    const nextOlder = listableClimbDates.filter(d => d < cutoff).sort().pop();
    const daysToNext = nextOlder
      ? Math.ceil((Date.now() - new Date(nextOlder + 'T00:00:00').getTime()) / 86400000) + 1
      : 0;
    const next = Math.max(sessionsDaysLoaded + 7, daysToNext);
    setSessionsDaysLoaded(next);
    await loadSessions(next, false);
    setLoadingMoreSessions(false);
    loadingMoreSessionsRef.current = false;
  }

  async function openListSheet(type: 'following' | 'followers') {
    setListSheetTab(type);
    setListSheetOpen(true);
    setListSheetLoading(true);
    setListSheetFollowing([]);
    setListSheetFollowers([]);
    try {
      const [following, followers] = await Promise.all([getFollowing(friend.id), getFollowers(friend.id)]);
      setListSheetFollowing(following);
      setListSheetFollowers(followers);
    } catch {}
    setListSheetLoading(false);
  }

  async function handleFriendAction() {
    if (!user || friendActionLoading) return;
    setFriendActionLoading(true);
    try {
      if (friendStatus === 'none') {
        const { error } = await sendFriendRequest(user.id, friend.id, friend.is_private ?? false);
        if (error) throw new Error(error);
        setFriendStatus(friend.is_private ? 'pending_sent' : 'accepted');
        if (friend.is_private) {
          sendFollowRequestNotification(friend.id, user.id).catch(() => {});
        } else {
          sendNewFollowerNotification(friend.id, user.id).catch(() => {});
        }
      } else if (friendStatus === 'accepted') {
        await removeFriend(user.id, friend.id);
        setFriendStatus('none');
      } else if (friendStatus === 'pending_sent') {
        const confirmed = await new Promise<boolean>(resolve => Alert.alert(
          'Cancel follow request?',
          `${friend.name} won't see your request anymore.`,
          [
            { text: 'Keep', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Cancel Request', style: 'destructive', onPress: () => resolve(true) },
          ],
        ));
        if (confirmed) {
          await removeFriend(user.id, friend.id);
          setFriendStatus('none');
        }
      } else if (friendStatus === 'pending_received') {
        const requests = await getPendingRequests(user.id);
        const req = requests.find(r => r.sender_id === friend.id);
        if (req) {
          await acceptFriendRequest(req.id);
          sendFollowRequestAcceptedNotification(friend.id, user.id).catch(() => {});
        }
        setFriendStatus('accepted');
      }
      await loadCounts();
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Something went wrong.');
    }
    setFriendActionLoading(false);
  }

  const normDate = (d: string) => (d ?? '').slice(0, 10);
  const now = new Date();
  const thirtyDaysAgo = new Date(now); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const monthStart = thirtyDaysAgo.toISOString().slice(0, 10);
  const monthClimbs = countedClimbs.filter(c => normDate(c.date) >= monthStart && !isTrainingClimb(c));
  const monthSends = monthClimbs.filter(c => c.outcome === 'send' || c.outcome === 'flash').length;

  const BOULDER_SYSTEMS = new Set(['v-scale', 'font']);
  function displayGrade(grade: string | null, fromSystem: string | null): string {
    if (!grade || !fromSystem) return grade ?? '—';
    const preferred = BOULDER_SYSTEMS.has(fromSystem) ? preferredBoulder : preferredRope;
    return convertGrade(grade, fromSystem, preferred);
  }

  // Hardest sends by climb type
  const GRADED_TYPES = [
    { id: 'boulder', label: 'Boulder' },
    { id: 'top_rope', label: 'Top Rope' },
    { id: 'sport', label: 'Sport' },
    { id: 'trad', label: 'Trad' },
    { id: 'board', label: 'Board' },
  ];
  const allSends = countedClimbs.filter(c => (c.outcome === 'send' || c.outcome === 'flash') && !isTrainingClimb(c));
  const hardestByType = GRADED_TYPES.map(({ id, label }) => {
    const typeSends = allSends.filter(c => c.type === id && c.grade && c.grade_system && !isCustomGrade(c.grade_system));
    if (typeSends.length === 0) return { label, grade: null };
    // In the viewer's preferred system, like the chart
    const sys = id === 'boulder' || id === 'board' ? preferredBoulder : preferredRope;
    const best = [...typeSends].sort((a, b) => {
      const da = getGradeDifficulty(a.grade, a.grade_system);
      const db = getGradeDifficulty(b.grade, b.grade_system);
      return db - da;
    })[0];
    return { label, grade: convertGrade(best.grade, best.grade_system, sys) };
  });

  // Avg of each session's 3 hardest sends (every session), one series per
  // climb type, as on your own profile.
  const styleCounts = chartStyleCounts(allSends.map(c => ({ type: c.type, system: c.grade_system })));
  const sessionDates = new Map<string, string>();
  countedClimbs.forEach(c => {
    if (!c.session_id) return;
    const d = normDate(c.date);
    const prev = sessionDates.get(c.session_id);
    if (!prev || d < prev) sessionDates.set(c.session_id, d);
  });
  const orderedSessions = [...sessionDates.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const pointsFor = (style: ChartStyle) => orderedSessions
    .map(([sessionId, date]) => {
      const scores = allSends
        .filter(c => c.session_id === sessionId && chartStyleOf(c.type, c.grade_system) === style)
        .map(c => gradeScore(c.grade, c.grade_system))
        .filter(v => v >= 0);
      if (scores.length === 0) return null;
      const avg = topScoresAverage(scores);
      return { date: date.slice(0, 10), avg };
    })
    .filter(Boolean) as GradePoint[];
  const chartSeries: ChartStyleSeries<GradePoint> = Object.fromEntries(CHART_STYLES.map(st => [st.id, pointsFor(st.id)]));
  const showChart = chartStylesWithData(chartSeries).length > 0;

  const friendBtnLabel = friendStatus === 'accepted' ? 'Following'
    : friendStatus === 'pending_sent' ? 'Requested'
    : friendStatus === 'pending_received' ? 'Accept Request'
    : 'Follow';
  const friendBtnFilled = friendStatus === 'none' || friendStatus === 'pending_received';
  // Private profiles stay locked until the follow is accepted (RLS returns no climbs/sessions anyway)
  const isLocked = !isSelf && !!friend.is_private && friendStatus !== 'accepted';
  // Follower/following lists follow the same rule: public profiles are open to anyone,
  // private ones only once you follow them (get_followers/get_following enforce this server-side too)
  const canViewFollowLists = !isLocked;

  const monthName = now.toLocaleString('default', { month: 'long', year: 'numeric' });

  return (
    <View {...edgeSwipe} style={[detailStyles.container, { backgroundColor: colors.bg }]}>

      {/* Swipe sideways to move between Progress / Sessions / Gallery */}
      <View style={{ flex: 1 }} {...tabSwipe.panHandlers}>
      <PhotoClipContext.Provider value={scrollRef}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={[detailStyles.scrollContent, { paddingTop: insets.top + SPACING.xl, paddingBottom: tabBarSpace }]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={e => {
          const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
          const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
          if (distanceFromBottom < 200) {
            if (profileTab === 'activities') loadMoreSessions();
          } else {
            canTriggerLoadMoreSessionsRef.current = true;
          }
        }}
      >

        {/* ── Profile header (account-style) ── */}
        <View style={detailStyles.profileHeader}>
          <View style={detailStyles.profileTop}>
            <TouchableOpacity
              ref={avatarPhotoUrl ? registerAvatar(avatarPhotoUrl, 40) : undefined}
              disabled={!avatarPhotoUrl}
              onPress={() => setAvatarViewerOpen(true)}
              activeOpacity={0.8}
            >
              <ProfileAvatar name={friend.name} avatarUrl={friend.avatar_url} size={80} colors={colors} />
            </TouchableOpacity>
            <View style={detailStyles.profileInfo}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[detailStyles.profileName, { color: colors.textPrimary, flex: 1 }]} numberOfLines={1}>{friend.name}</Text>
                {user && user.id !== friend.id && (
                  <TouchableOpacity
                    onPress={openProfileMenu}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
              </View>
              {friend.username ? <Text style={[detailStyles.profileUsername, { color: colors.textSecondary }]}>@{friend.username}</Text> : null}
              {friend.hometown ? <Text style={[detailStyles.profileHometown, { color: colors.textMuted }]} numberOfLines={1}>{friend.hometown}</Text> : null}
            </View>
          </View>

          {bio ? <Text style={[detailStyles.profileBio, { color: colors.textSecondary }]}>{bio}</Text> : null}

          {/* Streak: its own row between the bio and the counts, same as your own profile */}
          {profileStreak >= MIN_STREAK_WEEKS && !isLocked && (
            <View style={{ alignSelf: 'flex-start' }}>
              <StreakChip weeks={profileStreak} colors={colors} />
            </View>
          )}

          {/* Following / Followers + friend action button */}
          <View style={detailStyles.profileBottom}>
            <View style={detailStyles.countsRow}>
              <TouchableOpacity style={detailStyles.countItem} activeOpacity={canViewFollowLists ? 0.7 : 1} onPress={() => canViewFollowLists && openListSheet('following')}>
                <Text style={[detailStyles.countLabel, { color: colors.textMuted }]}>Following</Text>
                <Text style={[detailStyles.countNumber, { color: canViewFollowLists ? colors.accent : colors.textPrimary }]}>{counts.following}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={detailStyles.countItem} activeOpacity={canViewFollowLists ? 0.7 : 1} onPress={() => canViewFollowLists && openListSheet('followers')}>
                <Text style={[detailStyles.countLabel, { color: colors.textMuted }]}>Followers</Text>
                <Text style={[detailStyles.countNumber, { color: canViewFollowLists ? colors.accent : colors.textPrimary }]}>{counts.followers}</Text>
              </TouchableOpacity>
            </View>
            {user && user.id !== friend.id && (
              <TouchableOpacity
                onPress={handleFriendAction}
                disabled={friendActionLoading}
                activeOpacity={0.7}
                style={[
                  detailStyles.friendBtn,
                  friendBtnFilled
                    ? { backgroundColor: colors.accent, borderColor: colors.accent }
                    : { borderColor: colors.border },
                ]}
              >
                {friendActionLoading
                  ? <ActivityIndicator color={friendBtnFilled ? '#fff' : colors.textPrimary} size="small" />
                  : <Text style={[detailStyles.friendBtnText, { color: friendBtnFilled ? '#fff' : colors.textPrimary }]}>{friendBtnLabel}</Text>
                }
              </TouchableOpacity>
            )}
          </View>
        </View>

        {loadingClimbs || (friend.is_private && !friendStatusLoaded) ? (
          <View style={detailStyles.loadingBox}><ActivityIndicator color={colors.accent} /></View>
        ) : isLocked ? (
          <View style={detailStyles.privateBox}>
            <Ionicons name="lock-closed-outline" size={36} color={colors.textMuted} />
            <Text style={[detailStyles.privateTitle, { color: colors.textPrimary }]}>This account is private</Text>
            <Text style={[detailStyles.privateText, { color: colors.textMuted }]}>
              {friendStatus === 'pending_sent'
                ? `Your follow request is pending. You'll see ${friend.name}'s climbs once they accept.`
                : `Follow ${friend.name} to see their climbs and sessions.`}
            </Text>
          </View>
        ) : (
          <>
          <View style={[detailStyles.statsWrapper, { marginBottom: SPACING.sm }]}>

            {/* ── This Month ── */}
            <Text style={[detailStyles.sectionLabel, { color: colors.textPrimary }]}>LAST 30 DAYS</Text>
            <View style={detailStyles.monthRow}>
              {[
                { label: 'Climbs', value: String(monthClimbs.length) },
                { label: 'Sends', value: String(monthSends) },
              ].map(item => (
                <View key={item.label} style={detailStyles.monthItem}>
                  <Text style={[detailStyles.monthLabel, { color: colors.textMuted }]}>{item.label}</Text>
                  <Text style={[detailStyles.monthValue, { color: colors.textPrimary }]}>{item.value}</Text>
                </View>
              ))}
            </View>
          </View>

          <UnderlineTabs<FriendTab> tabs={FRIEND_TABS} value={profileTab} onChange={setProfileTab} />

          <Animated.View style={tabSwipe.slideStyle}>
          {profileTab === 'gallery' ? (
            <View style={{ marginTop: 2 }}>
              <PhotoGallery
                uris={galleryUris ?? []}
                loading={galleryUris === null}
                emptyText={isSelf ? 'Photos and videos you add to sessions and climbs show up here.' : `${friend.name} hasn't shared any photos or videos yet.`}
              />
            </View>
          ) : profileTab === 'trophies' ? (
            <TrophyCase achievements={achievements} isSelf={isSelf} />
          ) : profileTab === 'progress' ? (
          <View style={[detailStyles.statsWrapper, { marginTop: SPACING.lg }]}>
            {/* ── Avg grade per session ── */}
            {showChart && (
              <>
                <GradeChart
                  title="TOP 3 SENDS AVG"
                  titleStyle={detailStyles.sectionLabel}
                  series={chartSeries}
                  counts={styleCounts}
                  labelSys={{ boulder: preferredBoulder, rope: preferredRope }}
                  colors={colors}
                />
                <View style={[detailStyles.divider, { backgroundColor: colors.border }]} />
              </>
            )}

            {/* ── Hardest Sends ── */}
            <Text style={[detailStyles.sectionLabel, { color: colors.textPrimary }]}>HARDEST SENDS</Text>
            <View style={detailStyles.hardestRow}>
              {hardestByType.map(({ label, grade }) => (
                <View key={label} style={detailStyles.hardestItem}>
                  <Text style={[detailStyles.hardestLabel, { color: colors.textMuted }]}>{label}</Text>
                  <Text style={[detailStyles.hardestGrade, { color: grade ? colors.accent : colors.textMuted }]}>{grade ?? 'N/A'}</Text>
                </View>
              ))}
            </View>

            <View style={[detailStyles.divider, { backgroundColor: colors.border }]} />

            {/* ── Totals ── */}
            <Text style={[detailStyles.sectionLabel, { color: colors.textPrimary }]}>TOTALS</Text>
            <View style={detailStyles.hardestRow}>
              {[
                { label: 'Climbs', value: String(countedClimbs.reduce((s: number, c: any) => s + climbCount(c), 0)) },
                { label: 'Sends', value: String(allSends.length) },
              ].map(item => (
                <View key={item.label} style={detailStyles.hardestItem}>
                  <Text style={[detailStyles.hardestLabel, { color: colors.textMuted }]}>{item.label}</Text>
                  <Text style={[detailStyles.hardestGrade, { color: colors.textPrimary }]}>{item.value}</Text>
                </View>
              ))}
            </View>
          </View>
          ) : (
          <View style={[detailStyles.statsWrapper, { marginTop: SPACING.lg }]}>
            {/* ── Sessions ── */}
            {loadingSessions ? (
              <ActivityIndicator color={colors.accent} style={{ marginVertical: SPACING.lg }} />
            ) : isSelf ? (
              ownDays.length === 0 ? (
                <Text style={[detailStyles.emptyText, { color: colors.textMuted }]}>No sessions logged yet.</Text>
              ) : (
                <>
                  {ownDays.map(day => (
                    <SessionCard
                      key={day.sessionId}
                      day={day}
                      streakWeeks={ownStreaks[day.sessionId]}
                      badges={achievements?.badgesBySession[day.sessionId]}
                      trophies={achievements?.trophiesBySession[day.sessionId]}
                      colors={colors}
                      currentUserId={user?.id}
                      myAvatar={myAvatar}
                      onEdit={() => navigateToSession(day.sessionId)}
                      onShare={() => setShareDay(day)}
                      onViewProfile={handleViewProfile}
                    />
                  ))}
                  {loadingMoreSessions && <ActivityIndicator color={colors.accent} style={{ marginVertical: SPACING.lg }} />}
                  {!loadingMoreSessions && sessionsCaughtUp && (
                    <Text style={[detailStyles.emptyText, { color: colors.textMuted, textAlign: 'center', marginTop: SPACING.md }]}>You're all caught up</Text>
                  )}
                </>
              )
            ) : (
              friendSessions.length === 0 ? (
                <Text style={[detailStyles.emptyText, { color: colors.textMuted }]}>No sessions logged yet.</Text>
              ) : (
                <>
                  {friendSessions.map(entry => (
                    <ActivityCard
                      key={entry.sessionId ?? entry.sessionDate}
                      entry={entry}
                      colors={colors}
                      currentUserId={user?.id}
                      myAvatar={myAvatar}
                      daysBack={sessionsDaysLoaded}
                      displayGrade={displayGrade}
                      onShare={() => setShareFriendEntry(entry)}
                      onViewProfile={handleViewProfile}
                      badges={entry.sessionId ? achievements?.badgesBySession[entry.sessionId] : undefined}
                      trophies={entry.sessionId ? achievements?.trophiesBySession[entry.sessionId] : undefined}
                    />
                  ))}
                  {loadingMoreSessions && <ActivityIndicator color={colors.accent} style={{ marginVertical: SPACING.lg }} />}
                  {!loadingMoreSessions && sessionsCaughtUp && (
                    <Text style={[detailStyles.emptyText, { color: colors.textMuted, textAlign: 'center', marginTop: SPACING.md }]}>You're all caught up</Text>
                  )}
                </>
              )
            )}
          </View>
          )}
          </Animated.View>
          </>
        )}
      </ScrollView>
      </PhotoClipContext.Provider>
      </View>

      {/* The profile scrolls up under the status bar, like the main tabs. */}
      <StatusBarFade />

      {/* Round back button, like the app header's — floats over the profile
          and stays put while it scrolls. */}
      <FloatingBackButton onPress={onBack} style={[detailStyles.backBtn, { top: insets.top + SPACING.sm }]} />

      {avatarViewerOpen && avatarPhotoUrl && (
        <PhotoViewer uris={[avatarPhotoUrl]} initialIndex={0} origins={avatarOrigins} clipTo={scrollRef} onClose={() => setAvatarViewerOpen(false)} />
      )}

      {/* Followers / Following page — slides in like the app's other pages */}
      <PushScreen visible={listSheetOpen} title={friend.name} onBack={() => setListSheetOpen(false)} onDismiss={() => setListSheetProfile(null)}>
        <View style={[{ flexDirection: 'row', paddingHorizontal: SPACING.lg, borderBottomWidth: 1 }, { borderBottomColor: colors.border }]}>
          {(['following', 'followers'] as const).map(tab => (
            <TouchableOpacity key={tab} onPress={() => setListSheetTab(tab)} activeOpacity={0.7} style={{ paddingVertical: SPACING.md, marginRight: SPACING.xl }}>
              <Text style={{ color: listSheetTab === tab ? colors.textPrimary : colors.textMuted, fontFamily: listSheetTab === tab ? FONTS.family.bold : FONTS.family.regular, fontSize: 15 }}>
                {tab === 'following' ? 'Following' : 'Followers'}
              </Text>
              {listSheetTab === tab && <View style={{ height: 2, backgroundColor: colors.accent, borderRadius: 1, marginTop: 4 }} />}
            </TouchableOpacity>
          ))}
        </View>

        {listSheetLoading ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: SPACING.xl }} />
        ) : (() => {
          const list = listSheetTab === 'following' ? listSheetFollowing : listSheetFollowers;
          const emptyText = listSheetTab === 'following' ? 'Not following anyone yet.' : 'No followers yet.';
          return list.length === 0 ? (
            <Text style={{ color: colors.textMuted, textAlign: 'center', marginTop: SPACING.xl }}>{emptyText}</Text>
          ) : (
            <ScrollView contentContainerStyle={{ paddingHorizontal: SPACING.lg, paddingBottom: tabBarSpace }}>
              {list.map(u => (
                <TouchableOpacity
                  key={u.id}
                  onPress={() => setListSheetProfile(u)}
                  activeOpacity={0.75}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.md, paddingVertical: SPACING.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}
                >
                  <ProfileAvatar name={u.name} avatarUrl={u.avatar_url} size={44} colors={colors} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontFamily: FONTS.family.semibold, fontSize: 15 }}>{u.name}</Text>
                    {u.username ? <Text style={{ color: colors.textMuted, fontSize: 13 }}>@{u.username}</Text> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          );
        })()}

        {/* A profile tapped in the list slides in on top; back returns to the list.
            Rendered inside the list page so iOS stacks it on that modal. */}
        <PushScreen
          visible={!!listSheetProfile}
          title=""
          hideHeader
          onBack={() => setListSheetProfile(null)}
          onTabPress={() => { setListSheetProfile(null); setListSheetOpen(false); }}
        >
          {shownListProfile && (
            <FriendDetailView
              key={shownListProfile.id}
              friend={shownListProfile}
              onBack={() => setListSheetProfile(null)}
              colors={colors}
              onViewProfile={setListSheetProfile}
            />
          )}
        </PushScreen>
      </PushScreen>

      <ShareModal
        visible={!!shareDay || !!shareFriendEntry}
        data={
          shareDay
            ? { date: shareDay.date, climbs: shareDay.climbs, location: shareDay.location, title: shareDay.title, climbingWith: shareDay.friends?.map(f => f.name) }
            : shareFriendEntry
            ? {
                date: shareFriendEntry.sessionDate,
                climbs: shareFriendEntry.climbs,
                climbCount: shareFriendEntry.climbCount,
                sendCount: shareFriendEntry.sends,
                flashCount: shareFriendEntry.flashes,
                hardestGrade: shareFriendEntry.hardestGrade,
                climbType: shareFriendEntry.climbType,
                friendName: shareFriendEntry.friend.name,
                location: shareFriendEntry.location,
                title: shareFriendEntry.title,
                climbingWith: shareFriendEntry.partners?.map(p => p.name),
              }
            : null
        }
        accentColor={colors.accent}
        onDismiss={() => { setShareDay(null); setShareFriendEntry(null); }}
      />
    </View>
  );
}

const detailStyles = StyleSheet.create({
  container: { flex: 1 },
  backBtn: { position: 'absolute', left: SPACING.lg, zIndex: 10 },
  scrollContent: { paddingBottom: SPACING.xxl * 2 },

  // Profile header — matches account page
  profileHeader: { flexDirection: 'column', paddingHorizontal: SPACING.xl, paddingTop: SPACING.xxl, paddingBottom: SPACING.xl, gap: SPACING.lg },
  profileTop: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.xl },
  profileInfo: { flex: 1, gap: 2, paddingTop: SPACING.xs },
  profileName: { fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.bold },
  profileUsername: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.medium, marginTop: 1 },
  profileHometown: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, marginTop: 2 },
  profileBio: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, lineHeight: 20 },
  profileBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  countsRow: { flexDirection: 'row', gap: SPACING.xl },
  countItem: { alignItems: 'flex-start' },
  countNumber: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.bold },
  countLabel: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginBottom: 2 },
  friendBtn: { borderWidth: 1.5, borderRadius: 10, paddingVertical: SPACING.sm, paddingHorizontal: SPACING.lg },
  friendBtnText: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.semibold },

  loadingBox: { paddingTop: 60, alignItems: 'center' },
  privateBox: { paddingTop: 60, paddingHorizontal: SPACING.xl, alignItems: 'center', gap: SPACING.sm },
  privateTitle: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },
  privateText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, textAlign: 'center' },

  // Stats wrapper — matches account page padding
  statsWrapper: { marginHorizontal: SPACING.xl, marginBottom: SPACING.xl },
  sectionLabel: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold, letterSpacing: 1, textTransform: 'uppercase', marginBottom: SPACING.sm },
  divider: { height: StyleSheet.hairlineWidth, marginBottom: SPACING.lg },

  // This month
  monthRow: { flexDirection: 'row', gap: SPACING.xxl, marginBottom: SPACING.lg },
  monthItem: { alignItems: 'flex-start' },
  monthValue: { fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.bold },
  monthLabel: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginBottom: 2 },

  // Hardest / Totals
  hardestRow: { flexDirection: 'column', gap: SPACING.sm, marginBottom: SPACING.lg, alignSelf: 'flex-start', minWidth: 180 },
  hardestItem: { flexDirection: 'row', alignItems: 'baseline', gap: SPACING.lg },
  hardestLabel: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, width: 96 },
  hardestGrade: { fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.heavy, letterSpacing: -0.5 },

  // Sessions
  emptyText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
});


// ─── Main FriendsScreen ───────────────────────────────────────────────────────

export default function FriendsScreen() {
  const tabBarSpace = useTabBarSpace();
  const detailTopInset = useDetailTopInset();
  const { colors } = useTheme();
  const { navigate, screen, returnTo, setReturnTo, friendsOpen, openFriends, closeFriends, navCount, tabResetCount, pendingFriendProfile, clearPendingFriendProfile, pendingActivitySessionId, pendingActivityComments, clearPendingActivitySessionId } = useNav();
  const { user, pendingRequestCount, refreshPendingCount, profileName, avatarUrl, localAvatarUri, username } = useAuth();
  const myAvatar = localAvatarUri ?? avatarUrl;
  const insets = useSafeAreaInsets();

  // Activity feed state
  const [activityFeed, setActivityFeed] = useState<SessionSummary[]>([]);
  // What each feed session earned, filled in after the feed shows. Your own
  // posts come from your local history; everyone else's from session_awards
  // (one query for just these posts — see utils/awardsSync.ts).
  const [feedAch, setFeedAch] = useState<Record<string, { badges?: BadgeId[]; trophies?: Trophy[] }>>({});

  async function loadFeedAchievements(entries: SessionSummary[], ownClimbs: AchClimb[], ownSessions: AchSession[]) {
    const map: Record<string, { badges?: BadgeId[]; trophies?: Trophy[] }> = {};
    const own = entries.filter(e => e.sessionId && e.friend.id === user?.id);
    if (own.length) {
      const a = computeAchievements(ownClimbs, ownSessions);
      for (const e of own) map[e.sessionId!] = { badges: a.badgesBySession[e.sessionId!], trophies: a.trophiesBySession[e.sessionId!] };
    }
    const othersIds = entries.filter(e => e.sessionId && e.friend.id !== user?.id).map(e => e.sessionId!);
    Object.assign(map, await getSessionAwards(othersIds));
    setFeedAch(prev => ({ ...prev, ...map }));
  }
  // First load covers a week; scrolling down loads 7 more days at a time
  const [daysLoaded, setDaysLoaded] = useState(7);
  const [loadingMore, setLoadingMore] = useState(false);
  const [caughtUp, setCaughtUp] = useState(false);
  const [preferredBoulder, setPreferredBoulder] = useState('v-scale');
  const [preferredRope, setPreferredRope] = useState('yds');

  const BOULDER_SYSTEMS = new Set(['v-scale', 'font']);
  function displayGrade(grade: string | null, fromSystem: string | null): string {
    if (!grade || !fromSystem) return grade ?? '—';
    const preferred = BOULDER_SYSTEMS.has(fromSystem) ? preferredBoulder : preferredRope;
    return convertGrade(grade, fromSystem, preferred);
  }
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [friends, setFriends] = useState<FriendWithActivity[]>([]);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [blockedByIds, setBlockedByIds] = useState<string[]>([]);

  // Friends manager modal state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [gymClimbers, setGymClimbers] = useState<GymClimberResult[]>([]);
  const [suggested, setSuggested] = useState<SuggestedResult[]>([]);
  const [friendsPageTab, setFriendsPageTab] = useState<FriendsPageTab>('suggested');
  const [followingAll, setFollowingAll] = useState(false);
  // A profile opened from the Friends page slides in on top of it; back slides
  // it away to show the Friends page again (instead of closing and reopening it).
  const [friendsProfile, setFriendsProfile] = useState<FriendProfile | null>(null);
  const [suggestionsRefresh, setSuggestionsRefresh] = useState(0);
  const lastFriendsProfile = useRef<FriendProfile | null>(null);
  if (friendsProfile) lastFriendsProfile.current = friendsProfile;
  const shownFriendsProfile = friendsProfile ?? lastFriendsProfile.current;
  // Invite bar slides away while scrolling down the Friends page, back on scroll up
  const inviteSlide = useRef(new Animated.Value(0)).current; // 0 shown, 1 hidden
  const inviteHiddenRef = useRef(false);
  const friendsScrollY = useRef(0);
  const [inviteBarHeight, setInviteBarHeight] = useState(0);
  const setInviteHidden = useCallback((hidden: boolean) => {
    if (inviteHiddenRef.current === hidden) return;
    inviteHiddenRef.current = hidden;
    Animated.timing(inviteSlide, {
      toValue: hidden ? 1 : 0,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [inviteSlide]);
  function onFriendsPageScroll(e: any) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const y = contentOffset.y;
    const maxY = Math.max(0, contentSize.height - layoutMeasurement.height);
    if (y <= 0) { setInviteHidden(false); friendsScrollY.current = 0; return; }
    if (y >= maxY) { friendsScrollY.current = maxY; return; } // ignore the bottom bounce
    const dy = y - friendsScrollY.current;
    if (dy > 6) setInviteHidden(true);
    else if (dy < -6) setInviteHidden(false);
    friendsScrollY.current = y;
  }
  // Fresh page or tab: show the bar again
  useEffect(() => { setInviteHidden(false); friendsScrollY.current = 0; }, [friendsOpen, friendsPageTab, setInviteHidden]);
  const [searching, setSearching] = useState(false);
  const [sendingRequest, setSendingRequest] = useState<string | null>(null);

  // Requests state
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [actingOnRequest, setActingOnRequest] = useState<string | null>(null);

  // Expandable session cards (activity feed)
  const [expandedSessionKey, setExpandedSessionKey] = useState<string | null>(null);
  const [sessionClimbsMap, setSessionClimbsMap] = useState<Record<string, any[]>>({});
  const [loadingClimbsFor, setLoadingClimbsFor] = useState<string | null>(null);

  // Inline friend profile sub-screen
  const [viewingFriend, setViewingFriend] = useState<FriendProfile | null>(null);
  // A profile draws over every tab, so leaving the tab (e.g. from the tab bar
  // on a followers page) closes it.
  useEffect(() => {
    if (screen !== 'friends') setViewingFriend(null);
  }, [screen]);
  const [friendSource, setFriendSource] = useState<'activity' | 'friends'>('activity');

  // Clear friend/session views on any navigation
  useEffect(() => {
    setViewingFriend(null);
    setViewingSession(null);
  }, [navCount]);

  // Open a profile requested from another screen (e.g. tapping a follower in account)
  useEffect(() => {
    if (pendingFriendProfile && screen === 'friends') {
      setFriendSource('activity');
      setViewingFriend(pendingFriendProfile as FriendProfile);
      clearPendingFriendProfile();
    }
  }, [pendingFriendProfile, screen]);

  // Open a session requested externally (e.g. tapping a notification) by
  // scrolling to its card in the feed, auto-extending the loaded window if
  // it isn't there yet (capped so a stale/deleted session doesn't search
  // forever).
  const cardOffsets = useRef<Record<string, number>>({});
  const scrollToCardTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resolvingSessionRef = useRef<string | null>(null);
  const topInsetRef = useRef(0);
  useEffect(() => {
    if (!pendingActivitySessionId || screen !== 'friends') return;
    const sessionId = pendingActivitySessionId;
    const sessionKey = `sid-${sessionId}`;
    const openComments = pendingActivityComments;
    const existing = activityFeed.find(e => e.sessionId === sessionId);
    if (existing) {
      let attempts = 0;
      const tryScroll = () => {
        const y = cardOffsets.current[sessionKey];
        if (y !== undefined) {
          // The app header floats over the feed, so stop the card just below it
          feedScrollRef.current?.scrollTo({ y: Math.max(0, y - topInsetRef.current - SPACING.sm), animated: true });
          clearPendingActivitySessionId();
          if (openComments) setTimeout(() => openDiscussion(sessionKey, sessionId, false), 350);
        } else if (attempts < 5) {
          attempts += 1;
          scrollToCardTimeoutRef.current = setTimeout(tryScroll, 50);
        } else {
          clearPendingActivitySessionId(); // give up after exhausting retries
        }
      };
      scrollToCardTimeoutRef.current = setTimeout(tryScroll, 50);
      return () => {
        if (scrollToCardTimeoutRef.current) clearTimeout(scrollToCardTimeoutRef.current);
      };
    }
    // Not in the loaded feed: someone you don't follow (an @mention), or older
    // than the feed goes back. Load just that post and open it as a page.
    if (!everLoadedFeedRef.current) return; // wait for the first load to finish
    if (resolvingSessionRef.current === sessionId) return;
    resolvingSessionRef.current = sessionId;
    clearPendingActivitySessionId();
    getSessionSummaryById(sessionId)
      .then(async entry => {
        if (!entry) return;
        await handleOpenSession(entry);
        // Let the post page appear before sliding the comments in over it
        if (openComments) setTimeout(() => openDiscussion(sessionKey, sessionId, false), 350);
      })
      .catch(() => {})
      .finally(() => { resolvingSessionRef.current = null; });
  }, [pendingActivitySessionId, screen, activityFeed]);

  // Tapping Activity tab while already on it returns to main feed
  useEffect(() => {
    if (tabResetCount['friends']) {
      // Already on the main feed: jump back to the top instead.
      if (!viewingFriend && !viewingSession) {
        feedScrollRef.current?.scrollTo({ y: 0, animated: true });
        return;
      }
      setViewingFriend(null);
      setViewingSession(null);
      // This abandons any open profile without going through onBack, so clear
      // returnTo too — otherwise a stale cross-screen value (e.g. from a
      // Sessions-tab visit) could wrongly redirect a later notification-opened
      // profile's back button.
      setReturnTo(null);
    }
  }, [tabResetCount['friends']]);

  // Session detail full-screen view
  // Sessions whose climbs were rearranged, so their graph follows the list (kept with sessionClimbsMap's cache)
  const orderedSessionKeys = useRef(new Set<string>());
  const [viewingSession, setViewingSession] = useState<{ entry: SessionSummary; climbs: any[]; listOrder?: boolean } | null>(null);

  // Likes & comments
  const [likesMap, setLikesMap] = useState<Record<string, SessionLike[]>>({});
  const [commentsMap, setCommentsMap] = useState<Record<string, SessionComment[]>>({});
  const [commentLikesMap, setCommentLikesMap] = useState<Record<string, string[]>>({});
  // The post whose Discussion page is open, and whether to raise the keyboard on it.
  const [discussionKey, setDiscussionKey] = useState<string | null>(null);
  const [discussionFocus, setDiscussionFocus] = useState(false);
  // Keeps the last post drawn while its Discussion page slides away.
  const lastDiscussionEntry = useRef<SessionSummary | null>(null);

  // Photo viewer
  const [viewerPhotos, setViewerPhotos] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const { origins: photoOrigins, register: registerPhoto } = usePhotoOrigins();
  // Climb/lift/hang opened from a session's detail view (read-only)
  const [detailClimb, setDetailClimb] = useState<any | null>(null);

  // Share state
  const [shareEntry, setShareEntry] = useState<SessionSummary | null>(null);
  const feedScrollRef = useRef<ScrollView>(null);
  const sessionDetailScrollRef = useRef<ScrollView>(null);
  const feedScrollY = useRef(0);
  const everLoadedFeedRef = useRef(false);
  const canTriggerLoadMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const SCREEN_WIDTH = Dimensions.get('window').width;
  const SCREEN_HEIGHT = Dimensions.get('window').height;

  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    getPreferredDisplayGrades().then(({ boulder, rope }) => {
      setPreferredBoulder(boulder);
      setPreferredRope(rope);
    });
  }, [screen]);

  // Coming back to Activity: refresh in place when posts are already showing.
  // A spinner here swapped out the feed and slid it back in on every visit.
  // The first load, and a different account signing in, still get the spinner.
  const feedUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user || screen !== 'friends') return;
    const sameUser = feedUserRef.current === user.id;
    feedUserRef.current = user.id;
    loadFeed(undefined, !(sameUser && activityFeed.length > 0));
    loadRequests();
  }, [user?.id, screen]);

  // Keep a stable ref so the callback always calls the latest loadFeed
  // Feed eases up into place after each full load instead of popping in.
  const feedEntrance = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (loadingFeed) { feedEntrance.setValue(0); return; }
    if (activityFeed.length === 0) return;
    Animated.timing(feedEntrance, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [loadingFeed, activityFeed.length > 0]);

  const loadFeedRef = useRef(loadFeed);
  loadFeedRef.current = loadFeed;
  useEffect(() => {
    // Background refreshes (e.g. cloud sync finishing after launch) update the
    // feed in place — no spinner swapping out what's already on screen.
    setFeedRefreshCallback(() => loadFeedRef.current(undefined, false));
    return () => setFeedRefreshCallback(null);
  }, []);

  useEffect(() => {
    if (friendsOpen && user) loadRequests();
  }, [friendsOpen]);

  // The Friends modal is only rendered from the main feed view, so close any
  // open profile/session when it opens (e.g. tapping a follow-request
  // notification while viewing someone's profile).
  useEffect(() => {
    if (!friendsOpen) return;
    setViewingFriend(null);
    setViewingSession(null);
    setReturnTo(null);
  }, [friendsOpen]);




  // ─────────────────────────────────────────────────────────────────────────────

  async function loadFeed(days: number = daysLoaded, showLoading: boolean = true): Promise<number> {
    if (!user) return 0;
    // Friends' climbs are cached per session; drop them so a reload shows edits
    setSessionClimbsMap({});
    if (showLoading) setLoadingFeed(true);
    try {
      const normDate = (d: string) => (d ?? '').slice(0, 10);

      // Network steps run in three rounds; everything in a round goes out at
      // once. Each round costs a full round trip, which on mobile data is the
      // bulk of the wait. (These used to be six rounds, one after another.)
      const [accepted, allSessions, allClimbs, blocked, blockedBy, taggedSessions] = await Promise.all([
        getFollowing(user.id),
        getAllSessions(),
        getAllClimbs(),
        getBlockedUserIds(user.id),
        getBlockedByUserIds(user.id),
        // Sessions where the current user was tagged (even if not following the poster)
        getTaggedSessions(user.id, days),
      ]);
      setBlockedIds(blocked);
      setBlockedByIds(blockedBy);
      const allExcluded = [...new Set([...blocked, ...blockedBy])];
      const acceptedFiltered = accepted.filter(f => !allExcluded.includes(f.id));
      setFriends(acceptedFiltered.map(f => ({ ...f, recentClimbCount: 0 })));

      const summaries: SessionSummary[] = [];

      // Add user's own recent sessions (last `days` days)
      const daysAgo = new Date();
      daysAgo.setDate(daysAgo.getDate() - days);
      const cutoff = daysAgo.toISOString().slice(0, 10);
      const activeSessionId = getActiveSessionId();
      const recentSessions = allSessions.filter(s => normDate(s.date) >= cutoff && s.id !== activeSessionId);
      const selfProfile = { id: user.id, name: 'You', username: username ?? '', avatar_url: myAvatar };

      // Fetch own session/climb media from DB — guaranteed R2 URLs, bypasses stale local cache
      const recentSessionIds = recentSessions.map(s => s.id);
      const validTagged = taggedSessions.filter(({ session: s, profile }) => profile && !allExcluded.includes(s.user_id) && s.user_id !== user.id);
      const taggedSessionIds = validTagged.map(({ session: s }) => s.id);
      const followedIds = acceptedFiltered.map(f => f.id);
      // Own media, tagged-session climbs and followed friends' climbs + sessions
      // don't depend on each other, so they go out together.
      const [{ data: dbOwnSessions }, { data: dbOwnClimbs }, taggedClimbsResult, friendsClimbsRaw, friendsSessionsRaw] = await Promise.all([
        recentSessionIds.length > 0
          ? supabase.from('sessions').select('id, media_uris').in('id', recentSessionIds)
          : Promise.resolve({ data: [] as any[] }),
        recentSessionIds.length > 0
          ? supabase.from('climbs').select('id, media_uris').in('session_id', recentSessionIds)
          : Promise.resolve({ data: [] as any[] }),
        taggedSessionIds.length > 0
          ? supabase.from('climbs').select('*').in('session_id', taggedSessionIds)
          : Promise.resolve({ data: [] as any[] }),
        getFriendsRecentClimbsBatch(followedIds, days),
        getFriendsRecentSessionsBatch(followedIds, days),
      ]);
      const dbSessionMedia: Record<string, string[]> = Object.fromEntries(
        (dbOwnSessions ?? []).map((r: any) => [r.id, ((r.media_uris ?? []) as string[]).filter(u => u.startsWith('http'))])
      );
      const dbClimbMedia: Record<string, string[]> = Object.fromEntries(
        (dbOwnClimbs ?? []).map((r: any) => [r.id, ((r.media_uris ?? []) as string[]).filter(u => u.startsWith('http'))])
      );

      recentSessions.forEach(s => {
        const sessionClimbs = allClimbs.filter(c => c.sessionId === s.id);
        if (sessionClimbs.length === 0) return;
        const sends = sessionClimbs.filter(c => (c.outcome === 'send' || c.outcome === 'flash') && c.type !== 'hangboard' && c.type !== 'lift').length;
        const flashes = sessionClimbs.filter(c => c.outcome === 'flash').length;
        let hardestGrade: string | null = null;
        let hardestGradeSystem: string | null = null;
        let hardestClimb = sessionClimbs[0];
        const gradedClimbs = sessionClimbs.filter(c => (c.outcome === 'send' || c.outcome === 'flash') && c.grade && c.gradeSystem);
        if (gradedClimbs.length > 0) {
          gradedClimbs.sort((a, b) => getGradeDifficulty(b.grade, b.gradeSystem) - getGradeDifficulty(a.grade, a.gradeSystem));
          hardestGrade = gradedClimbs[0].grade;
          hardestGradeSystem = gradedClimbs[0].gradeSystem;
          hardestClimb = gradedClimbs[0];
        }
        // Lift/hangboard-only sessions have no graded climbs, so show their training type instead.
        const climbType = hardestClimb?.type ?? (sessionClimbs.length > 0 && sessionClimbs.every((c: any) => c.type === 'hangboard' || c.type === 'lift') ? sessionClimbs[0].type : undefined);
        const partners = s.friends?.length
          ? s.friends.map((f: any) => {
              const raw = typeof f === 'string' ? { id: f, name: f } : f;
              const match = acceptedFiltered.find(a => a.id === raw.id || a.name?.toLowerCase() === raw.name?.toLowerCase());
              // Prefer the friend's current name, same as we already do for
              // avatar_url — s.friends stores a snapshot taken when they were
              // tagged, so without this a renamed friend shows their old name
              // forever on any session tagged before the rename.
              return { ...raw, name: match?.name ?? raw.name, avatar_url: match?.avatar_url ?? null };
            })
          : undefined;
        // Use local storage directly — same source as sessions.tsx detail view where photos ARE visible.
        // DB R2 URLs are added on top as a supplement (handles cases where local cache is stale).
        const localSessionUris = (s.mediaUris ?? (s.mediaUri ? [s.mediaUri] : [])).filter(u => !isDeadMediaUrl(u));
        const dbSessionUris = (dbSessionMedia[s.id] ?? []).filter(u => !isDeadMediaUrl(u));
        const sessionPhotos = [
          ...new Set([...dbSessionUris, ...localSessionUris]),
          ...sessionClimbs.flatMap(c => {
            const localUris = (c.mediaUris ?? (c.mediaUri ? [c.mediaUri] : [])).filter(u => !isDeadMediaUrl(u));
            const dbUris = (dbClimbMedia[c.id] ?? []).filter(u => !isDeadMediaUrl(u));
            return [...new Set([...dbUris, ...localUris])];
          }),
        ];
        const climbEnvs = [...new Set(sessionClimbs.map(c => c.environment).filter(Boolean))];
        const environment = climbEnvs.length === 1 ? climbEnvs[0] : s.environment;
        summaries.push({ friend: selfProfile, sessionDate: normDate(s.date), sessionId: s.id, sessionTime: sessionStartTime(s.startedAt, sessionClimbs), climbCount: sessionClimbs.reduce((sum: number, c: any) => sum + climbCount(c), 0), sends, flashes, hardestGrade, hardestGradeSystem, environment, climbType, climbs: sessionClimbs, training: trainingKind(sessionClimbs), partners, sessionPhotos: sessionPhotos.length > 0 ? sessionPhotos : undefined, notes: s.notes ?? undefined, title: s.title ?? undefined, location: s.location ?? undefined });
      });

      const taggedClimbsRaw = taggedClimbsResult.data;
      const taggedClimbsMap = new Map<string, any[]>();
      (taggedClimbsRaw ?? []).forEach((c: any) => {
        if (!taggedClimbsMap.has(c.session_id)) taggedClimbsMap.set(c.session_id, []);
        taggedClimbsMap.get(c.session_id)!.push(c);
      });

      const climbsByFriend = new Map<string, any[]>();
      friendsClimbsRaw.forEach((c: any) => {
        if (!climbsByFriend.has(c.user_id)) climbsByFriend.set(c.user_id, []);
        climbsByFriend.get(c.user_id)!.push(c);
      });
      // Finished sessions only: ended, or idle 1.5h since the last climb
      const friendsSessionsDone = finishedSessions(friendsSessionsRaw, friendsClimbsRaw);
      const sessionsByFriend = new Map<string, any[]>();
      friendsSessionsDone.forEach((s: any) => {
        if (!sessionsByFriend.has(s.user_id)) sessionsByFriend.set(s.user_id, []);
        sessionsByFriend.get(s.user_id)!.push(s);
      });

      // Batch-fetch every partner profile referenced by any tagged session or any followed
      // friend's session in one query, instead of one query per session
      const allPartnerIds = new Set<string>();
      validTagged.forEach(({ session: s }) => {
        (s.friends ?? []).forEach((f: any) => allPartnerIds.add(f.id));
      });
      friendsSessionsDone.forEach((s: any) => {
        (s.friends ?? []).forEach((f: any) => allPartnerIds.add(f.id));
      });
      let partnerProfileMap = new Map<string, any>();
      if (allPartnerIds.size > 0) {
        const { data: partnerProfiles } = await supabase.from('profiles').select('id, name, avatar_url').in('id', [...allPartnerIds]);
        partnerProfileMap = new Map((partnerProfiles ?? []).map((p: any) => [p.id, p]));
      }

      for (const { session: s, profile } of validTagged) {
        const climbs = taggedClimbsMap.get(s.id) ?? [];
        if (climbs.length === 0) continue;
        const sends = climbs.filter((c: any) => (c.outcome === 'send' || c.outcome === 'flash') && c.type !== 'hangboard' && c.type !== 'lift').length;
        const flashes = climbs.filter((c: any) => c.outcome === 'flash').length;
        const gradedClimbs = climbs.filter((c: any) => (c.outcome === 'send' || c.outcome === 'flash') && c.grade && c.grade_system);
        let hardestGrade: string | null = null;
        let hardestGradeSystem: string | null = null;
        if (gradedClimbs.length > 0) {
          gradedClimbs.sort((a: any, b: any) => getGradeDifficulty(b.grade, b.grade_system) - getGradeDifficulty(a.grade, a.grade_system));
          hardestGrade = gradedClimbs[0].grade;
          hardestGradeSystem = gradedClimbs[0].grade_system;
        }
        const sessionPhotos = [
          ...((s.media_uris ?? []) as string[]).filter((u: string) => u.startsWith('http') && !isDeadMediaUrl(u)),
          ...climbs.flatMap((c: any) => (c.media_uris ?? (c.media_uri ? [c.media_uri] : [])) as string[]).filter((u: string) => u.startsWith('http') && !isDeadMediaUrl(u)),
        ];
        const rawFriends: { id: string; name: string }[] = s.friends ?? [];
        const partnerIds = rawFriends.map((f: any) => f.id).filter((id: string) => id !== s.user_id);
        let partners: { id: string; name: string; avatar_url: string | null }[] | undefined;
        if (partnerIds.length > 0) {
          partners = rawFriends.map((f: any) => ({
            id: f.id,
            name: partnerProfileMap.get(f.id)?.name ?? f.name,
            avatar_url: partnerProfileMap.get(f.id)?.avatar_url ?? null,
          }));
        }
        summaries.push({
          friend: profile,
          sessionDate: normDate(s.date),
          sessionTime: sessionStartTime(s.started_at, climbs),
          climbCount: climbs.reduce((sum: number, c: any) => sum + climbCount(c), 0),
          sends,
          flashes,
          hardestGrade,
          hardestGradeSystem,
          environment: s.environment ?? 'indoor',
          climbType: climbs[0]?.type ?? undefined,
          climbs: climbs.map(toShareClimb),
          training: trainingKind(climbs),
          sessionPhotos: sessionPhotos.length > 0 ? sessionPhotos : undefined,
          sessionId: s.id,
          partners,
          notes: s.notes ?? undefined,
          title: s.title ?? undefined,
          location: s.location ?? undefined,
        });
      }

      // Add friends' recent sessions
      for (const f of acceptedFiltered) {
        try {
          const climbs = climbsByFriend.get(f.id) ?? [];
          const friendSessions = sessionsByFriend.get(f.id) ?? [];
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

          // friendSessions only contains finished sessions (ended, or idle 1.5h).
          // Climbs whose session_id isn't in that set belong to a session still in progress —
          // exclude them so open sessions don't leak into the activity feed.
          const endedSessionIds = new Set(friendSessions.map((s: any) => s.id));
          const eligibleClimbs = climbs.filter((c: any) => !c.session_id || endedSessionIds.has(c.session_id));
          if (eligibleClimbs.length === 0) continue;

          // Build a date→sessionId lookup from the fetched sessions so climbs
          // that are missing session_id can still be bucketed into the right session.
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
            const gradedClimbs = sessionClimbs.filter((c: any) => (c.outcome === 'send' || c.outcome === 'flash') && c.grade && c.grade_system);
            if (gradedClimbs.length > 0) {
              gradedClimbs.sort((a: any, b: any) => getGradeDifficulty(b.grade, b.grade_system) - getGradeDifficulty(a.grade, a.grade_system));
              hardestGrade = gradedClimbs[0].grade;
              hardestGradeSystem = gradedClimbs[0].grade_system;
              hardestClimb = gradedClimbs[0];
            }
            const friendSessionId = sessionClimbs[0]?.session_id ?? undefined;
            // Use the session record's date (local date when created) rather than the
            // first climb's UTC timestamp, which can cross a date boundary for users
            // in non-UTC timezones.
            const sessionDate = (friendSessionId ? sessionDateMap.get(friendSessionId) : undefined) ?? normDate(sessionClimbs[0].date);
            const environment = sessionClimbs[0]?.environment ?? 'indoor';
            const firstClimbTime = sessionStartTime(friendSessionId ? sessionStartedAtMap.get(friendSessionId) : undefined, sessionClimbs);
            // Lift/hangboard-only sessions have no graded climbs, so show their training type instead.
            const climbType = hardestClimb?.type ?? (sessionClimbs.length > 0 && sessionClimbs.every((c: any) => c.type === 'hangboard' || c.type === 'lift') ? sessionClimbs[0].type : undefined);
            const climbPhotos = sessionClimbs.flatMap((c: any) => c.media_uris ?? (c.media_uri ? [c.media_uri] : [])).filter((u: string) => u.startsWith('http') && !isDeadMediaUrl(u));
            const sessionLevelPhotos = (friendSessionId ? (sessionMediaMap.get(friendSessionId) ?? []) : []).filter((u: string) => !isDeadMediaUrl(u));
            const sessionPhotos = [...sessionLevelPhotos, ...climbPhotos];
            const rawFriends: { id: string; name: string }[] = friendSessionId ? (sessionFriendsMap.get(friendSessionId) ?? []) : [];
            const partnerIds = rawFriends.map((p: any) => p.id).filter((id: string) => id !== f.id);
            let partners: { id: string; name: string; avatar_url: string | null }[] | undefined;
            if (partnerIds.length > 0) {
              partners = rawFriends.map((p: any) => ({ id: p.id, name: partnerProfileMap.get(p.id)?.name ?? p.name, avatar_url: partnerProfileMap.get(p.id)?.avatar_url ?? null }));
            }
            const sessionNotes = friendSessionId ? (sessionNotesMap.get(friendSessionId) ?? undefined) : undefined;
            const sessionTitle = friendSessionId ? (sessionTitleMap.get(friendSessionId) ?? undefined) : undefined;
            const sessionLocation = friendSessionId ? (sessionLocationMap.get(friendSessionId) ?? undefined) : undefined;
            summaries.push({ friend: f, sessionDate, sessionTime: firstClimbTime, climbCount: sessionClimbs.reduce((sum: number, c: any) => sum + climbCount(c), 0), sends, flashes, hardestGrade, hardestGradeSystem, environment, climbType, climbs: sessionClimbs.map(toShareClimb), training: trainingKind(sessionClimbs), sessionPhotos: sessionPhotos.length > 0 ? sessionPhotos : undefined, sessionId: friendSessionId, partners, notes: sessionNotes, title: sessionTitle, location: sessionLocation });
          }
        } catch { continue; }
      }
      summaries.sort((a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime());
      // Deduplicate by key to prevent React key collisions
      const seen = new Set<string>();
      const deduped = summaries.filter(e => {
        const k = e.sessionId ? `sid-${e.sessionId}` : `fid-${e.friend.id}|${e.sessionDate}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      // A quiet week shouldn't look like an empty feed: reach back two weeks
      // before showing anything (while the spinner is still up, so no jump).
      if (deduped.length === 0 && days < 14) {
        setDaysLoaded(14);
        return loadFeed(14, showLoading);
      }
      // The first posts' photos are downloaded before the feed shows, so they
      // appear with it. Later posts' photos are NOT queued here: iOS only
      // loads a few images at a time, and queuing every photo in the feed up
      // front made the avatars, the applaud icon and the top post's photos
      // wait behind them (blank on screen). They load in screen order as
      // their posts render, and hold their space until then (NaturalPhoto).
      const topUris = [...new Set(deduped.slice(0, PRELOAD_POSTS).flatMap(e => e.sessionPhotos ?? []))].filter(u => !isVideoUri(u)); // FeedVideo loads its own
      const widthCache: Record<string, number> = {};
      const feedSessionIds = deduped.map(e => e.sessionId).filter((id): id is string => !!id);
      // Likes and comments load alongside the photos, so each post shows
      // up complete instead of its buttons and counts filling in afterward.
      const [, socialBySession, streaks] = await Promise.all([
        // Capped so a slow connection can't hold the whole feed back.
        Promise.race([
          preloadPhotos(topUris, PHOTO_HEIGHT).then(w => { Object.assign(widthCache, w); }),
          new Promise<void>(resolve => setTimeout(resolve, 1500)),
        ]),
        getSocialForSessions(feedSessionIds).catch(() => ({ likes: {}, comments: {} } as Awaited<ReturnType<typeof getSocialForSessions>>)),
        getSessionStreaks(feedSessionIds),
      ]);
      const social = feedSessionIds.map(id => ({
        key: `sid-${id}`,
        likes: socialBySession.likes[id] ?? ([] as SessionLike[]),
        comments: socialBySession.comments[id] ?? ([] as SessionComment[]),
      }));
      const commentIds = social.flatMap(x => x.comments.map(c => c.id));
      const commentLikes = commentIds.length > 0 ? await getCommentLikes(commentIds).catch(() => ({})) : {};
      const dedupedWithWidths = deduped.map(e => ({
        ...e,
        streakWeeks: e.sessionId ? streaks[e.sessionId] : undefined,
        photoWidths: e.sessionPhotos ? Object.fromEntries(e.sessionPhotos.filter(u => widthCache[u]).map(u => [u, widthCache[u]])) : undefined,
      }));
      // Set together so the feed renders once, complete.
      setLikesMap(prev => ({ ...prev, ...Object.fromEntries(social.map(x => [x.key, x.likes])) }));
      setCommentsMap(prev => ({ ...prev, ...Object.fromEntries(social.map(x => [x.key, x.comments])) }));
      setCommentLikesMap(prev => ({ ...prev, ...commentLikes }));
      setActivityFeed(dedupedWithWidths);
      // Not awaited: the feed shows now, achievements fill in when ready
      loadFeedAchievements(dedupedWithWidths, allClimbs, allSessions).catch(() => {});
      everLoadedFeedRef.current = true;
      if (showLoading) setLoadingFeed(false);
      return dedupedWithWidths.length;
    } catch {
      if (showLoading) setActivityFeed([]);
      everLoadedFeedRef.current = true;
      if (showLoading) setLoadingFeed(false);
      return 0;
    }
  }

  async function loadMoreFeed() {
    if (loadingMoreRef.current || !canTriggerLoadMoreRef.current) return;
    loadingMoreRef.current = true;
    canTriggerLoadMoreRef.current = false;
    setLoadingMore(true);
    const prevCount = activityFeed.length;
    const next = daysLoaded + 7;
    setDaysLoaded(next);
    const newCount = await loadFeed(next, false);
    setCaughtUp(newCount <= prevCount);
    setLoadingMore(false);
    loadingMoreRef.current = false;
  }

  async function loadRequests() {
    if (!user) return;
    setLoadingRequests(true);
    try {
      const pending = await getPendingRequests(user.id);
      setRequests(pending);
      // Badge count is otherwise only fetched at login, so requests that arrive mid-session never show
      refreshPendingCount().catch(() => {});
    } catch {
      setRequests([]);
    }
    setLoadingRequests(false);
  }

  // Suggested + Your Gym lists — loaded each time the Friends page opens
  useEffect(() => {
    if (!user || !friendsOpen) return;
    let cancelled = false;
    const hidden = new Set([...blockedIds, ...blockedByIds]);
    getClimbersAtMyGyms().then(list => {
      if (cancelled) return;
      const out = list.filter(c => !hidden.has(c.id)).map(c => ({ ...c, friendshipStatus: 'none' as const }));
      setGymClimbers(out);
    }).catch(() => {});
    getSuggestedClimbers().then(list => {
      if (cancelled) return;
      const out = list.filter(c => !hidden.has(c.id)).map(c => ({ ...c, friendshipStatus: 'none' as const }));
      setSuggested(out);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [user, friendsOpen, blockedIds, blockedByIds, suggestionsRefresh]);

  // Search with debounce
  useEffect(() => {
    if (!user || !friendsOpen) return;
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(async () => {
      try {
        const excludeFromSearch = [...new Set([...blockedIds, ...blockedByIds])];
        const results = await searchByUsername(searchQuery.trim().replace(/^@/, ''), user.id, excludeFromSearch);
        const withStatus: SearchResult[] = await Promise.all(
          results.map(async (r) => {
            try {
              const status = await getFriendshipStatus(user.id, r.id);
              return { ...r, friendshipStatus: status };
            } catch {
              return { ...r, friendshipStatus: 'none' as const };
            }
          })
        );
        setSearchResults(withStatus);
      } catch {
        setSearchResults([]);
      }
      setSearching(false);
    }, 500);
    return () => { if (searchDebounce.current) clearTimeout(searchDebounce.current); };
  }, [searchQuery, user, friendsOpen, blockedIds, blockedByIds]);

  async function handleSendRequest(receiverId: string) {
    if (!user) return;
    setSendingRequest(receiverId);
    try {
      const target = searchResults.find(r => r.id === receiverId) ?? gymClimbers.find(r => r.id === receiverId) ?? suggested.find(r => r.id === receiverId);
      const isPrivate = target?.is_private ?? false;
      const { error } = await sendFriendRequest(user.id, receiverId, isPrivate);
      if (error) Alert.alert('Error', error);
      else {
        const newStatus = isPrivate ? 'pending_sent' as const : 'accepted' as const;
        setSearchResults(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: newStatus } : r));
        setGymClimbers(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: newStatus } : r));
        setSuggested(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: newStatus } : r));
        if (isPrivate) {
          sendFollowRequestNotification(receiverId, user.id).catch(() => {});
        } else {
          sendNewFollowerNotification(receiverId, user.id).catch(() => {});
        }
      }
    } catch {
      Alert.alert('Error', 'Failed to follow user.');
    }
    setSendingRequest(null);
  }

  // Follows everyone in a suggestion list not followed yet (all are public, so no requests)
  async function handleFollowAll(list: SearchResult[]) {
    if (!user || followingAll) return;
    const targets = list.filter(c => c.friendshipStatus === 'none');
    if (targets.length === 0) return;
    setFollowingAll(true);
    for (const t of targets) {
      const { error } = await sendFriendRequest(user.id, t.id, false).catch(() => ({ error: 'failed' }));
      if (!error) {
        const mark = <T extends SearchResult>(prev: T[]) => prev.map(r => r.id === t.id ? { ...r, friendshipStatus: 'accepted' as const } : r);
        setGymClimbers(mark);
        setSuggested(mark);
        sendNewFollowerNotification(t.id, user.id).catch(() => {});
      }
    }
    setFollowingAll(false);
  }

  // One suggestion row: avatar, name, hometown, why we're suggesting them, Follow
  function renderSuggestionRow(item: SearchResult, reason: string) {
    return (
      <TouchableOpacity
        key={item.id}
        style={styles.personRow}
        onPress={() => setFriendsProfile(item)}
        activeOpacity={0.75}
      >
        <ProfileAvatar name={item.name} avatarUrl={item.avatar_url ?? null} size={52} colors={colors} />
        <View style={styles.personInfo}>
          <Text style={[styles.personRowName, { color: colors.textPrimary }]} numberOfLines={1}>{item.name}</Text>
          {item.hometown ? (
            <Text style={[styles.personRowSub, { color: colors.textSecondary }]} numberOfLines={1}>{item.hometown}</Text>
          ) : null}
          {reason ? <Text style={[styles.personRowReason, { color: colors.textMuted }]} numberOfLines={1}>{reason}</Text> : null}
        </View>
        {renderAddFriendButton(item)}
      </TouchableOpacity>
    );
  }

  // Count header + Follow All + rows, or an empty message
  function renderSuggestionList<T extends SearchResult>(list: T[], reason: (c: T) => string, empty: string, hint: string) {
    if (list.length === 0) return (
      <View style={styles.emptyStateContainer}>
        <Text style={[styles.emptyStateText, { color: colors.textSecondary }]}>{empty}</Text>
        <Text style={[styles.suggestHint, { color: colors.textMuted }]}>{hint}</Text>
      </View>
    );
    const unfollowed = list.filter(c => c.friendshipStatus === 'none').length;
    return (
      <View>
        <View style={styles.suggestHeader}>
          <Text style={[styles.sectionLabel, { color: colors.textMuted, marginBottom: 0, flex: 1 }]}>
            {list.length} {list.length === 1 ? 'CLIMBER' : 'CLIMBERS'} TO FOLLOW
          </Text>
          {unfollowed > 1 && (
            <TouchableOpacity style={[styles.followPill, { borderColor: colors.accent }]} onPress={() => handleFollowAll(list)} disabled={followingAll} activeOpacity={0.7}>
              {followingAll
                ? <ActivityIndicator color={colors.accent} size="small" />
                : <Text style={[styles.followPillText, { color: colors.accent }]}>Follow All</Text>}
            </TouchableOpacity>
          )}
        </View>
        {list.map(item => renderSuggestionRow(item, reason(item)))}
      </View>
    );
  }

  function handleCancelRequest(receiverId: string) {
    if (!user) return;
    const target = searchResults.find(r => r.id === receiverId) ?? gymClimbers.find(r => r.id === receiverId) ?? suggested.find(r => r.id === receiverId);
    Alert.alert(
      'Cancel follow request?',
      `${target?.name ?? 'They'} won't see your request anymore.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Cancel Request',
          style: 'destructive',
          onPress: async () => {
            setSendingRequest(receiverId);
            try {
              await removeFriend(user.id, receiverId);
              setSearchResults(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: 'none' } : r));
              setGymClimbers(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: 'none' } : r));
              setSuggested(prev => prev.map(r => r.id === receiverId ? { ...r, friendshipStatus: 'none' } : r));
            } catch {
              Alert.alert('Error', 'Failed to cancel request.');
            }
            setSendingRequest(null);
          },
        },
      ],
    );
  }

  async function handleAccept(requestId: string) {
    setActingOnRequest(requestId);
    try {
      const req = requests.find(r => r.id === requestId);
      await acceptFriendRequest(requestId);
      setRequests(prev => prev.filter(r => r.id !== requestId));
      await refreshPendingCount();
      loadFeed();
      if (req && user) {
        sendFollowRequestAcceptedNotification(req.sender_id, user.id).catch(() => {});
      }
    } catch {
      Alert.alert('Error', 'Failed to accept request.');
    }
    setActingOnRequest(null);
  }

  async function handleDecline(requestId: string) {
    setActingOnRequest(requestId);
    try {
      await declineFriendRequest(requestId);
      setRequests(prev => prev.filter(r => r.id !== requestId));
      await refreshPendingCount();
    } catch {
      Alert.alert('Error', 'Failed to decline request.');
    }
    setActingOnRequest(null);
  }

  async function handleRemoveFriend(friendId: string, friendName: string) {
    if (!user) return;
    Alert.alert('Remove Friend', `Remove ${friendName} from your friends?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await removeFriend(user.id, friendId);
            setFriends(prev => prev.filter(f => f.id !== friendId));
            setActivityFeed(prev => prev.filter(e => e.friend.id !== friendId));
          } catch {
            Alert.alert('Error', 'Failed to remove friend.');
          }
        },
      },
    ]);
  }

  function openFriendProfile(friend: FriendProfile, source: 'activity' | 'friends' = 'activity') {
    setReturnTo(null);
    setFriendSource(source);
    setViewingFriend(friend);
  }

  async function handleToggleSession(entry: SessionSummary) {
    const sessionKey = entry.sessionId ? `sid-${entry.sessionId}` : `fid-${entry.friend.id}|${entry.sessionDate}`;
    if (expandedSessionKey === sessionKey) {
      setExpandedSessionKey(null);
      return;
    }
    setExpandedSessionKey(sessionKey);
    // Own sessions always re-read local storage (cheap, and the cached copy goes
    // stale as soon as a climb is edited — e.g. a routine added after first viewing)
    if (!sessionClimbsMap[sessionKey] || entry.friend.id === user?.id) {
      setLoadingClimbsFor(sessionKey);
      try {
        let mapped: any[];
        let order: string[] | null = null;
        if (entry.friend.id === user?.id) {
          // Own session — load from local storage by sessionId
          const [localClimbs, localSessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
          order = (entry.sessionId && localSessions.find(s => s.id === entry.sessionId)?.climbOrder) || null;
          mapped = entry.sessionId
            ? localClimbs.filter(c => c.sessionId === entry.sessionId)
            : localClimbs.filter(c => (c.date ?? '').slice(0, 10) === entry.sessionDate);
        } else {
          const [climbs, savedOrder] = await Promise.all([
            getFriendRecentClimbs(entry.friend.id, daysLoaded),
            entry.sessionId ? getSessionClimbOrder(entry.sessionId).catch(() => null) : Promise.resolve(null),
          ]);
          order = savedOrder;
          const normDate = (d: string) => (d ?? '').slice(0, 10);
          // Prefer session_id match over date match — date filtering breaks when climb
          // timestamps cross a UTC date boundary vs the session's local date.
          const sessionClimbs = entry.sessionId
            ? climbs.filter((c: any) => c.session_id === entry.sessionId)
            : climbs.filter((c: any) => normDate(c.date) === normDate(entry.sessionDate));
          mapped = sessionClimbs.map((c: any) => ({
            id: c.id,
            date: c.date,
            sessionId: c.session_id,
            type: c.type,
            outcome: c.outcome,
            styles: c.styles ?? [],
            environment: c.environment,
            grade: c.grade,
            gradeSystem: c.grade_system,
            routeName: c.route_name,
            holdColor: c.hold_color,
            boardName: c.board_name ?? undefined,
            boardAngle: c.board_angle ?? undefined,
            location: c.location,
            notes: c.notes,
            routine: c.routine ?? undefined,
            attempts: c.attempts,
            mediaUri: c.media_uri,
            mediaType: c.media_type,
            mediaUris: c.media_uris ?? (c.media_uri ? [c.media_uri] : undefined),
            mediaTypes: c.media_types ?? (c.media_type ? [c.media_type] : undefined),
            projectId: c.project_id,
            projectName: c.project_name,
          }));
        }
        // In the order the owner arranged them, when they have
        mapped = orderClimbs(mapped, order);
        if (order?.length) orderedSessionKeys.current.add(sessionKey); else orderedSessionKeys.current.delete(sessionKey);
        setSessionClimbsMap(prev => ({ ...prev, [sessionKey]: mapped }));
      } catch {
        setSessionClimbsMap(prev => ({ ...prev, [sessionKey]: [] }));
      }
      setLoadingClimbsFor(null);
    }
  }

  async function handleOpenSession(entry: SessionSummary) {
    const sessionKey = entry.sessionId ? `sid-${entry.sessionId}` : `fid-${entry.friend.id}|${entry.sessionDate}`;
    // Posts outside the feed have no likes/comments loaded yet
    if (entry.sessionId && !likesMap[sessionKey]) loadLikesAndComments(sessionKey, entry.sessionId);
    let climbs = entry.friend.id === user?.id ? undefined : sessionClimbsMap[sessionKey];
    if (!climbs) {
      setLoadingClimbsFor(sessionKey);
      try {
        let mapped: any[];
        let order: string[] | null = null;
        if (entry.friend.id === user?.id) {
          const [localClimbs, localSessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
          order = (entry.sessionId && localSessions.find(s => s.id === entry.sessionId)?.climbOrder) || null;
          mapped = entry.sessionId
            ? localClimbs.filter(c => c.sessionId === entry.sessionId)
            : localClimbs.filter(c => (c.date ?? '').slice(0, 10) === entry.sessionDate);
        } else {
          // Far enough back to reach this post, even if it's older than the feed.
          // Plus the order the owner arranged the climbs in, if they did.
          const [fetched, savedOrder] = await Promise.all([
            getFriendRecentClimbs(entry.friend.id, Math.max(daysLoaded, daysSinceSession(entry.sessionDate))),
            entry.sessionId ? getSessionClimbOrder(entry.sessionId).catch(() => null) : Promise.resolve(null),
          ]);
          order = savedOrder;
          const normDate = (d: string) => (d ?? '').slice(0, 10);
          mapped = fetched
            .filter((c: any) => entry.sessionId ? c.session_id === entry.sessionId : normDate(c.date) === normDate(entry.sessionDate))
            .map((c: any) => ({
              id: c.id, date: c.date, sessionId: c.session_id,
              type: c.type, outcome: c.outcome, styles: c.styles ?? [],
              environment: c.environment, grade: c.grade, gradeSystem: c.grade_system,
              routeName: c.route_name, holdColor: c.hold_color, location: c.location, notes: c.notes, routine: c.routine ?? undefined,
              boardName: c.board_name ?? undefined, boardAngle: c.board_angle ?? undefined,
              attempts: c.attempts, mediaUri: c.media_uri, mediaType: c.media_type,
              mediaUris: c.media_uris ?? (c.media_uri ? [c.media_uri] : undefined),
              mediaTypes: c.media_types ?? (c.media_type ? [c.media_type] : undefined),
              projectId: c.project_id, projectName: c.project_name,
            }));
        }
        mapped = orderClimbs(mapped, order);
        if (order?.length) orderedSessionKeys.current.add(sessionKey); else orderedSessionKeys.current.delete(sessionKey);
        setSessionClimbsMap(prev => ({ ...prev, [sessionKey]: mapped }));
        climbs = mapped;
      } catch {
        climbs = [];
      }
      setLoadingClimbsFor(null);
    }
    setViewingSession({ entry, climbs, listOrder: orderedSessionKeys.current.has(sessionKey) });
  }

  async function loadLikesAndComments(sessionKey: string, sessionId: string) {
    const [likes, comments] = await Promise.all([
      getSessionLikes(sessionId),
      getSessionComments(sessionId),
    ]);
    setLikesMap(prev => ({ ...prev, [sessionKey]: likes }));
    setCommentsMap(prev => ({ ...prev, [sessionKey]: comments }));
    if (comments.length > 0) {
      const commentLikes = await getCommentLikes(comments.map(c => c.id));
      setCommentLikesMap(prev => ({ ...prev, ...commentLikes }));
    }
  }

  async function handleCommentLike(commentId: string, sessionId: string) {
    if (!user) return;
    const likedBy = commentLikesMap[commentId] ?? [];
    const alreadyLiked = likedBy.includes(user.id);
    if (alreadyLiked) {
      await unlikeComment(commentId, user.id);
      setCommentLikesMap(prev => ({ ...prev, [commentId]: likedBy.filter(id => id !== user.id) }));
    } else {
      await likeComment(commentId, user.id);
      setCommentLikesMap(prev => ({ ...prev, [commentId]: [...likedBy, user.id] }));
      const allComments = Object.values(commentsMap).flat();
      const comment = allComments.find(c => c.id === commentId);
      if (comment && comment.user_id !== user.id) {
        sendCommentLikeNotification(comment.user_id, user.id, sessionId, commentId).catch(() => {});
      }
    }
  }

  function handleLike(sessionKey: string, sessionId: string) {
    if (!user) return;
    const likes = likesMap[sessionKey] ?? [];
    const alreadyLiked = likes.some(l => l.user_id === user.id);

    // Optimistic update — show result immediately
    const optimistic = alreadyLiked
      ? likes.filter(l => l.user_id !== user.id)
      : [...likes, { user_id: user.id, session_id: sessionId, created_at: new Date().toISOString() } as SessionLike];
    setLikesMap(prev => ({ ...prev, [sessionKey]: optimistic }));

    // Fire API call in background
    if (alreadyLiked) {
      unlikeSession(sessionId, user.id).catch(() => {
        setLikesMap(prev => ({ ...prev, [sessionKey]: likes }));
      });
    } else {
      likeSession(sessionId, user.id).catch(() => {
        setLikesMap(prev => ({ ...prev, [sessionKey]: likes }));
      });
      const entry = findPostEntry(sessionId);
      if (entry && entry.friend.id !== user.id) {
        sendLikeNotification(entry.friend.id, user.id, sessionId).catch(() => {});
      }
    }
  }

  async function handleDeleteComment(sessionKey: string, sessionId: string, commentId: string) {
    await deleteSessionComment(commentId);
    const updated = await getSessionComments(sessionId);
    setCommentsMap(prev => ({ ...prev, [sessionKey]: updated }));
  }

  async function handleSendComment(sessionKey: string, sessionId: string, text: string): Promise<boolean> {
    if (!user || !text.trim()) return false;
    let commentId: string | null = null;
    try {
      commentId = await addSessionComment(sessionId, user.id, text.trim());
    } catch (err: any) {
      Alert.alert('Could not post comment', err?.message ?? 'Unknown error');
      return false;
    }
    const updated = await getSessionComments(sessionId);
    setCommentsMap(prev => ({ ...prev, [sessionKey]: updated }));
    const entry = findPostEntry(sessionId);
    if (entry && entry.friend.id !== user.id) {
      sendCommentNotification(entry.friend.id, user.id, sessionId).catch(() => {});
    }
    // The post's owner already gets "commented on your session"
    sendMentionNotifications(text.trim(), commentId, sessionId, user.id, entry ? [entry.friend.id] : []).catch(() => {});
    return true;
  }

  function openDiscussion(sessionKey: string, sessionId: string | undefined, focus: boolean) {
    if (!sessionId) return;
    setDiscussionFocus(focus);
    setDiscussionKey(sessionKey);
    loadLikesAndComments(sessionKey, sessionId);
  }

  function handleMoreMenu(entry: SessionSummary) {
    if (!user) return;
    const friendId = entry.friend.id;
    const friendName = entry.friend.name;
    const sessionId = entry.sessionId ?? '';

    Alert.alert(
      'Post Options',
      undefined,
      [
        {
          text: 'Report Post',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Report Post',
              'Why are you reporting this post?',
              [
                { text: 'Spam', onPress: () => submitReport(friendId, sessionId, 'session', 'Spam') },
                { text: 'Inappropriate Content', onPress: () => submitReport(friendId, sessionId, 'session', 'Inappropriate Content') },
                { text: 'Harassment', onPress: () => submitReport(friendId, sessionId, 'session', 'Harassment') },
                { text: 'Cancel', style: 'cancel' },
              ],
            );
          },
        },
        {
          text: `Block ${friendName}`,
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              `Block ${friendName}?`,
              'They won\'t appear in your feed. You can unblock them from Settings.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Block',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await blockUser(user.id, friendId);
                      setBlockedIds(prev => [...prev, friendId]);
                      setActivityFeed(prev => prev.filter(e => e.friend.id !== friendId));
                      setFriends(prev => prev.filter(f => f.id !== friendId));
                    } catch {
                      Alert.alert('Error', 'Could not block user. Please try again.');
                    }
                  },
                },
              ],
            );
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }

  function reportComment(c: SessionComment) {
    Alert.alert('Report Comment', 'Are you sure you want to report this comment?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', style: 'destructive', onPress: () => submitReport(c.user_id, c.id, 'comment', 'Inappropriate comment') },
    ]);
  }

  async function submitReport(reportedUserId: string, contentId: string, contentType: 'session' | 'comment' | 'user', reason: string) {
    if (!user) return;
    try {
      await reportContent(user.id, reportedUserId, contentType, contentId, reason);
      Alert.alert('Report Submitted', 'Thank you. We review all reports within 24 hours.');
    } catch {
      Alert.alert('Error', 'Could not submit report. Please try again.');
    }
  }

  function outcomeLabel(outcome: string) {
    if (outcome === 'flash') return 'Flash';
    if (outcome === 'send') return 'Send';
    if (outcome === 'attempt') return 'Attempt';
    return outcome;
  }

  function outcomeColor(outcome: string) {
    if (outcome === 'flash') return colors.accentGold;
    if (outcome === 'send') return colors.accentGreen;
    if (outcome === 'attempt') return colors.accentBlue;
    return colors.textMuted;
  }

  function renderAddFriendButton(item: SearchResult) {
    if (sendingRequest === item.id) return <ActivityIndicator color={colors.accent} size="small" style={styles.followPill} />;
    if (item.friendshipStatus === 'accepted') return (
      <View style={[styles.followPill, { borderColor: colors.border }]}>
        <Text style={[styles.followPillText, { color: colors.textMuted }]}>Following</Text>
      </View>
    );
    if (item.friendshipStatus === 'pending_sent') return (
      <TouchableOpacity style={[styles.followPill, { borderColor: colors.border }]} onPress={() => handleCancelRequest(item.id)} activeOpacity={0.7}>
        <Text style={[styles.followPillText, { color: colors.textMuted }]}>Requested</Text>
      </TouchableOpacity>
    );
    if (item.friendshipStatus === 'pending_received') return (
      <View style={[styles.followPill, { borderColor: colors.accent }]}>
        <Text style={[styles.followPillText, { color: colors.accent }]}>Follow Back</Text>
      </View>
    );
    return (
      <TouchableOpacity style={[styles.followPill, { borderColor: colors.accent }]} onPress={() => handleSendRequest(item.id)} activeOpacity={0.7}>
        <Text style={[styles.followPillText, { color: colors.accent }]}>Follow</Text>
      </TouchableOpacity>
    );
  }

  const feedVisible = screen === 'friends' && !!user && !viewingFriend && !viewingSession && !loadingFeed && activityFeed.length > 0;
  const { onScroll: onHeaderScroll, topInset } = useHeaderScroll(feedVisible);
  topInsetRef.current = topInset;

  // Guest view
  if (!user) {
    return (
      <View style={[styles.container, { backgroundColor: colors.bg }]}>
        <View style={styles.guestContainer}>
          <Text style={[styles.guestTitle, { color: colors.textPrimary }]}>Friends</Text>
          <Text style={[styles.guestDesc, { color: colors.textSecondary }]}>
            Sign in to connect with other climbers, share your progress, and see what your friends are climbing.
          </Text>
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.accent }]}
            onPress={() => { setReturnTo('friends'); navigate('login'); }}
            activeOpacity={0.8}
          >
            <Text style={styles.primaryButtonText}>Sign In to Use Friends</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // Show friend detail sub-screen when a friend is selected
  // Top of a post (who, when, where, title, notes, partners, stats). Shared by
  // the feed card and the opened activity so the two always match.
  // A post's full comment thread. Rendered by the feed and by the session page,
  // so it also works for posts opened outside the feed (e.g. from a mention).
  function renderDiscussion() {
    const entry = discussionKey ? findPostEntry(discussionKey.replace(/^sid-/, '')) : undefined;
    if (entry) lastDiscussionEntry.current = entry;
    const shown = entry ?? lastDiscussionEntry.current;
    const key = shown?.sessionId ? `sid-${shown.sessionId}` : '';
    const likes = likesMap[key] ?? [];
    return (
      <DiscussionScreen
        visible={!!entry}
        onClose={() => setDiscussionKey(null)}
        subtitle={shown ? `${shown.friend.id === user?.id ? 'You' : shown.friend.name} · ${formatRelativeDate(shown.sessionDate)}` : undefined}
        likes={likes.map(l => ({ id: l.id ?? l.user_id, userId: l.user_id, name: l.profile?.name ?? 'Unknown', avatarUrl: l.user_id === user?.id ? (myAvatar ?? null) : (l.profile?.avatar_url ?? null) }))}
        comments={commentsMap[key] ?? []}
        commentLikesMap={commentLikesMap}
        currentUserId={user?.id ?? ''}
        myAvatar={myAvatar ?? null}
        isPostOwner={shown?.friend.id === user?.id}
        autoFocus={discussionFocus}
        colors={colors}
        onSend={text => shown?.sessionId ? handleSendComment(key, shown.sessionId, text) : Promise.resolve(false)}
        onDeleteComment={c => shown?.sessionId && handleDeleteComment(key, shown.sessionId, c.id)}
        onReportComment={reportComment}
        onLikeComment={c => shown?.sessionId && handleCommentLike(c.id, shown.sessionId)}
        onViewProfile={p => openFriendProfile(p, 'activity')}
      />
    );
  }

  // The post for a session id: from the feed, or the session page that's open
  function findPostEntry(sessionId: string): SessionSummary | undefined {
    return activityFeed.find(e => e.sessionId === sessionId)
      ?? (viewingSession?.entry.sessionId === sessionId ? viewingSession.entry : undefined);
  }

  // Likes, like/comment/share buttons and the first few comments of a post.
  // Shared by feed cards and the session page (posts opened outside the feed).
  function renderPostSocial(entry: SessionSummary, sessionKey: string) {
    const likes = likesMap[sessionKey] ?? [];
    const comments = commentsMap[sessionKey] ?? [];
    const liked = likes.some(l => l.user_id === user?.id);
    return (
      <>
        {/* Like/comment counts */}
        {(likes.length > 0 || comments.length > 0) && (
          <View style={styles.cardCounts}>
            <LikesAvatarRow
              likers={likes.map(l => ({ id: l.id ?? l.user_id, userId: l.user_id, name: l.profile?.name ?? 'Unknown', avatarUrl: l.user_id === user?.id ? (myAvatar ?? null) : (l.profile?.avatar_url ?? null) }))}
              onPressLiker={(l) => openFriendProfile({ id: l.userId, name: l.name, username: '', avatar_url: l.avatarUrl }, 'activity')}
              currentUserId={user?.id}
              colors={colors}
            />
            {comments.length > 0 && (
              <Text style={[styles.cardCountTxt, { color: colors.textMuted }]} onPress={() => openDiscussion(sessionKey, entry.sessionId, false)}>
                {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
              </Text>
            )}
          </View>
        )}
        <View style={styles.cardActions}>
          <TouchableOpacity
            style={styles.cardActionBtn}
            activeOpacity={0.7}
            onPress={() => entry.sessionId && handleLike(sessionKey, entry.sessionId)}
          >
            <ShakaIcon size={28} color={colors.textPrimary} fillColor={liked ? colors.accent : undefined} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cardActionBtn}
            activeOpacity={0.7}
            onPress={() => openDiscussion(sessionKey, entry.sessionId, true)}
          >
            <BoldIcon name="chatbubble-outline" size={24} color={colors.textPrimary} weight={0.1} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cardActionBtn}
            activeOpacity={0.7}
            onPress={() => setShareEntry(entry)}
          >
            <BoldIcon name="share-outline" size={24} color={colors.textPrimary} weight={0.1} />
          </TouchableOpacity>
        </View>

        {/* First few comments — the rest are on the Discussion page */}
        {comments.length > 0 && (
          <View style={[styles.commentSection, { borderTopColor: colors.border }]}>
            {comments.slice(0, 3).map(c => (
              <SwipeableComment
                key={c.id}
                c={c}
                isOwn={c.user_id === user?.id || entry.friend.id === user?.id}
                onDelete={() => entry.sessionId && handleDeleteComment(sessionKey, entry.sessionId, c.id)}
                onReport={(c.user_id !== user?.id && entry.friend.id !== user?.id) ? () => reportComment(c) : () => {}}
                onLike={() => entry.sessionId && handleCommentLike(c.id, entry.sessionId)}
                onNamePress={() => {
                  if (c.user_id === user?.id) return;
                  openFriendProfile({ id: c.user_id, name: c.profile?.name ?? 'Unknown', username: c.profile?.username ?? '', avatar_url: c.profile?.avatar_url ?? null }, 'activity');
                }}
                onPress={() => openDiscussion(sessionKey, entry.sessionId, false)}
                colors={colors}
                background={colors.bgCard}
                commentAvatarUrl={c.user_id === user?.id ? myAvatar : (c.profile?.avatar_url ?? null)}
                likedByUserIds={commentLikesMap[c.id] ?? []}
                currentUserId={user?.id ?? ''}
              />
            ))}
            {comments.length > 3 && (
              <TouchableOpacity onPress={() => openDiscussion(sessionKey, entry.sessionId, false)} activeOpacity={0.7}>
                <Text style={[styles.commentShowMore, { color: colors.textMuted }]}>View all {comments.length} comments</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </>
    );
  }

  // detailClimbs: the opened session's climbs (with times), so its stats row
  // can add the session length like the Sessions tab's opened session. Feed
  // cards don't show it.
  function renderPostTop(entry: SessionSummary, inDetail: boolean, detailClimbs?: { date?: string | null }[]) {
    const isOutdoor = entry.environment === 'outdoor';
    const minutes = inDetail && !entry.training ? sessionMinutes(entry.sessionTime, detailClimbs ?? []) : null;
    // Same Type label and per-side Hardest as the share cards ("Boulder + TR",
    // "V4 / 5.11a"), each grade in the viewer's system.
    const typeSummary = entry.climbs ? sessionTypeSummary(entry.climbs) : null;
    const climbTypeLabel = entry.training ? TRAINING_KIND_LABEL[entry.training] : (stackTypeLabel(typeSummary?.typeLabel) ?? CLIMB_TYPES.find(t => t.id === entry.climbType)?.label ?? '—');
    const hardestGrades = typeSummary && typeSummary.hardest.length
      ? typeSummary.hardest.map(h => ({ grade: displayGrade(h.grade, h.gradeSystem), type: h.type }))
      : entry.hardestGrade ? [{ grade: displayGrade(entry.hardestGrade, entry.hardestGradeSystem), type: entry.climbType }] : [];
    return (
      <>
    {/* ── Header: avatar + name + date + env + more menu ── */}
    <View style={styles.cardHeader}>
      <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.md, flex: 1 }} onPress={() => openFriendProfile(entry.friend, 'activity')} activeOpacity={0.75}>
        <ProfileAvatar
          name={entry.friend.name}
          avatarUrl={entry.friend.id === user?.id ? (myAvatar ?? null) : (entry.friend.avatar_url ?? null)}
          size={44}
          colors={colors}
        />
        <View style={styles.cardHeaderInfo}>
          <Text style={[styles.cardName, { color: colors.textPrimary }]}>{entry.friend.name}</Text>
          <Text style={[styles.cardMeta, { color: colors.textSecondary }]}>
            {formatRelativeDate(entry.sessionDate)}{entry.sessionTime && !isNaN(new Date(entry.sessionTime).getTime()) ? ` at ${format(new Date(entry.sessionTime), 'h:mm a')}` : ''} · {isOutdoor ? 'Outdoor' : 'Indoor'}
          </Text>
          {entry.location?.trim() ? (
            <View style={[styles.cardLocationRow, { paddingBottom: 0, paddingTop: 4 }]}>
              <Ionicons name="location-sharp" size={13} color={colors.textSecondary} />
              <Text style={[styles.cardLocation, { color: colors.textSecondary }]} numberOfLines={1}>{entry.location.trim()}</Text>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
      {entry.friend.id !== user?.id && (
        <TouchableOpacity
          onPress={() => handleMoreMenu(entry)}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
        </TouchableOpacity>
      )}
    </View>

    {/* ── Activity title row ── */}
    <View style={styles.cardTitleRow}>
      <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
        {entry.title?.trim() || defaultSessionTitle(entry.sessionTime, entry.training)}
      </Text>
    </View>

    {/* ── Session notes ── */}
    {entry.notes?.trim() ? (
      <Text style={[styles.cardNotes, { color: colors.textPrimary }]}>{entry.notes.trim()}</Text>
    ) : null}

    {/* ── Partners row ── */}
    {entry.partners?.length ? (
      <View style={styles.partnersRow}>
        <Text style={[styles.partnersLabel, { color: colors.textMuted }]}>with </Text>
        {entry.partners.map((p, i) => (
          <TouchableOpacity
            key={p.id}
            style={styles.partnerChip}
            activeOpacity={0.7}
            onPress={() => {
              if (p.id === user?.id) return;
              openFriendProfile({ id: p.id, name: p.name, username: '', avatar_url: p.avatar_url ?? null }, 'activity');
            }}
          >
            <ProfileAvatar name={p.name} avatarUrl={p.avatar_url ?? null} size={20} colors={colors} />
            <Text style={[styles.partnerName, { color: colors.accent }]}>
              {p.id === user?.id ? 'You' : p.name}{i < entry.partners!.length - 1 ? ',' : ''}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    ) : null}

    {/* ── Stats ── */}
    <TouchableOpacity style={styles.cardStatsRow} onPress={inDetail ? undefined : () => handleOpenSession(entry)} disabled={inDetail} activeOpacity={0.75}>
      <View style={styles.cardStat}>
        <TypeStatText label={climbTypeLabel} oneLine={!!entry.training} style={[styles.cardStatNum, { color: colors.textPrimary }]} />
        <Text style={[styles.cardStatLbl, { color: colors.textSecondary }]}>Type</Text>
      </View>
      {/* Lift/hangboard-only sessions have no climbs to count; empty columns keep
          Type in the same left-hand spot as on climbing cards */}
      {entry.training && (
        <>
          <View style={styles.cardStat} />
          <View style={styles.cardStat} />
        </>
      )}
      {!entry.training && (
        <>
          <View style={[styles.cardStatDivider, { backgroundColor: colors.border }]} />
          <View style={styles.cardStat}>
            <Text style={[styles.cardStatNum, { color: colors.textPrimary }]}>{entry.climbCount}</Text>
            <Text style={[styles.cardStatLbl, { color: colors.textSecondary }]}>Climbs</Text>
          </View>
        </>
      )}
      {hardestGrades.length > 0 ? (
        <>
          <View style={[styles.cardStatDivider, { backgroundColor: colors.border }]} />
          <View style={styles.cardStat}>
            <HardestText grades={hardestGrades} style={styles.cardStatNum} />
            <Text style={[styles.cardStatLbl, { color: colors.textSecondary }]}>Hardest</Text>
          </View>
        </>
      ) : null}
      {minutes != null && (
        <>
          <View style={[styles.cardStatDivider, { backgroundColor: colors.border }]} />
          <View style={styles.cardStat}>
            <Text style={[styles.cardStatNum, { color: colors.textPrimary }]}>{minutes}</Text>
            <Text style={[styles.cardStatLbl, { color: colors.textSecondary }]}>Min</Text>
          </View>
        </>
      )}
      {/* The opened session lists its awards below, so the row keeps room for Min */}
      {!inDetail && (() => {
        const fa = entry.sessionId ? feedAch[entry.sessionId] : undefined;
        if (!fa || !(fa.badges?.length || fa.trophies?.length)) return null;
        return (
          <>
            <View style={[styles.cardStatDivider, { backgroundColor: colors.border }]} />
            <AchievementsStat badges={fa.badges} trophies={fa.trophies} colors={colors} styles={styles} />
          </>
        );
      })()}
    </TouchableOpacity>
      </>
    );
  }

  if (viewingFriend) {
    return (
      // Covers the app header; FriendDetailView handles the status bar itself.
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, zIndex: 100 }]}>
        <FriendDetailView
          key={viewingFriend.id}
          friend={viewingFriend}
          onBack={() => {
            setViewingFriend(null);
            if (returnTo && returnTo !== 'friends') {
              const dest = returnTo;
              setReturnTo(null);
              navigate(dest);
            } else if (friendSource === 'friends') {
              openFriends();
            } else {
              const y = feedScrollY.current;
              if (y > 0) setTimeout(() => feedScrollRef.current?.scrollTo({ y, animated: false }), 50);
            }
          }}
          isBlocked={blockedIds.includes(viewingFriend.id)}
          onBlock={async (friendId) => {
            try {
              await blockUser(user!.id, friendId);
              setBlockedIds(prev => [...prev, friendId]);
              setActivityFeed(prev => prev.filter(e => e.friend.id !== friendId));
              setFriends(prev => prev.filter(f => f.id !== friendId));
              setViewingFriend(null);
              const y = feedScrollY.current;
              if (y > 0) setTimeout(() => feedScrollRef.current?.scrollTo({ y, animated: false }), 50);
            } catch {
              Alert.alert('Error', 'Could not block user. Please try again.');
            }
          }}
          onUnblock={async (friendId) => {
            try {
              await unblockUser(user!.id, friendId);
              setBlockedIds(prev => prev.filter(id => id !== friendId));
              setViewingFriend(null);
              const y = feedScrollY.current;
              if (y > 0) setTimeout(() => feedScrollRef.current?.scrollTo({ y, animated: false }), 50);
            } catch {
              Alert.alert('Error', 'Could not unblock user. Please try again.');
            }
          }}
          colors={colors}
        />
      </View>
    );
  }

  const photoViewerModal = viewerVisible ? (
    <PhotoViewer uris={viewerPhotos} initialIndex={viewerIndex} origins={photoOrigins} clipTo={viewingSession ? sessionDetailScrollRef : feedScrollRef} onClose={() => setViewerVisible(false)} />
  ) : null;

  // Show session detail full-screen
  if (viewingSession) {
    const { entry, climbs } = viewingSession;
    // Training-only sessions drop the photo strip: each entry shows its own photos in
    // a MEDIA box (TrainingEntry), and photos added to the session itself join the
    // entry's box when there's one entry, or get a MEDIA box of their own after them.
    const trainingOnly = !!trainingKind(climbs);
    const entryMedia = new Set(climbs.flatMap((c: any) => c.mediaUris ?? (c.mediaUri ? [c.mediaUri] : [])));
    const sessionOnlyPhotos = (entry.sessionPhotos ?? []).filter(u => !entryMedia.has(u));
    const stripPhotos = trainingOnly ? [] : (entry.sessionPhotos ?? []);
    const closeDetail = () => {
      setViewingSession(null);
      const y = feedScrollY.current;
      if (y > 0) setTimeout(() => feedScrollRef.current?.scrollTo({ y, animated: false }), 50);
    };
    return (
      <DetailScreen onBack={closeDetail}>
        <ScrollView ref={sessionDetailScrollRef} contentContainerStyle={[styles.detailContent, { paddingTop: detailTopInset, paddingBottom: tabBarSpace }]}>
          <View style={[styles.activityCard, styles.detailCard, { backgroundColor: colors.bgCard }]}>
            {renderPostTop(entry, true, climbs)}
            <SessionBreakdown climbs={climbs} />
            <SessionGradeChart climbs={climbs} listOrder={viewingSession.listOrder} typeColors />
          </View>
          {entry.sessionId && feedAch[entry.sessionId] ? (
            <SessionAwards badges={feedAch[entry.sessionId].badges} trophies={feedAch[entry.sessionId].trophies} colors={colors} style={{ marginTop: SPACING.sm }} boldTitle />
          ) : null}
          {/* Photos */}
          {stripPhotos.length > 0 && (
            <TabSwipeGuard><ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.photoStrip}
              contentContainerStyle={styles.photoStripContent}
            >
              <PhotoGroup uris={stripPhotos.filter(u => !isVideoUri(u))}>
              {stripPhotos.map((uri, i) => (
                <NaturalPhoto key={i} uri={uri} suspended={viewerVisible} initialWidth={entry.photoWidths?.[uri]} viewRef={registerPhoto(uri, 10)} onPress={() => { setViewerPhotos(stripPhotos); setViewerIndex(i); setViewerVisible(true); }} />
              ))}
              </PhotoGroup>
            </ScrollView></TabSwipeGuard>
          )}
          {/* Likes, like/comment/share and comments, above the climbs so they're in reach */}
          {entry.sessionId && (
            <View style={[styles.activityCard, styles.detailCard, styles.detailSocialCard, { backgroundColor: colors.bgCard }]}>
              {renderPostSocial(entry, `sid-${entry.sessionId}`)}
            </View>
          )}
          {/* Climbs */}
          {climbs.length === 0
            ? <Text style={[styles.cardNoClimbs, { color: colors.textMuted }]}>No climbs found</Text>
            : <View>{climbs.map((c: any) => <ClimbCard key={c.id} climb={c} compact solid showRoutineLink expandRoutine={trainingOnly} extraMedia={trainingOnly && climbs.length === 1 ? sessionOnlyPhotos : undefined} onPress={() => setDetailClimb(c)} />)}</View>
          }
          {trainingOnly && climbs.length > 1 && <MediaBox uris={sessionOnlyPhotos} solid />}
        </ScrollView>
        {renderDiscussion()}
        {photoViewerModal}
        <ClimbDetailModal visible={!!detailClimb} climb={detailClimb} onClose={() => setDetailClimb(null)} />
      </DetailScreen>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={screen === 'friends' ? [styles.container, { backgroundColor: colors.bg }] : { position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
      {/* Activity feed — only when on friends screen */}
      {screen === 'friends' && (loadingFeed ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : activityFeed.length === 0 ? (
        <View style={styles.emptyStateContainer}>
          <Text style={[styles.emptyStateTitle, { color: colors.textPrimary }]}>No recent activity</Text>
          <Text style={[styles.emptyStateText, { color: colors.textSecondary }]}>
            {friends.length === 0
              ? 'Add friends to see their recent climbs here.'
              : 'None of your friends have logged climbs in the last 30 days.'}
          </Text>
          {friends.length === 0 && (
            <TouchableOpacity
              style={[styles.addFriendsButton, { backgroundColor: colors.accent }]}
              onPress={() => openFriends()}
              activeOpacity={0.8}
            >
              <Text style={styles.addFriendsButtonText}>Add Friends</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <Animated.View style={{ flex: 1, opacity: feedEntrance, transform: [{ translateY: feedEntrance.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>
        <ScrollView
          ref={feedScrollRef}
          style={styles.scrollArea}
          contentContainerStyle={[styles.scrollContent, { paddingTop: SPACING.xl + topInset, paddingBottom: tabBarSpace }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="never"
          refreshControl={<RefreshControl refreshing={loadingFeed} onRefresh={() => { setDaysLoaded(7); setCaughtUp(false); loadFeed(7); }} />}
          scrollEventThrottle={16}
          onScroll={e => {
            onHeaderScroll(e);
            feedScrollY.current = e.nativeEvent.contentOffset.y;
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
            const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
            if (distanceFromBottom < 200) {
              loadMoreFeed();
            } else {
              canTriggerLoadMoreRef.current = true;
            }
          }}
        >
          <Text style={[styles.feedTitle, { color: colors.textPrimary }]}>Recent activity</Text>
          {activityFeed.map((entry) => {
            const sessionKey = entry.sessionId ? `sid-${entry.sessionId}` : `fid-${entry.friend.id}|${entry.sessionDate}`;

            return (
              <View
                key={sessionKey}
                style={[styles.activityCard, { backgroundColor: colors.bgCard }]}
                onLayout={e => { cardOffsets.current[sessionKey] = e.nativeEvent.layout.y; }}
              >

                {renderPostTop(entry, false)}

                {/* Streak milestone: first session of a week that extended a 2+ week streak */}
                {entry.streakWeeks ? (
                  <StreakBanner weeks={entry.streakWeeks} name={entry.friend.name ?? ''} isSelf={entry.friend.id === user?.id} colors={colors} />
                ) : null}

                {/* ── Photo strip ── */}
                {entry.sessionPhotos && entry.sessionPhotos.length > 0 && (
                  <TabSwipeGuard><ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.photoStrip}
                    contentContainerStyle={styles.photoStripContent}
                  >
                    <PhotoGroup uris={entry.sessionPhotos.filter(u => !isVideoUri(u))}>
                    {entry.sessionPhotos.map((uri, i) => (
                      <NaturalPhoto key={i} uri={uri} suspended={viewerVisible} initialWidth={entry.photoWidths?.[uri]} viewRef={registerPhoto(uri, 10)} onPress={() => { setViewerPhotos(entry.sessionPhotos!); setViewerIndex(i); setViewerVisible(true); }} />
                    ))}
                    </PhotoGroup>
                  </ScrollView></TabSwipeGuard>
                )}

                {/* ── View climbs button ── */}
                <TouchableOpacity
                  onPress={() => handleOpenSession(entry)}
                  activeOpacity={0.7}
                  style={[styles.cardExpandBtn, { backgroundColor: colors.bgElevated }]}
                >
                  <Text style={[styles.cardExpandTxt, { color: colors.textPrimary }]}>
                    {entry.training === 'lift' ? 'View lift' : entry.training === 'hangboard' ? 'View hang' : entry.training === 'both' ? 'View lift + hang' : 'View climbs'}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </TouchableOpacity>

                {/* ── Like / Comment / Share ── */}
                {renderPostSocial(entry, sessionKey)}
              </View>
            );
          })}
          {loadingMore && (
            <ActivityIndicator color={colors.accent} style={{ marginVertical: SPACING.lg }} />
          )}
          {!loadingMore && caughtUp && (
            <Text style={[styles.emptyStateText, { color: colors.textMuted, marginVertical: SPACING.lg }]}>
              You're all caught up
            </Text>
          )}
        </ScrollView>
        </Animated.View>
      ))}

      {/* Full comment thread for a post */}
      {renderDiscussion()}

      {/* ── Photo viewer ── */}
      {photoViewerModal}

      {/* ── Share Modal ── */}
      <ShareModal
        visible={!!shareEntry}
        data={shareEntry ? {
          date: shareEntry.sessionDate,
          climbs: shareEntry.climbs,
          climbCount: shareEntry.climbCount,
          sendCount: shareEntry.sends,
          flashCount: shareEntry.flashes,
          hardestGrade: shareEntry.hardestGrade,
          climbType: shareEntry.climbType,
          friendName: shareEntry.friend.id === user?.id ? undefined : shareEntry.friend.name,
          location: shareEntry.location,
          title: shareEntry.title,
          climbingWith: shareEntry.partners?.map(p => p.name),
        } : null}
        accentColor={colors.accent}
        onDismiss={() => setShareEntry(null)}
      />

      {/* ── Friends page (search, requests, following) ── */}
      <PushScreen visible={friendsOpen} title="Friends" onBack={() => { closeFriends(); setSearchQuery(''); }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[styles.manageModalContainer, { backgroundColor: colors.bg }]}>

          <ScrollView
            style={styles.scrollArea}
            // The invite bar floats over the bottom, so leave room for it
            contentContainerStyle={[styles.scrollContent, { paddingBottom: searchQuery.trim().length === 0 ? inviteBarHeight + SPACING.md : tabBarSpace }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onScroll={onFriendsPageScroll}
            scrollEventThrottle={16}
          >
            {/* Search */}
            <View style={[styles.searchBar, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
              <TextInput
                style={[styles.searchInput, { color: colors.textPrimary }]}
                placeholder="Search name or @username"
                placeholderTextColor={colors.textMuted}
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')} activeOpacity={0.7}>
                  <Text style={[styles.clearSearch, { color: colors.textMuted }]}>✕</Text>
                </TouchableOpacity>
              )}
            </View>

            {searchQuery.trim().length > 0 ? (
              /* Search results */
              <View>
                <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>RESULTS</Text>
                {searching ? (
                  <ActivityIndicator color={colors.accent} style={{ marginTop: SPACING.lg }} />
                ) : searchResults.length === 0 ? (
                  <Text style={[styles.emptyText, { color: colors.textMuted }]}>No users found.</Text>
                ) : (
                  searchResults.map(item => (
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.personCard, { backgroundColor: colors.bgCard, borderColor: colors.border }]}
                      onPress={() => setFriendsProfile(item)}
                      activeOpacity={0.75}
                    >
                      <ProfileAvatar name={item.name} avatarUrl={item.avatar_url ?? null} size={44} colors={colors} />
                      <View style={styles.personInfo}>
                        <Text style={[styles.personName, { color: colors.textPrimary }]}>{item.name}</Text>
                        {item.username ? <Text style={[styles.personUsername, { color: colors.textMuted }]}>@{item.username}</Text> : null}
                      </View>
                      {renderAddFriendButton(item)}
                    </TouchableOpacity>
                  ))
                )}
              </View>
            ) : (
              <>
                {/* Pending requests */}
                {(requests.length > 0 || pendingRequestCount > 0) && (
                  <View style={styles.section}>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={[styles.sectionLabel, { color: colors.textMuted, marginBottom: 0 }]}>REQUESTS</Text>
                      <View style={[styles.badgeDot, { backgroundColor: colors.accent }]}>
                        <Text style={styles.badgeDotText}>{Math.max(requests.length, pendingRequestCount) > 9 ? '9+' : Math.max(requests.length, pendingRequestCount)}</Text>
                      </View>
                    </View>
                    <View style={{ height: SPACING.md }} />
                    {loadingRequests ? (
                      <ActivityIndicator color={colors.accent} />
                    ) : (
                      requests.map(req => (
                        <View key={req.id} style={[styles.requestCard, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
                          <TouchableOpacity
                            style={styles.requestLeft}
                            onPress={() => setFriendsProfile(req.profile)}
                            activeOpacity={0.75}
                          >
                            <ProfileAvatar name={req.profile.name} avatarUrl={req.profile.avatar_url ?? null} size={44} colors={colors} />
                            <View style={styles.personInfo}>
                              <Text style={[styles.personName, { color: colors.textPrimary }]}>{req.profile.name}</Text>
                              {req.profile.username ? <Text style={[styles.personUsername, { color: colors.textMuted }]}>@{req.profile.username}</Text> : null}
                            </View>
                          </TouchableOpacity>
                          <View style={styles.requestActions}>
                            {actingOnRequest === req.id ? (
                              <ActivityIndicator color={colors.accent} size="small" />
                            ) : (
                              <>
                                <TouchableOpacity style={[styles.acceptButton, { backgroundColor: colors.accent }]} onPress={() => handleAccept(req.id)} activeOpacity={0.8}>
                                  <Text style={styles.acceptButtonText}>Accept</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={[styles.declineButton, { borderColor: colors.border }]} onPress={() => handleDecline(req.id)} activeOpacity={0.8}>
                                  <Text style={[styles.declineButtonText, { color: colors.textSecondary }]}>Decline</Text>
                                </TouchableOpacity>
                              </>
                            )}
                          </View>
                        </View>
                      ))
                    )}
                  </View>
                )}

                {/* Suggested | Following */}
                <View style={styles.friendsTabs}>
                  <UnderlineTabs<FriendsPageTab> tabs={FRIENDS_PAGE_TABS} value={friendsPageTab} onChange={setFriendsPageTab} />
                </View>

                {friendsPageTab === 'suggested' && renderSuggestionList(
                  suggested, suggestedReason,
                  'No suggestions yet.',
                  'Follow a few climbers and people they follow will show up here.',
                )}
                {friendsPageTab === 'gym' && renderSuggestionList(
                  gymClimbers, gymReason,
                  'No climbers found at your gyms or crags yet.',
                  'Pick your gym or crag from the map when you log a session, and climbers who log there will show up here.',
                )}
                {friendsPageTab === 'qr' && (
                  <View style={styles.qrWrap}>
                    {username ? (
                      <>
                        <View style={[styles.qrCard, { backgroundColor: '#fff', borderColor: colors.border }]}>
                          <QRCode value={APP_STORE_URL} size={220} color="#111" backgroundColor="#fff" />
                        </View>
                        <Text style={[styles.qrName, { color: colors.textPrimary }]}>{profileName || 'You'}</Text>
                        <Text style={[styles.personRowSub, { color: colors.textSecondary }]}>@{username}</Text>
                        <Text style={[styles.suggestHint, { color: colors.textMuted, marginTop: SPACING.lg }]}>
                          Friends can scan this with their iPhone camera to get COCO, then search @{username} to follow you.
                        </Text>
                      </>
                    ) : (
                      <Text style={[styles.emptyStateText, { color: colors.textSecondary }]}>Set a username on your profile to get a QR code.</Text>
                    )}
                  </View>
                )}
              </>
            )}
          </ScrollView>

          {/* Invite, pinned above the tab bar */}
          {searchQuery.trim().length === 0 && (
            <Animated.View
              onLayout={e => setInviteBarHeight(e.nativeEvent.layout.height)}
              style={[
                styles.inviteBar,
                { backgroundColor: colors.bg, borderTopColor: colors.border, paddingBottom: tabBarSpace },
                { transform: [{ translateY: inviteSlide.interpolate({ inputRange: [0, 1], outputRange: [0, inviteBarHeight || 200] }) }] },
              ]}
            >
              <Text style={[styles.inviteText, { color: colors.textPrimary }]}>Invite friends who aren't on COCO</Text>
              <TouchableOpacity
                style={[styles.inviteButton, { backgroundColor: colors.accent }]}
                onPress={() => Share.share({ message: INVITE_MESSAGE }).catch(() => {})}
                activeOpacity={0.85}
              >
                <Ionicons name="share-outline" size={20} color="#fff" />
                <Text style={styles.inviteButtonText}>Invite</Text>
              </TouchableOpacity>
            </Animated.View>
          )}
        </KeyboardAvoidingView>

        {/* Profile tapped on this page, stacked on top of it */}
        <PushScreen
          visible={!!friendsProfile}
          title=""
          hideHeader
          onBack={() => setFriendsProfile(null)}
          onDismiss={() => setSuggestionsRefresh(n => n + 1)}
          onTabPress={() => { setFriendsProfile(null); closeFriends(); setSearchQuery(''); }}
        >
          {shownFriendsProfile && (
            <FriendDetailView
              key={shownFriendsProfile.id}
              friend={shownFriendsProfile}
              onBack={() => setFriendsProfile(null)}
              onViewProfile={setFriendsProfile}
              isBlocked={blockedIds.includes(shownFriendsProfile.id)}
              onBlock={async (friendId) => {
                try {
                  await blockUser(user!.id, friendId);
                  setBlockedIds(prev => [...prev, friendId]);
                  setActivityFeed(prev => prev.filter(e => e.friend.id !== friendId));
                  setFriends(prev => prev.filter(f => f.id !== friendId));
                  setSuggested(prev => prev.filter(c => c.id !== friendId));
                  setGymClimbers(prev => prev.filter(c => c.id !== friendId));
                  setFriendsProfile(null);
                } catch {
                  Alert.alert('Error', 'Could not block user. Please try again.');
                }
              }}
              onUnblock={async (friendId) => {
                try {
                  await unblockUser(user!.id, friendId);
                  setBlockedIds(prev => prev.filter(id => id !== friendId));
                  setFriendsProfile(null);
                } catch {
                  Alert.alert('Error', 'Could not unblock user. Please try again.');
                }
              }}
              colors={colors}
            />
          )}
        </PushScreen>
      </PushScreen>

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  guestContainer: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    padding: SPACING.xxl,
    paddingTop: 120,
  },
  guestTitle: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.bold,
    marginBottom: SPACING.md,
  },
  guestDesc: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: SPACING.xxl,
  },
  primaryButton: {
    borderRadius: 12,
    paddingVertical: SPACING.lg,
    paddingHorizontal: SPACING.xxl,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#fff',
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.bold,
    letterSpacing: 0.5,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderBottomWidth: 1,
  },
  screenTitle: {
    fontSize: FONTS.sizes.lg,
    fontFamily: FONTS.family.bold,
  },
  manageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    borderWidth: 1.5,
    borderRadius: 7,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  manageButtonText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.semibold,
  },
  badgeDot: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeDotText: {
    color: '#fff',
    fontSize: 10,
    fontFamily: FONTS.family.bold,
    lineHeight: 14,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    padding: SPACING.xxl,
    paddingTop: 75,
  },
  emptyStateTitle: {
    fontSize: FONTS.sizes.lg,
    fontFamily: FONTS.family.bold,
    marginBottom: SPACING.sm,
  },
  emptyStateText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: SPACING.xl,
  },
  addFriendsButton: {
    borderRadius: 12,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.xxl,
  },
  addFriendsButtonText: {
    color: '#fff',
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.bold,
  },
  scrollArea: { flex: 1 },
  scrollContent: {
    padding: SPACING.xl,
    paddingBottom: SPACING.xxl * 2,
  },
  sectionLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.semibold,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: SPACING.md,
  },
  feedTitle: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.heavy, letterSpacing: -0.5, marginBottom: SPACING.md, marginHorizontal: SPACING.lg - SPACING.xl },
  // ── Activity card ──
  activityCard: {
    borderRadius: 16,
    padding: SPACING.lg,
    marginBottom: SPACING.lg,
    // The list pads by xl; the cards sit a little wider, like the Stats page's
    marginHorizontal: SPACING.lg - SPACING.xl,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  // On the opened session, where the page's own padding and gap space the cards
  detailCard: { marginHorizontal: 0, marginBottom: 0 },
  detailSocialCard: { paddingVertical: SPACING.xs },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingBottom: SPACING.md,
  },
  cardHeaderInfo: { flex: 1 },
  cardName: {
    fontSize: 14,
    fontFamily: FONTS.family.bold,
    marginBottom: 1,
  },
  cardMeta: {
    fontSize: 12,
    fontFamily: FONTS.family.regular,
  },
  cardTitleRow: {
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.xs,
  },
  cardTitle: {
    fontSize: 19,
    fontFamily: FONTS.family.heavy,
    letterSpacing: -0.5,
  },
  partnersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingBottom: SPACING.md,
    gap: SPACING.xs,
  },
  partnersLabel: {
    fontSize: 12,
    fontFamily: FONTS.family.regular,
  },
  partnerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  partnerName: {
    fontSize: 12,
    fontFamily: FONTS.family.medium,
  },
  cardLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingBottom: SPACING.xs,
  },
  cardLocation: {
    fontSize: 12,
    fontFamily: FONTS.family.regular,
  },
  cardNotes: {
    fontSize: 14,
    fontFamily: FONTS.family.regular,
    lineHeight: 20,
    paddingBottom: SPACING.sm,
  },
  cardStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    gap: 0,
  },
  cardStat: { flex: 1, alignItems: 'center', paddingHorizontal: 6 },
  cardStatNum: {
    fontSize: 18,
    fontFamily: FONTS.family.bold,
    letterSpacing: -0.3,
    marginBottom: 2,
    textAlign: 'center',
  },
  cardStatLbl: {
    fontSize: 12,
    fontFamily: FONTS.family.regular,
  },
  cardStatDivider: { width: 1, height: 32 },
  cardExpandTxt: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
  cardClimbs: { paddingTop: SPACING.sm, gap: SPACING.sm },
  cardNoClimbs: { fontSize: FONTS.sizes.sm, textAlign: 'center', paddingVertical: SPACING.md },
  cardCounts: { flexDirection: 'row', gap: SPACING.md, paddingBottom: SPACING.xs, marginTop: SPACING.md, alignItems: 'center' },
  cardCountTxt: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  commentSection: { borderTopWidth: 1, marginTop: SPACING.md, paddingTop: SPACING.lg, gap: SPACING.sm },
  commentRow: { flexDirection: 'row', gap: SPACING.sm, alignItems: 'flex-start' },
  commentName: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  commentTime: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginTop: 2 },
  commentShowMore: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium, paddingVertical: 2 },
  detailContent: { padding: SPACING.lg, gap: SPACING.md },
  photoStrip: {
    marginTop: SPACING.md,
    marginHorizontal: -SPACING.lg,
  },
  photoStripContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.sm,
  },
  cardExpandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    marginBottom: SPACING.md,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 0,
    paddingBottom: 0,
    marginTop: SPACING.xs,
    marginBottom: 0,
  },
  cardActionBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: SPACING.md,
  },
  fab: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    left: '50%',
    marginLeft: -28,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 8,
  },
  fabText: {
    color: '#fff',
    fontSize: 30,
    lineHeight: 34,
    fontFamily: FONTS.family.regular,
    marginTop: -1,
  },
  manageModalContainer: { flex: 1 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    marginBottom: SPACING.xl,
    gap: SPACING.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    padding: 0,
    height: 22,
  },
  clearSearch: {
    fontSize: FONTS.sizes.md,
    paddingHorizontal: SPACING.xs,
  },
  emptyText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    marginTop: SPACING.md,
  },
  section: { marginBottom: SPACING.xl },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  personCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    padding: SPACING.lg,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  personInfo: { flex: 1, gap: 2 },
  friendsTabs: { marginHorizontal: -SPACING.xl, marginBottom: SPACING.lg },
  suggestHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.md },
  suggestHint: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, textAlign: 'center', marginTop: SPACING.xs },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, paddingVertical: SPACING.md },
  personRowName: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.semibold },
  personRowSub: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.regular },
  personRowReason: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  followPill: {
    borderWidth: 1.5,
    borderRadius: 999,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    minWidth: 92,
    alignItems: 'center',
  },
  followPillText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  qrWrap: { alignItems: 'center', paddingTop: SPACING.lg, gap: SPACING.xs },
  qrCard: { padding: SPACING.lg, borderRadius: 20, borderWidth: 1, marginBottom: SPACING.md },
  qrName: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.semibold },
  inviteBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.md,
  },
  inviteText: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.regular },
  inviteButton: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    borderRadius: 999,
    paddingVertical: SPACING.md,
  },
  inviteButtonText: { color: '#fff', fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },
  personName: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.semibold,
  },
  personUsername: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
  },
  chevron: {
    fontSize: 22,
    fontFamily: FONTS.family.regular,
  },
  addButton: {
    borderRadius: 8,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  addButtonText: {
    color: '#fff',
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
  statusBadge: {
    borderRadius: 8,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  statusBadgeText: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
  requestCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderWidth: 1,
    padding: SPACING.lg,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  requestLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: SPACING.md,
  },
  requestActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    alignItems: 'center',
  },
  acceptButton: {
    borderRadius: 8,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  acceptButtonText: {
    color: '#fff',
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
  declineButton: {
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  declineButtonText: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
});
