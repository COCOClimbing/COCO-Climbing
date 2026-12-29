import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { sessionStreakMap, streakBandWeeks } from '../utils/streaks';
import { computeAchievements } from '../utils/achievements';
import { SessionAwards } from '../components/AchievementIcons';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, TextInputProps, Modal, Alert, Dimensions, Image, KeyboardAvoidingView, Platform, Keyboard, KeyboardEvent, Animated, Easing, ActivityIndicator } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from '../utils/supabase';
import ShareModal from '../components/ShareModal';
import LocationPicker from '../components/LocationPicker';
import { Ionicons } from '@expo/vector-icons';
import { FONTS, SPACING, Climb, CLIMB_TYPES } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { useOnTabReturn } from '../utils/HeaderScroll';
import DetailScreen, { useDetailTopInset } from '../components/DetailScreen';
import { useAuth } from '../utils/AuthContext';
import {
  getAllSessions, getAllClimbs, deleteSession, deleteClimb,
  getOrCreateSessionForDate, createNewSession, saveSession, saveClimb,
  getTodayISO, setActiveSessionId, getActiveSessionId, endSession,
  setSessionsRefreshCallback, setSessionsScrollTopCallback, cleanupEmptySessions, restoreActiveSession, isInitialSyncSettled,
  triggerFeedRefresh, triggerStatsRefresh, triggerProjectsRefresh, saveClimbOrder,
} from '../utils/storage';
import ReorderList from '../components/ReorderList';
import FriendPicker from '../components/FriendPicker';
import ClimbCard from '../components/ClimbCard';
import ClimbDetailModal from '../components/ClimbDetailModal';
import { EmptyState, GradeBadge, HoldColorDot, onColor } from '../components/UI';
import LogClimbModal from '../components/LogClimbModal';
import { ClimbPreset, PendingPresetClimb, getAllPresets, getPendingForSession, addPresetToSession, removePending, prunePending, prefillFromPending } from '../utils/presets';
import PresetEditorModal, { presetClimbTitle } from '../components/PresetEditorModal';
import { presetClimbFromClimb, PresetClimb } from '../utils/presets';
import SwipeToDelete from '../components/SwipeToDelete';
import MiniCalendar, { SessionTimes } from '../components/MiniCalendar';
import { sheetTimes, timesToSave, hasRealTime, moveToDate } from '../utils/sessionTimes';
import { useNav } from '../utils/NavigationContext';
import { syncSessionToCloud, deleteR2MediaUrls } from '../utils/cloudSync';
import { TabSwipeGuard } from '../utils/useTabSwipe';
import MediaThumb from '../components/MediaThumb';
import { compressAndUpload, dropLongVideos, assetType, localExt, uploadExt, PICKER_OPTIONS, pickFromLibrary } from '../utils/mediaUpload';
import { clipUploadPath, applyUploadedMedia } from '../utils/mediaRetry';
import { videosLeftInSession, sourceMenuMessage, keepVideosWithinLimit } from '../utils/videoLimit';
import { DaySession, sessionStats, mergeClimbs, orderClimbs, climbOrderFromDisplayed, sessionTimeOfDay, formatSessionLabel, TRAINING_KIND_LABEL, trainingKind } from '../utils/sessionHelpers';
import SessionCard, { prefetchSessionCards } from '../components/SessionCard';
import { SessionStatsBlock } from '../components/SessionBreakdown';
import SessionGradeChart from '../components/SessionGradeChart';
import PhotoViewer, { usePhotoOrigins, PhotoClipContext } from '../components/PhotoViewer';
import VideoPlaceholder, { isVideoUri } from '../components/VideoPlaceholder';
import { removeMediaPrompt } from '../utils/media';

// Defined at module scope so it never remounts when SessionsScreen re-renders.
// Owns the keyboardDidShow listener so scroll fires reliably after keyboard animation.
let _cachedDays: DaySession[] = [];
// How many cards at the top of the list load complete before it's shown.
const PREFETCH_CARDS = 8;
// Session cards are added to the list this many at a time as you scroll, so
// someone with a long history doesn't mount (and load photos and likes for)
// every session they've ever logged at once.
const SESSIONS_PAGE = 10;

// Multiline input that sizes itself to its text. iOS's own multiline growth (and the
// height onContentSizeChange reports) is unreliable on device: inputs either stayed one
// line tall and scrolled, or ballooned. Instead, an invisible Text with the same style
// and width wraps the current text and its measured height drives the input's height.
// Defined at module level so the height state doesn't remount the input mid-edit.
function AutoGrowTextInput({ style, containerStyle, onChangeText, defaultValue, placeholder, ...props }: TextInputProps & { containerStyle?: any }) {
  const [text, setText] = useState(defaultValue ?? '');
  const [height, setHeight] = useState<number | undefined>(undefined);
  return (
    <View style={containerStyle}>
      <Text
        style={[style, { position: 'absolute', left: 0, right: 0, opacity: 0 }]}
        onLayout={e => setHeight(Math.ceil(e.nativeEvent.layout.height))}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        {text || placeholder || ' '}
      </Text>
      <TextInput
        {...props}
        defaultValue={defaultValue}
        placeholder={placeholder}
        multiline
        scrollEnabled={false}
        style={[style, height !== undefined && { height }]}
        onChangeText={t => { setText(t); onChangeText?.(t); }}
      />
    </View>
  );
}

// calendarMode: the Sessions tab's Calendar toggle — shows the month view in
// place of the list. Picking a date hands back to the list via onShowList.
export default function SessionsScreen({ calendarMode = false, onShowList }: { calendarMode?: boolean; onShowList?: () => void } = {}) {
  const { colors } = useTheme();
  const { user, avatarUrl, localAvatarUri } = useAuth();
  const { screen, tabResetCount, pendingSessionId: navPendingSessionId, clearPendingSessionId, viewFriendProfile } = useNav();
  const tabBarSpace = useTabBarSpace();
  const detailTopInset = useDetailTopInset();

  // Keep refs current so load() (stable useCallback with [] deps) can read
  // the latest navPendingSessionId without a stale closure
  const navPendingRef = useRef(navPendingSessionId);
  navPendingRef.current = navPendingSessionId;
  const clearNavPendingRef = useRef(clearPendingSessionId);
  clearNavPendingRef.current = clearPendingSessionId;

  useEffect(() => {
    if (tabResetCount['sessions']) { setSelectedDay(null); setActiveSessionExpanded(false); }
  }, [tabResetCount['sessions']]);

  // Leaving the tab closes a past session (like tapping back), so coming back
  // shows the list. An open active session stays open.
  useEffect(() => {
    if (screen !== 'sessions') setSelectedDay(null);
  }, [screen]);

  const [days, setDays] = useState<DaySession[]>(_cachedDays);
  // Open a session someone navigated to (e.g. from a notification) once it's in
  // the list. Declared after `days` — above it, `days` was undefined in the deps,
  // so this never re-ran when the sessions finished loading.
  useEffect(() => {
    if (!navPendingSessionId) return;
    // The active session is its own card at the top, so it needn't be in the
    // list yet (an empty one may never be) — e.g. the header's + button.
    const target = navPendingSessionId === getActiveSessionId()
      || days.find(d => d.sessionId === navPendingSessionId);
    if (target) {
      revealSession(navPendingSessionId);
      clearPendingSessionId();
    }
  }, [navPendingSessionId, days]);
  // The list stays hidden (spinner) until the first load has the top cards'
  // photos and likes/comments ready, then eases up all at once like the
  // Activity feed.
  const [listReady, setListReady] = useState(false);
  const listReadyRef = useRef(false);
  const listEntrance = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!listReady) return;
    Animated.timing(listEntrance, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [listReady]);
  const [activeSessionExpanded, setActiveSessionExpanded] = useState(false);
  const [selectedDay, setSelectedDay] = useState<DaySession | null>(null);
  const [logModalVisible, setLogModalVisible] = useState(false);
  const [modalSessionId, setModalSessionId] = useState<string | undefined>();
  const [editingClimb, setEditingClimb] = useState<Climb | undefined>();
  // Preset placeholders in the active session, and the one being logged
  const [pending, setPending] = useState<PendingPresetClimb[]>([]);
  const [loggingPending, setLoggingPending] = useState<PendingPresetClimb | null>(null);
  const pendingPrefill = useMemo(() => loggingPending ? prefillFromPending(loggingPending) : undefined, [loggingPending]);
  const [presetPicker, setPresetPicker] = useState<ClimbPreset[] | null>(null);
  // "Save as preset" from a past session: the editor opens with its climbs
  const [presetDraft, setPresetDraft] = useState<{ name: string; climbs: PresetClimb[] } | null>(null);
  const [detailClimb, setDetailClimb] = useState<Climb | null>(null);
  // Edit form opened from a climb's page; it sits on top of that page.
  const [detailEditOpen, setDetailEditOpen] = useState(false);
  const [changeDateSession, setChangeDateSession] = useState<DaySession | null>(null);
  const [selectedCalDate, setSelectedCalDate] = useState<string | undefined>();
  const [sessionTitle, setSessionTitle] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  // Which picker card (Location / Climbing with) has its sheet open, so it can be highlighted
  const [openPickerCard, setOpenPickerCard] = useState<'location' | 'friends' | null>(null);
  const titleInputValue = useRef('');
  const [sessionNotes, setSessionNotes] = useState('');
  const [sessionFriends, setSessionFriends] = useState<{ id: string; name: string }[]>([]);
  const [sessionLocation, setSessionLocation] = useState('');
  const [sessionMediaItems, setSessionMediaItems] = useState<{ uri: string; type: 'photo' | 'video' }[]>([]);
  const [editingNotes, setEditingNotes] = useState(false);
  const [shareDay, setShareDay] = useState<DaySession | null>(null);
  const [viewerUris, setViewerUris] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const { origins: photoOrigins, register: registerPhoto } = usePhotoOrigins();
  const notesInputValue = useRef('');
  const [listScrollEnabled, setListScrollEnabled] = useState(true);
  const pendingSessionId = useRef<string | null>(null);
  const sessionsScrollRef = useRef<ScrollView>(null);
  const sessionCardOffsets = useRef<Record<string, number>>({});
  const scrollToSessionTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Active-session card state — hoisted out of ActiveSessionCard (and
  // SessionEditModalContent's detailScrollRef, shared since the two are
  // mutually exclusive) so those render helpers can be called as plain
  // functions instead of JSX elements. Declaring them as nested function
  // *components* previously gave them a new identity on every render,
  // which force-remounted their children (e.g. FriendPicker) — closing its
  // modal — any time their own state changed.
  const [activeTitle, setActiveTitle] = useState('');
  const [activeEditingTitle, setActiveEditingTitle] = useState(false);
  const activeTitleInputValue = useRef('');
  const [activeNotes, setActiveNotes] = useState('');
  const [activeEditingNotes, setActiveEditingNotes] = useState(false);
  const activeNotesInputValue = useRef('');
  // "Add a title / notes?" prompt shown on End Session when either is blank
  const [endPrompt, setEndPrompt] = useState<{ title: string; notes: string } | null>(null);
  const endPromptTitle = useRef('');
  const endPromptNotes = useRef('');
  const [activeFriends, setActiveFriends] = useState<{ id: string; name: string }[]>([]);
  const [activeLocation, setActiveLocation] = useState('');
  const [activeMediaItems, setActiveMediaItems] = useState<{ uri: string; type: 'photo' | 'video' }[]>([]);
  const detailScrollRef = useRef<ScrollView>(null);
  const detailScrollY = useRef(0);
  // The Notes card in whichever detail view is open (only one is at a time)
  const notesCardRef = useRef<View>(null);

  // Tapping into Notes mounts its input and opens the keyboard, but nothing scrolls the
  // card into view, so when it sits low on the screen the keyboard covers it. Once the
  // keyboard is up, nudge the page up just enough to show the whole card above it.
  const isEditingNotes = activeEditingNotes || editingNotes;
  useEffect(() => {
    if (!isEditingNotes) return;
    const sub = Keyboard.addListener('keyboardDidShow', (e: KeyboardEvent) => {
      notesCardRef.current?.measureInWindow((_x, y, _w, h) => {
        const overlap = y + h + SPACING.lg - e.endCoordinates.screenY;
        if (overlap > 0) detailScrollRef.current?.scrollTo({ y: detailScrollY.current + overlap, animated: true });
      });
    });
    return () => sub.remove();
  }, [isEditingNotes]);

  // Sync editing state when a different session is opened
  useEffect(() => {
    setSessionTitle(selectedDay?.title ?? '');
    setSessionNotes(selectedDay?.notes ?? '');
    setSessionFriends(selectedDay?.friends ?? []);
    setSessionLocation(selectedDay?.location ?? '');
    if (selectedDay?.mediaUris && selectedDay.mediaUris.length > 0) {
      setSessionMediaItems(selectedDay.mediaUris.map((uri, i) => ({ uri, type: selectedDay.mediaTypes?.[i] ?? 'photo' })));
    } else {
      setSessionMediaItems([]);
    }
    setEditingNotes(false);
    setEditingTitle(false);
  }, [selectedDay?.sessionId]);

  // Location and friends can be set from the log-climb sheet, so keep them in sync with the stored session
  useEffect(() => {
    setSessionLocation(selectedDay?.location ?? '');
  }, [selectedDay?.sessionId, selectedDay?.location]);
  useEffect(() => {
    setSessionFriends(selectedDay?.friends ?? []);
  }, [selectedDay?.sessionId, selectedDay?.friends]);


  const todayISO = getTodayISO();
  const selectedDayRef = useRef<DaySession | null>(null);
  selectedDayRef.current = selectedDay;

  const load = useCallback(async () => {
    await restoreActiveSession();
    const [sessions, allClimbs] = await Promise.all([getAllSessions(), getAllClimbs()]);
    const activeId = getActiveSessionId();
    // Placeholders only live in the active session
    await prunePending(activeId);
    setPending(activeId ? await getPendingForSession(activeId) : []);

    const sessionIdsWithClimbs = new Set(allClimbs.map(c => c.sessionId));
    // Batch-delete empty sessions in one write instead of one per session.
    // Skipped while a post-login cloud merge is still in flight: mergeData
    // writes sessions before their climbs, so a session that looks empty here
    // may just be mid-sync, not actually abandoned — see isInitialSyncSettled.
    if (isInitialSyncSettled()) {
      const emptyIds = sessions
        .filter(s => !sessionIdsWithClimbs.has(s.id) && s.id !== activeId)
        .map(s => s.id);
      await cleanupEmptySessions(emptyIds);
    }

    const activeSessions = sessions.filter(s => sessionIdsWithClimbs.has(s.id) || s.id === activeId);

    const result: DaySession[] = activeSessions
      .map(s => ({
        date: s.date,
        sessionId: s.id,
        climbs: orderClimbs(allClimbs.filter(c => c.sessionId === s.id), s.climbOrder),
        climbOrder: s.climbOrder,
        startedAt: s.startedAt ?? '',
        lastClimbAt: s.lastClimbAt,
        endedAt: s.endedAt,
        title: s.title,
        notes: s.notes,
        friends: s.friends,
        location: s.location,
        mediaUris: s.mediaUris && s.mediaUris.length > 0 ? s.mediaUris : s.mediaUri ? [s.mediaUri] : [],
        mediaTypes: s.mediaUris && s.mediaUris.length > 0 ? (s.mediaTypes ?? []) : s.mediaType ? [s.mediaType] : [],
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    // First load only (later reloads, e.g. after a save, show right away).
    // Only the top cards are on screen at first; the rest load their own
    // details as you scroll, so there's no need to wait on all of them.
    if (!listReadyRef.current) {
      await prefetchSessionCards(result.slice(0, PREFETCH_CARDS));
      // Everyone else's likes/comments in one batch in the background, so
      // cards further down don't each fetch their own as they appear
      prefetchSessionCards(result.slice(PREFETCH_CARDS), 30000, 0).catch(() => {});
    }
    listReadyRef.current = true;

    _cachedDays = result;
    setDays(result);
    setListReady(true);

    // Handle cross-tab deep-link (e.g. stats → this session) when the sessions
    // screen wasn't mounted yet and days was empty when the effect first fired
    const navId = navPendingRef.current;
    if (navId) {
      const navTarget = result.find(d => d.sessionId === navId);
      if (navTarget) {
        revealSession(navId);
        clearNavPendingRef.current();
        return;
      }
    }

    // Navigate into a newly-created past session after saving
    if (pendingSessionId.current) {
      const targetId = pendingSessionId.current;
      const target = result.find(d => d.sessionId === targetId);
      pendingSessionId.current = null;
      if (target) { scrollToSessionCard(targetId); return; }
    }

    // Keep selectedDay in sync after reload (use ref to avoid stale closure)
    const current = selectedDayRef.current;
    if (current) {
      const updated = result.find(d => d.sessionId === current.sessionId);
      setSelectedDay(updated ?? null);
    }
  }, []); // stable — selectedDay accessed via ref

  useEffect(() => { load(); }, []);
  // The tab stays mounted while you're elsewhere; refresh when you come back.
  useOnTabReturn(load);


  // Register load() so BottomTabBar can trigger a refresh after saving via FAB
  useEffect(() => {
    setSessionsRefreshCallback(load);
    return () => setSessionsRefreshCallback(null);
  }, [load]);

  // Tapping the already-selected Sessions tab jumps the list back to the top.
  useEffect(() => {
    setSessionsScrollTopCallback(() => sessionsScrollRef.current?.scrollTo({ y: 0, animated: true }));
    return () => setSessionsScrollTopCallback(null);
  }, []);

  const activeSessionId = getActiveSessionId();
  const activeSession = activeSessionId ? (days.find(d => d.sessionId === activeSessionId) ?? null) : null;
  const listDays = days.filter(d => d.sessionId !== activeSessionId);
  const listDaysRef = useRef(listDays);
  listDaysRef.current = listDays;
  const [visibleCount, setVisibleCount] = useState(SESSIONS_PAGE);
  // Calendar streak bands: weeks in a run of 2+, counting sessions with entries
  const streakWeeks = useMemo(
    () => streakBandWeeks(days.filter(d => d.climbs.length > 0).map(d => d.date)),
    [days],
  );

  // Streak banners: one per 2+ week streak, on the first session of its last week
  const streakBySession = useMemo(
    () => sessionStreakMap(days.filter(d => d.climbs.length > 0).map(d => ({ id: d.sessionId, date: d.date, startedAt: d.startedAt }))),
    [days],
  );

  // Medals per session (gold needs every earlier session, which `days` has)
  const { badgesBySession, trophiesBySession } = useMemo(
    () => computeAchievements(
      days.flatMap(d => d.climbs),
      days.map(d => ({ id: d.sessionId, date: d.date, startedAt: d.startedAt })),
    ),
    [days],
  );

  // After editing from a climb's page, show the saved version of that climb
  // (or close the page if the climb no longer exists).
  useEffect(() => {
    if (!detailClimb) return;
    const fresh = days.flatMap(d => d.climbs).find(c => c.id === detailClimb.id);
    if (fresh !== detailClimb) setDetailClimb(fresh ?? null);
  }, [days]);
  const activeDates = [...new Set(days.map(d => d.date))];
  // Each day's climbing types (in the Type picker's order) as their colours, for the calendar rings
  const dateTypeColors: Record<string, string[]> = {};
  for (const d of days) {
    const types = new Set([...(dateTypeColors[d.date] ?? []), ...d.climbs.map(c => c.type)]);
    dateTypeColors[d.date] = [...types];
  }
  for (const date in dateTypeColors) {
    const types = dateTypeColors[date];
    dateTypeColors[date] = CLIMB_TYPES.filter(t => types.includes(t.id)).map(t => t.color);
  }

  // Sync active-session editing state when a different session becomes active
  useEffect(() => {
    setActiveTitle(activeSession?.title ?? '');
    setActiveNotes(activeSession?.notes ?? '');
    setActiveFriends(activeSession?.friends ?? []);
    setActiveLocation(activeSession?.location ?? '');
    if (activeSession?.mediaUris && activeSession.mediaUris.length > 0) {
      setActiveMediaItems(activeSession.mediaUris.map((uri, i) => ({ uri, type: activeSession.mediaTypes?.[i] ?? 'photo' })));
    } else {
      setActiveMediaItems([]);
    }
    setActiveEditingNotes(false);
    setActiveEditingTitle(false);
  }, [activeSession?.sessionId]);

  useEffect(() => {
    setActiveLocation(activeSession?.location ?? '');
  }, [activeSession?.sessionId, activeSession?.location]);
  useEffect(() => {
    setActiveFriends(activeSession?.friends ?? []);
  }, [activeSession?.sessionId, activeSession?.friends]);

  // ── Helpers ──────────────────────────────────────────────────────────────────

  async function openPresetPicker() {
    const presets = await getAllPresets();
    if (presets.length === 0) {
      Alert.alert('No presets yet', 'Make one in Projects → Presets: a list of climbs you do every session, like a board warmup.');
      return;
    }
    setPresetPicker(presets);
  }

  async function loadPreset(preset: ClimbPreset) {
    setPresetPicker(null);
    if (!activeSessionId) return;
    await addPresetToSession(activeSessionId, preset);
    setPending(await getPendingForSession(activeSessionId));
  }

  async function skipPending(p: PendingPresetClimb) {
    if (!activeSessionId) return;
    await removePending(activeSessionId, p.pendingId);
    setPending(await getPendingForSession(activeSessionId));
  }

  // Long-press-and-drag on a session's climbs. Shows the new order straight
  // away, then saves it to the session (which syncs it).
  async function handleReorderClimbs(sessionId: string, displayed: Climb[]) {
    const day = days.find(d => d.sessionId === sessionId) ?? (selectedDayRef.current?.sessionId === sessionId ? selectedDayRef.current : null);
    if (!day) return;
    const order = climbOrderFromDisplayed(displayed, day.climbs);
    const updater = (d: DaySession): DaySession =>
      d.sessionId === sessionId ? { ...d, climbs: orderClimbs(d.climbs, order), climbOrder: order } : d;
    setDays(prev => prev.map(updater));
    setSelectedDay(prev => prev ? updater(prev) : null);
    await saveClimbOrder(sessionId, order);
    triggerFeedRefresh();
  }

  // A prop, not setNativeProps: the page must stop scrolling before the finger
  // moves, or iOS hands the drag to the scroll view and cancels the pick-up.
  const [climbDragging, setClimbDragging] = useState(false);
  // Lets a held climb scroll the page when it's dragged near the top or bottom
  const detailContentH = useRef(0);
  const detailViewH = useRef(0);
  const climbAutoScroll = {
    scrollTo: (y: number) => detailScrollRef.current?.scrollTo({ y, animated: false }),
    metrics: () => ({ offset: detailScrollY.current, contentH: detailContentH.current, viewH: detailViewH.current }),
    topInset: detailTopInset,
    bottomInset: tabBarSpace,
  };
  const lockDetailScroll = () => setClimbDragging(true);
  const unlockDetailScroll = () => setClimbDragging(false);

  function saveSessionAsPreset(day: DaySession) {
    // Climbs only (not hangs/lifts), in the order they were logged
    const climbs = [...day.climbs]
      .filter(c => c.type !== 'hangboard' && c.type !== 'lift')
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(presetClimbFromClimb);
    if (climbs.length === 0) {
      Alert.alert('Nothing to save', 'This session has no climbs to turn into a preset.');
      return;
    }
    setPresetDraft({ name: day.title?.trim() || '', climbs });
  }

  function openLogModal(sessionId: string) {
    setModalSessionId(sessionId);
    setLogModalVisible(true);
  }

  async function handleSaveSessionMeta(notes: string, friends: { id: string; name: string }[], location: string, mediaItems?: { uri: string; type: 'photo' | 'video' }[], title?: string) {
    if (!selectedDayRef.current) return;
    const sessions = await getAllSessions();
    const session = sessions.find(s => s.id === selectedDayRef.current!.sessionId);
    if (!session) return;
    const mediaUris = mediaItems?.map(m => m.uri);
    const mediaTypes = mediaItems?.map(m => m.type);
    const newTitle = title !== undefined ? title : session.title;
    const updatedSession = { ...session, title: newTitle || undefined, notes, friends, location: location || undefined, mediaUris, mediaTypes, mediaUri: mediaUris?.[0], mediaType: mediaTypes?.[0] };
    await saveSession(updatedSession);
    triggerFeedRefresh();
    if (user) syncSessionToCloud(updatedSession, user.id).catch(() => {});
    const updater = (d: DaySession) =>
      d.sessionId === session.id ? { ...d, title: newTitle || undefined, notes, friends, location: location || undefined, mediaUris: mediaUris ?? [], mediaTypes: mediaTypes ?? [] } : d;
    setDays(prev => prev.map(updater));
    setSelectedDay(prev => prev ? updater(prev) : null);
  }

  async function handleSaveActiveSessionMeta(sessionId: string, notes: string, friends: { id: string; name: string }[], location: string, mediaItems?: { uri: string; type: 'photo' | 'video' }[], title?: string) {
    const sessions = await getAllSessions();
    const session = sessions.find(s => s.id === sessionId);
    if (!session) return;
    const mediaUris = mediaItems?.map(m => m.uri);
    const mediaTypes = mediaItems?.map(m => m.type);
    const newTitle = title !== undefined ? title : session.title;
    const updatedSession = { ...session, title: newTitle || undefined, notes, friends, location: location || undefined, mediaUris, mediaTypes, mediaUri: mediaUris?.[0], mediaType: mediaTypes?.[0] };
    await saveSession(updatedSession);
    triggerFeedRefresh();
    if (user) syncSessionToCloud(updatedSession, user.id).catch(() => {});
    setDays(prev => prev.map(d => d.sessionId === sessionId ? { ...d, title: newTitle || undefined, notes, friends, location: location || undefined, mediaUris: mediaUris ?? [], mediaTypes: mediaTypes ?? [] } : d));
  }

  // Ends the active session as it stands; once ended it shows in the activity feed
  async function finishActiveSession() {
    setActiveSessionExpanded(false);
    if (activeSessionId) {
      await endSession(activeSessionId);
      const sessions = await getAllSessions();
      const ended = sessions.find(s => s.id === activeSessionId);
      if (ended && user) syncSessionToCloud(ended, user.id).catch(() => {});
    }
    await load();
  }

  // End Session: if the title or notes are blank, ask for them first (Skip ends as-is)
  async function requestEndSession() {
    // Nothing logged (no climbs, hangs or lifts): discard the session instead of posting it
    if (activeSessionId && activeSession && activeSession.climbs.length === 0) {
      Keyboard.dismiss();
      setActiveSessionExpanded(false);
      await deleteSession(activeSessionId);
      await load();
      return;
    }
    // Take any text still being typed, not just what's been saved
    const title = (activeEditingTitle ? activeTitleInputValue.current : activeTitle).trim();
    const notes = (activeEditingNotes ? activeNotesInputValue.current : activeNotes).trim();
    Keyboard.dismiss();
    if (title && notes) { finishActiveSession(); return; }
    endPromptTitle.current = title;
    endPromptNotes.current = notes;
    setEndPrompt({ title, notes });
  }

  async function saveAndEndFromPrompt() {
    const title = endPromptTitle.current.trim();
    const notes = endPromptNotes.current.trim();
    setEndPrompt(null);
    if (activeSession) {
      setActiveTitle(title);
      setActiveNotes(notes);
      await handleSaveActiveSessionMeta(activeSession.sessionId, notes, activeFriends, activeLocation, activeMediaItems, title);
    }
    await finishActiveSession();
  }

  function skipFromPrompt() {
    setEndPrompt(null);
    finishActiveSession();
  }

  async function handlePickActiveSessionMedia(sessionId: string, currentMediaItems: { uri: string; type: 'photo' | 'video' }[], setMediaItems: React.Dispatch<React.SetStateAction<{ uri: string; type: 'photo' | 'video' }[]>>, notes: string, friends: { id: string; name: string }[], location: string) {
    const videosLeft = await videosLeftInSession(sessionId, currentMediaItems, { skipSessionMedia: true });
    Alert.alert('Add Photo or Video', sourceMenuMessage(videosLeft), [
      { text: 'Camera',        onPress: () => launchActiveSessionMedia('camera', sessionId, currentMediaItems, setMediaItems, notes, friends, location) },
      { text: 'Photo Library', onPress: () => launchActiveSessionMedia('library', sessionId, currentMediaItems, setMediaItems, notes, friends, location) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  // Upload newly picked session media, then put the links into the session as
  // stored *now*, not the list read when the pick started: a clip removed while
  // it uploaded used to come back when that old list was saved. Removed clips'
  // uploads are deleted again, and the app's copies of uploaded files go.
  // Returns the session's media after the update, or null if nothing changed.
  async function uploadPickedSessionMedia(
    sessionId: string,
    items: { uri: string; type: 'photo' | 'video' }[],
    isPermanentCopy: boolean[],
    accessToken: string,
  ): Promise<{ uris: string[]; types: ('photo' | 'video')[]; uploaded: Map<string, string> } | null> {
    if (!user) return null;
    const uploaded = new Map<string, string>();
    for (const item of items) {
      try {
        const path = clipUploadPath(user.id, `session_${sessionId}`, item.uri, uploadExt(item.type));
        uploaded.set(item.uri, await compressAndUpload(item.uri, item.type, path, accessToken));
      } catch (uploadErr: any) {
        // Keep the local file; reuploadMissingMedia retries it
        console.warn('[uploadPickedSessionMedia] R2 upload failed:', uploadErr);
      }
    }
    if (uploaded.size === 0) return null;

    const sess = (await getAllSessions()).find(s => s.id === sessionId);
    let result: { uris: string[]; types: ('photo' | 'video')[]; uploaded: Map<string, string> } | null = null;
    if (sess) {
      const storedUris = sess.mediaUris ?? (sess.mediaUri ? [sess.mediaUri] : []);
      const next = applyUploadedMedia(
        { uris: storedUris, types: storedUris.map((_, i) => sess.mediaTypes?.[i] ?? sess.mediaType) },
        uploaded,
        items.filter((_, i) => !isPermanentCopy[i]),
      );
      if (next.removed.length) deleteR2MediaUrls(next.removed).catch(() => {});
      const updated = { ...sess, mediaUris: next.uris, mediaTypes: next.types, mediaUri: next.uris[0], mediaType: next.types[0] };
      await saveSession(updated);
      syncSessionToCloud(updated, user.id).catch(() => {});
      triggerFeedRefresh();
      triggerProjectsRefresh();
      result = { uris: next.uris, types: next.types, uploaded };
    } else {
      // Session deleted while uploading
      deleteR2MediaUrls([...uploaded.values()]).catch(() => {});
    }
    items.forEach((item, i) => {
      if (isPermanentCopy[i] && uploaded.has(item.uri)) {
        FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
      }
    });
    return result;
  }

  async function launchActiveSessionMedia(source: 'camera' | 'library', sessionId: string, currentMediaItems: { uri: string; type: 'photo' | 'video' }[], setMediaItems: React.Dispatch<React.SetStateAction<{ uri: string; type: 'photo' | 'video' }[]>>, notes: string, friends: { id: string; name: string }[], location: string) {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow camera access in Settings.'); return; }
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow photo library access in Settings.'); return; }
    }
    const videosLeft = await videosLeftInSession(sessionId, currentMediaItems, { skipSessionMedia: true });
    const options = PICKER_OPTIONS;
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await pickFromLibrary();
    if (result.canceled || !result.assets?.length) return;
    const assets = keepVideosWithinLimit(dropLongVideos(result.assets), videosLeft);
    if (!assets.length) return;
    if (!user) return;

    const startIdx = currentMediaItems.length;
    const mediaDir = `${FileSystem.documentDirectory}coco_media/`;
    try { await FileSystem.makeDirectoryAsync(mediaDir, { intermediates: true }); } catch {}
    const permanentItems: { uri: string; type: 'photo' | 'video' }[] = [];
    const isPermanentCopy: boolean[] = [];
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      const destUri = `${mediaDir}session_${sessionId}_${startIdx + i}_${Date.now()}.${localExt(asset)}`;
      try {
        await FileSystem.copyAsync({ from: asset.uri, to: destUri });
        permanentItems.push({ uri: destUri, type: assetType(asset) });
        isPermanentCopy.push(true);
      } catch (copyErr: any) {
        console.warn('[launchActiveSessionMedia] copy to permanent storage failed:', copyErr);
        permanentItems.push({ uri: asset.uri, type: assetType(asset) });
        isPermanentCopy.push(false);
      }
    }

    const withLocal = [...currentMediaItems, ...permanentItems];
    setMediaItems(withLocal);

    const permanentOnly = permanentItems.filter((_, i) => isPermanentCopy[i]);
    if (permanentOnly.length > 0) {
      const withPermanent = [...currentMediaItems, ...permanentOnly];
      await handleSaveActiveSessionMeta(sessionId, notes, friends, location, withPermanent);
    }

    const { data: { session: authSession } } = await supabase.auth.getSession();
    if (!authSession) {
      console.warn('[launchActiveSessionMedia] no auth session — upload skipped, file:// saved for retry');
      return;
    }

    const done = await uploadPickedSessionMedia(sessionId, permanentItems, isPermanentCopy, authSession.access_token);
    if (done) {
      setMediaItems(prev => prev.map(m => ({ uri: done.uploaded.get(m.uri) ?? m.uri, type: m.type })));
      setDays(prev => prev.map(d => d.sessionId === sessionId ? { ...d, mediaUris: done.uris, mediaTypes: done.types } : d));
    }
  }

  function handleRemoveActiveSessionMediaItem(index: number, sessionId: string, currentMediaItems: { uri: string; type: 'photo' | 'video' }[], setMediaItems: (items: { uri: string; type: 'photo' | 'video' }[]) => void, notes: string, friends: { id: string; name: string }[], location: string) {
    Alert.alert(...removeMediaPrompt(currentMediaItems[index]?.type ?? 'photo'), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: () => {
          const removedUri = currentMediaItems[index]?.uri;
          const updated = currentMediaItems.filter((_, i) => i !== index);
          setMediaItems(updated);
          handleSaveActiveSessionMeta(sessionId, notes, friends, location, updated);
          if (removedUri?.startsWith('http')) {
            deleteR2MediaUrls([removedUri]).catch(() => {});
          }
        },
      },
    ]);
  }

  async function handleSaveTitle(title: string) {
    setSessionTitle(title);
    setEditingTitle(false);
    await handleSaveSessionMeta(sessionNotes, sessionFriends, sessionLocation, sessionMediaItems, title);
  }

  async function handlePickSessionMedia() {
    const videosLeft = await videosLeftInSession(selectedDayRef.current?.sessionId, sessionMediaItems, { skipSessionMedia: true });
    Alert.alert('Add Photo or Video', sourceMenuMessage(videosLeft), [
      { text: 'Camera',        onPress: () => launchSessionMedia('camera') },
      { text: 'Photo Library', onPress: () => launchSessionMedia('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function launchSessionMedia(source: 'camera' | 'library') {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow camera access in Settings.'); return; }
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow photo library access in Settings.'); return; }
    }
    const videosLeft = await videosLeftInSession(selectedDayRef.current?.sessionId, sessionMediaItems, { skipSessionMedia: true });
    const options = PICKER_OPTIONS;
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await pickFromLibrary();
    if (result.canceled || !result.assets?.length) return;
    const assets = keepVideosWithinLimit(dropLongVideos(result.assets), videosLeft);
    if (!assets.length) return;

    if (!user || !selectedDayRef.current) return;

    const sessionId = selectedDayRef.current.sessionId;
    const startIdx = sessionMediaItems.length;

    // Copy each picked file to permanent document storage so the URI survives
    // iOS clearing the ImagePicker temp directory if the app is closed mid-upload.
    const mediaDir = `${FileSystem.documentDirectory}coco_media/`;
    try { await FileSystem.makeDirectoryAsync(mediaDir, { intermediates: true }); } catch {}
    const permanentItems: { uri: string; type: 'photo' | 'video' }[] = [];
    const isPermanentCopy: boolean[] = [];
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      const destUri = `${mediaDir}session_${sessionId}_${startIdx + i}_${Date.now()}.${localExt(asset)}`;
      try {
        await FileSystem.copyAsync({ from: asset.uri, to: destUri });
        permanentItems.push({ uri: destUri, type: assetType(asset) });
        isPermanentCopy.push(true);
      } catch (copyErr: any) {
        console.warn('[launchSessionMedia] copy to permanent storage failed:', copyErr);
        // Fall back to temp URI so the photo appears immediately; upload will
        // still be attempted below, and if it succeeds the R2 URL persists.
        permanentItems.push({ uri: asset.uri, type: assetType(asset) });
        isPermanentCopy.push(false);
      }
    }

    // Show the photo in the UI immediately (may include temp URIs).
    const withLocal = [...sessionMediaItems, ...permanentItems];
    setSessionMediaItems(withLocal);

    // Only persist items that were copied to permanent storage — temp URIs
    // will not survive an app restart so saving them to AsyncStorage is
    // misleading (they'd be found as stale file:// paths and dropped).
    const permanentOnly = permanentItems.filter((_, i) => isPermanentCopy[i]);
    if (permanentOnly.length > 0) {
      const withPermanent = [...sessionMediaItems, ...permanentOnly];
      // Await so file:// paths are persisted before upload (and possible deletion).
      await handleSaveSessionMeta(sessionNotes, sessionFriends, sessionLocation, withPermanent);
    }

    // Upload to R2 in the foreground.
    const { data: { session: authSession } } = await supabase.auth.getSession();
    if (!authSession) {
      console.warn('[launchSessionMedia] no auth session — upload skipped, file:// saved for retry');
      return;
    }

    const done = await uploadPickedSessionMedia(sessionId, permanentItems, isPermanentCopy, authSession.access_token);
    if (done) {
      setSessionMediaItems(prev => prev.map(m => ({ uri: done.uploaded.get(m.uri) ?? m.uri, type: m.type })));
      // By the captured sessionId, not selectedDayRef (null if the user left mid-upload)
      const dayUpdater = (d: DaySession): DaySession =>
        d.sessionId === sessionId ? { ...d, mediaUris: done.uris, mediaTypes: done.types } : d;
      setDays(prev => prev.map(dayUpdater));
      setSelectedDay(prev => prev?.sessionId === sessionId ? dayUpdater(prev) : prev);
    }
  }

  function handleRemoveSessionMediaItem(index: number) {
    Alert.alert(...removeMediaPrompt(sessionMediaItems[index]?.type ?? 'photo'), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: () => {
          const removedUri = sessionMediaItems[index]?.uri;
          const updated = sessionMediaItems.filter((_, i) => i !== index);
          setSessionMediaItems(updated);
          handleSaveSessionMeta(sessionNotes, sessionFriends, sessionLocation, updated);
          if (removedUri?.startsWith('http')) {
            deleteR2MediaUrls([removedUri]).catch(() => {});
          }
        },
      },
    ]);
  }

  function handleRemoveClimbMediaItem(climbId: string, uri: string) {
    Alert.alert(...removeMediaPrompt(isVideoUri(uri) ? 'video' : 'photo', ' from the climb'), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: async () => {
          const climbs = await getAllClimbs();
          const climb = climbs.find(c => c.id === climbId);
          if (!climb) return;
          const idx = climb.mediaUris?.indexOf(uri) ?? -1;
          let updatedClimb: Climb;
          if (idx >= 0 && climb.mediaUris) {
            const newUris = climb.mediaUris.filter((_, i) => i !== idx);
            const newTypes = climb.mediaTypes?.filter((_, i) => i !== idx);
            updatedClimb = { ...climb, mediaUris: newUris, mediaTypes: newTypes, mediaUri: newUris[0], mediaType: newTypes?.[0] };
          } else {
            updatedClimb = { ...climb, mediaUri: undefined, mediaType: undefined };
          }
          await saveClimb(updatedClimb);
          if (uri.startsWith('http')) {
            deleteR2MediaUrls([uri]).catch(() => {});
          }
          load();
        },
      },
    ]);
  }

  function handleSaveNotes(text: string) {
    setSessionNotes(text);
    setEditingNotes(false);
    handleSaveSessionMeta(text, sessionFriends, sessionLocation, sessionMediaItems);
  }



  async function handleAddPastSession(dateStr: string) {
    const sessionId = await getOrCreateSessionForDate(dateStr, 'indoor');
    pendingSessionId.current = sessionId;
    setModalSessionId(sessionId);
    setLogModalVisible(true);
  }

  function scrollToSessionCard(
    sessionId: string,
    findAttemptsLeft = 10,
    stabilizeAttemptsLeft = 20,
    lastSeenY: number | null = null,
  ) {
    scrollToSessionTimeoutsRef.current.forEach(clearTimeout);
    scrollToSessionTimeoutsRef.current = [];
    // Make sure the card is part of the list (it's shown a page at a time)
    const index = listDaysRef.current.findIndex(d => d.sessionId === sessionId);
    if (index >= 0) setVisibleCount(c => (index >= c ? index + SESSIONS_PAGE : c));
    const y = sessionCardOffsets.current[sessionId];
    if (y === undefined) {
      // Not measured yet at all — keep waiting for the first onLayout.
      if (findAttemptsLeft > 0) {
        scrollToSessionTimeoutsRef.current.push(setTimeout(
          () => scrollToSessionCard(sessionId, findAttemptsLeft - 1, stabilizeAttemptsLeft, lastSeenY), 50,
        ));
      }
      return;
    }
    // A card resizing after a condensed/expanded toggle can cascade — a
    // sibling above still growing shifts this card's own position again,
    // so a single onLayout firing with *a* value doesn't mean it's the
    // *final* value. Rather than guess whether enough time/space has
    // passed (four different attempts at that all failed the same way),
    // just poll this offset and only trust it once it reads the same
    // number on two consecutive checks 100ms apart — direct proof it has
    // actually stopped moving, regardless of why. Cap the wait at 2s so a
    // pathological case still resolves to something rather than nothing.
    const settled = lastSeenY !== null && Math.abs(y - lastSeenY) < 0.5;
    if (settled || stabilizeAttemptsLeft <= 0) {
      sessionsScrollRef.current?.scrollTo({ y: Math.max(0, y), animated: true });
      return;
    }
    scrollToSessionTimeoutsRef.current.push(setTimeout(
      () => scrollToSessionCard(sessionId, findAttemptsLeft, stabilizeAttemptsLeft - 1, y), 100,
    ));
  }

  // Scroll a session navigated to from another tab into view. The active
  // session is its own card at the very top, outside the measured list — and
  // when it was just created, maintainVisibleContentPosition pushes it above
  // the viewport once it lays out — so wait for that, then jump to the top.
  function revealSession(sessionId: string) {
    if (sessionId !== getActiveSessionId()) {
      scrollToSessionCard(sessionId);
      return;
    }
    scrollToSessionTimeoutsRef.current.forEach(clearTimeout);
    scrollToSessionTimeoutsRef.current = [setTimeout(
      () => sessionsScrollRef.current?.scrollTo({ y: 0, animated: true }), 150,
    )];
  }

  function handleCalendarSelect(dateStr: string) {
    setSelectedCalDate(dateStr);
    onShowList?.();
    const existing = listDays.find(d => d.date === dateStr);
    if (existing) {
      scrollToSessionCard(existing.sessionId);
    } else {
      handleAddPastSession(dateStr);
    }
  }

  async function handleChangeSessionDate(day: DaySession, newDate: string) {
    const sessions = await getAllSessions();
    const session = sessions.find(s => s.id === day.sessionId);
    if (session) {
      // Start and end keep their time of day on the new date
      const moved = hasRealTime(session.startedAt) && hasRealTime(session.endedAt)
        ? timesToSave(newDate, new Date(session.startedAt), new Date(session.endedAt))
        : { startedAt: moveToDate(session.startedAt, newDate) ?? session.startedAt, endedAt: moveToDate(session.endedAt, newDate) };
      await saveSession({ ...session, date: newDate, ...moved });
      // The picker stays open (it closes from its Done button), so keep it pointed at the moved session
      setChangeDateSession(prev => prev?.sessionId === day.sessionId
        ? { ...prev, date: newDate, startedAt: moved.startedAt ?? prev.startedAt, endedAt: moved.endedAt } : prev);
    }
    await load();
  }

  // Start/end picked in the Edit Date sheet. A session that's still going has no end.
  async function handleChangeSessionTimes(day: DaySession, start: Date, end?: Date) {
    const sessions = await getAllSessions();
    const session = sessions.find(s => s.id === day.sessionId);
    if (!session) return;
    const { startedAt, endedAt } = timesToSave(day.date, start, end);
    const updated = { ...session, startedAt, ...(endedAt ? { endedAt } : {}) };
    await saveSession(updated);
    setChangeDateSession(prev => prev?.sessionId === day.sessionId ? { ...prev, startedAt, endedAt: updated.endedAt } : prev);
    // The lock-screen timer's start is fixed when the activity is created, so recreate it
    if (session.id === getActiveSessionId() && startedAt !== session.startedAt) {
      import('../utils/liveActivity').then(async la => { await la.endLiveActivity(); await la.startLiveActivity(session.id); }).catch(() => {});
    }
    await load();
  }

  const changeDateTimes = useMemo<SessionTimes | undefined>(() => {
    const day = changeDateSession;
    if (!day) return undefined;
    const ongoing = day.sessionId === getActiveSessionId();
    const { start, end } = sheetTimes(day.date, day.startedAt, day.endedAt, day.climbs.map(c => c.date));
    return {
      start,
      end: ongoing ? undefined : end,
      maxStart: ongoing ? new Date() : undefined,
      onChange: (s, e) => handleChangeSessionTimes(day, s, e),
    };
  }, [changeDateSession]);

  async function handleShareDay(day: DaySession) {
    setShareDay(day);
  }

  async function handleDeleteSession(day: DaySession) {
    Alert.alert('Delete Session', 'This will delete the session and all its climbs. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          for (const c of day.climbs) await deleteClimb(c.id);
          await deleteSession(day.sessionId);
          triggerStatsRefresh();
          setSelectedDay(null);
          await load();
        },
      },
    ]);
  }



  // ── Active Session Card ───────────────────────────────────────────────────────

  const SCREEN_WIDTH = Dimensions.get('window').width;
  const SCREEN_HEIGHT = Dimensions.get('window').height;

  function ActiveSessionCard() {
    if (!activeSession) return null;

    const { sends, hardest, projecting, gradedCount, training } = sessionStats(activeSession);
    const hardestTypeColor = CLIMB_TYPES.find(t => t.id === hardest?.type)?.color ?? colors.accent;

    const climbMedia: { uri: string; type: 'photo' | 'video'; fromClimb: true; climbId: string }[] = [];
    for (const c of activeSession.climbs) {
      if (c.mediaUris && c.mediaUris.length > 0) {
        c.mediaUris.forEach((uri, i) => climbMedia.push({ uri, type: c.mediaTypes?.[i] ?? 'photo', fromClimb: true, climbId: c.id }));
      } else if (c.mediaUri) {
        climbMedia.push({ uri: c.mediaUri, type: c.mediaType ?? 'photo', fromClimb: true, climbId: c.id });
      }
    }
    const allActiveMedia = [
      ...activeMediaItems.map((m, i) => ({ ...m, fromClimb: false as const, sessionIndex: i })),
      ...climbMedia,
    ];

    if (!activeSessionExpanded) {
      return (
        <TouchableOpacity
          activeOpacity={0.7}
          // Same box as the expanded header; the negative margin cancels the list's wider
          // padding so the card is the same width in both views
          style={[styles.detailHeader, styles.solidCard, { backgroundColor: colors.bgCard, borderColor: colors.accent, borderWidth: 2, marginBottom: SPACING.lg, marginHorizontal: SPACING.lg - SPACING.xl }]}
          onPress={() => setActiveSessionExpanded(true)}
        >
          <View style={styles.activeBadgeRow}>
            <View style={[styles.activeDot, { backgroundColor: colors.accent }]} />
            <Text style={[styles.detailDay, { color: colors.accent }]}>ACTIVE SESSION</Text>
          </View>
          {activeLocation.trim() ? (
            <View style={styles.detailLocationRow}>
              <Ionicons name="location-sharp" size={12} color={colors.textMuted} />
              <Text style={[styles.detailLocation, { color: colors.textMuted }]} numberOfLines={1}>{activeLocation.trim()}</Text>
            </View>
          ) : null}
          <View style={styles.detailTitleRow}>
            <Text style={[styles.detailTitle, styles.detailTitleHeavy, { color: activeTitle.trim() ? colors.textPrimary : colors.textMuted, flex: 1 }]}>
              {activeTitle.trim() || 'Add a Title'}
            </Text>
          </View>
          <View style={[styles.detailStatsRow, { borderTopColor: colors.border }]}>
            {training ? (
              <View style={styles.todayStat}>
                <Text style={[styles.todayStatVal, { color: colors.textPrimary }]}>{TRAINING_KIND_LABEL[training]}</Text>
                <Text style={[styles.todayStatLbl, { color: colors.textMuted }]}>type</Text>
              </View>
            ) : projecting ? (
              <Text style={[styles.todayStatLbl, { color: colors.accent, fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.md }]}>Projecting</Text>
            ) : (
              <>
                <View style={styles.todayStat}>
                  <Text style={[styles.todayStatVal, { color: colors.textPrimary }]}>{gradedCount}</Text>
                  <Text style={[styles.todayStatLbl, { color: colors.textMuted }]}>climbs</Text>
                </View>
                <View style={styles.todayStat}>
                  <Text style={[styles.todayStatVal, { color: colors.textPrimary }]}>{sends}</Text>
                  <Text style={[styles.todayStatLbl, { color: colors.textMuted }]}>sends</Text>
                </View>
              </>
            )}
            {hardest && (
              <View style={[styles.hardestBadge, { backgroundColor: hardestTypeColor, borderColor: hardestTypeColor }]}>
                <Text style={[styles.hardestText, { color: onColor(hardestTypeColor), fontFamily: FONTS.family.bold }]}>{hardest.grade}</Text>
              </View>
            )}
          </View>

          {/* Actions — nested touchables claim their own taps, so these don't trigger the card's own onPress (expand) */}
          <View style={[styles.detailActions, { marginTop: SPACING.md }]}>
            <TouchableOpacity
              style={[styles.logClimbBtn, styles.solidBtn, { backgroundColor: colors.accent, flex: 1 }]}
              onPress={requestEndSession}
              activeOpacity={0.8}
            >
              <Text style={styles.logClimbBtnText}>End Session</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => setShareDay(activeSession)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>Share</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => setChangeDateSession(activeSession)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>Edit Date</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      );
    }

    return (
      <DetailScreen onBack={() => setActiveSessionExpanded(false)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.detailContainer}>
        <ScrollView
          ref={detailScrollRef}
          scrollEnabled={!climbDragging}
          onContentSizeChange={(_, h) => { detailContentH.current = h; }}
          onLayout={e => { detailViewH.current = e.nativeEvent.layout.height; }}
          contentContainerStyle={[styles.detailContent, { paddingTop: detailTopInset, paddingBottom: tabBarSpace }]}
          onScroll={e => { detailScrollY.current = e.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
        >
          {/* Header: badge, title, stats */}
          <View style={[styles.detailHeader, styles.solidCard, { backgroundColor: colors.bgCard, borderColor: colors.accent, borderWidth: 2, marginBottom: SPACING.md }]}>
            <View style={styles.activeBadgeRow}>
              <View style={[styles.activeDot, { backgroundColor: colors.accent }]} />
              <Text style={[styles.detailDay, { color: colors.accent }]}>ACTIVE SESSION</Text>
            </View>
            {activeLocation.trim() ? (
              <View style={styles.detailLocationRow}>
                <Ionicons name="location-sharp" size={12} color={colors.textMuted} />
                <Text style={[styles.detailLocation, { color: colors.textMuted }]} numberOfLines={1}>{activeLocation.trim()}</Text>
              </View>
            ) : null}

            {activeEditingTitle ? (
              <View style={styles.detailTitleRow}>
                <AutoGrowTextInput
                  containerStyle={{ flex: 1 }}
                  style={[styles.detailTitle, styles.detailTitleHeavy, styles.detailTitleInput, { color: colors.textPrimary }]}
                  defaultValue={activeTitle}
                  onChangeText={t => { activeTitleInputValue.current = t; }}
                  onEndEditing={e => {
                    const t = e.nativeEvent.text.trim();
                    setActiveTitle(t);
                    setActiveEditingTitle(false);
                    handleSaveActiveSessionMeta(activeSession.sessionId, activeNotes, activeFriends, activeLocation, activeMediaItems, t);
                  }}
                  placeholder={sessionTimeOfDay(activeSession)}
                  placeholderTextColor={colors.textMuted}
                  autoFocus
                  selectTextOnFocus
                  returnKeyType="done"
                  // Multiline so a long title wraps exactly like the text it replaces;
                  // Return still saves instead of adding a line break
                  multiline
                  submitBehavior="blurAndSubmit"
                />
                <Ionicons name="pencil-outline" size={16} color={colors.textMuted} style={{ marginLeft: 6, marginTop: 3 }} />
              </View>
            ) : (
              <TouchableOpacity
                style={styles.detailTitleRow}
                onPress={() => { activeTitleInputValue.current = activeTitle; setActiveEditingTitle(true); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.detailTitle, styles.detailTitleHeavy, { color: activeTitle.trim() ? colors.textPrimary : colors.textMuted, flex: 1 }]}>
                  {activeTitle.trim() || 'Add a Title'}
                </Text>
                <Ionicons name="pencil-outline" size={16} color={colors.textMuted} style={{ marginLeft: 6, marginTop: 3 }} />
              </TouchableOpacity>
            )}


            <SessionStatsBlock day={activeSession} />
            <SessionGradeChart climbs={activeSession.climbs} listOrder={!!activeSession.climbOrder?.length} typeColors />
          </View>

          {/* Preset placeholders: tap to log, swipe to skip */}
          {pending.length > 0 && (
            <Text style={[styles.pendingHeader, { color: colors.textMuted }]}>
              UP NEXT · {[...new Set(pending.map(p => p.presetName))].join(', ').toUpperCase()}
            </Text>
          )}
          {pending.map(p => (
            <SwipeToDelete
              key={p.pendingId}
              // Placeholder cards have no bottom margin, so the button is full height
              heightOffset={0}
              onSwipeStart={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: false })}
              onSwipeEnd={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: true })}
              onDelete={() => skipPending(p)}
            >
              <TouchableOpacity
                style={[styles.pendingCard, { backgroundColor: colors.bgCard, borderColor: colors.border }]}
                activeOpacity={0.7}
                onPress={() => { setEditingClimb(undefined); setModalSessionId(activeSession.sessionId); setLoggingPending(p); setLogModalVisible(true); }}
                accessibilityLabel={`Log ${p.grade} ${presetClimbTitle(p)}`}
              >
                <GradeBadge grade={p.grade} outcome="attempt" colorOverride={colors.textMuted} />
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {p.holdColor ? <HoldColorDot colorId={p.holdColor} /> : null}
                  <Text style={[styles.pendingName, { color: colors.textSecondary }]} numberOfLines={1}>{presetClimbTitle(p)}</Text>
                </View>
                <Text style={[styles.pendingHint, { color: colors.textMuted }]}>Tap to log</Text>
              </TouchableOpacity>
            </SwipeToDelete>
          ))}

          {/* Climbs */}
          {activeSession.climbs.length === 0 ? (
            pending.length > 0 ? null : <Text style={[styles.noClimbs, { color: colors.textMuted }]}>No climbs logged yet</Text>
          ) : (
            <ReorderList
              items={activeSession.climbs}
              keyOf={c => c.id}
              onReorder={next => handleReorderClimbs(activeSession.sessionId, next)}
              onDragStart={lockDetailScroll}
              onDragEnd={unlockDetailScroll}
              autoScroll={climbAutoScroll}
              renderItem={(c, drag) => (
              <SwipeToDelete
                radius={16}
                disabled={drag.active}
                onSwipeStart={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: false })}
                onSwipeEnd={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: true })}
                onDelete={async () => { await deleteClimb(c.id); triggerStatsRefresh(); load(); }}
                rightAction={c.outcome === 'attempt' ? {
                  label: 'Send',
                  color: colors.accentGreen,
                  onPress: async () => {
                    await saveClimb({ ...c, outcome: 'send', attempts: (c.attempts ?? 1) + 1 });
                    triggerStatsRefresh();
                    load();
                  },
                } : undefined}
              >
                <ClimbCard
                  climb={c}
                  compact
                  solid
                  expandRoutine={!!trainingKind(activeSession.climbs)}
                  onEdit={() => { setEditingClimb(c); setLogModalVisible(true); }}
                  onPress={() => { setEditingClimb(c); setLogModalVisible(true); }}
                  onLongPress={drag.startDrag}
                  onPressOut={drag.endPress}
                  onIncrementAttempts={async () => {
                    await saveClimb({ ...c, attempts: (c.attempts ?? 1) + 1 });
                    load();
                  }}
                />
              </SwipeToDelete>
              )}
            />
          )}

          <TouchableOpacity style={[styles.loadPresetBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]} onPress={openPresetPicker}>
            <Ionicons name="list-outline" size={16} color={colors.textPrimary} />
            <Text style={[styles.loadPresetTxt, styles.solidBtnText, { color: colors.textPrimary }]}>Load preset</Text>
          </TouchableOpacity>

          {/* Notes */}
          <View ref={notesCardRef} style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, activeEditingNotes && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Notes</Text>
            {/* Overall note for the session; also shown under the title in the feed */}
            {activeEditingNotes ? (
              <AutoGrowTextInput
                key={activeSession.sessionId}
                style={[styles.sessionNote, styles.sessionNoteInput, { color: colors.textPrimary }]}
                defaultValue={activeNotes}
                onChangeText={t => { activeNotesInputValue.current = t; }}
                onEndEditing={e => { const t = e.nativeEvent.text.trim(); setActiveNotes(t); setActiveEditingNotes(false); handleSaveActiveSessionMeta(activeSession.sessionId, t, activeFriends, activeLocation, activeMediaItems); }}
                placeholder="How'd the session go?"
                placeholderTextColor={colors.textMuted}
                multiline
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                autoFocus
              />
            ) : (
              <TouchableOpacity onPress={() => { activeNotesInputValue.current = activeNotes; setActiveEditingNotes(true); }} activeOpacity={0.7}>
                <Text style={[styles.sessionNote, { color: activeNotes.trim() ? colors.textSecondary : colors.textMuted }]}>
                  {activeNotes.trim() || "How'd the session go?"}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Location */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, openPickerCard === 'location' && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Location</Text>
            <View style={{ marginBottom: -SPACING.md }}>
              <LocationPicker
                filled
                onOpenChange={open => setOpenPickerCard(open ? 'location' : null)}
                value={activeLocation}
                onChange={(loc) => {
                  setActiveLocation(loc);
                  handleSaveActiveSessionMeta(activeSession.sessionId, activeNotes, activeFriends, loc, activeMediaItems);
                }}
              />
            </View>
          </View>

          {/* Climbing With */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, openPickerCard === 'friends' && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Climbing with</Text>
            {/* The filled box brings its own bottom margin */}
            <View style={{ marginBottom: -SPACING.sm }}>
              <FriendPicker
                filled
                onOpenChange={open => setOpenPickerCard(open ? 'friends' : null)}
                selected={activeFriends}
                onChange={(names) => {
                  setActiveFriends(names);
                  handleSaveActiveSessionMeta(activeSession.sessionId, activeNotes, names, activeLocation, activeMediaItems);
                }}
              />
            </View>
          </View>

          {/* Media */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Media</Text>
            {allActiveMedia.length > 0 ? (
              <TabSwipeGuard><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SPACING.sm }}>
                <TouchableOpacity
                  style={[styles.mediaThumbnail, styles.mediaAddTile, { marginRight: SPACING.sm, borderColor: 'transparent', backgroundColor: colors.bgElevated }]}
                  onPress={() => handlePickActiveSessionMedia(activeSession.sessionId, activeMediaItems, setActiveMediaItems, activeNotes, activeFriends, activeLocation)}
                  activeOpacity={0.7}
                >
                  <Text style={{ fontSize: 30, color: colors.textMuted }}>+</Text>
                </TouchableOpacity>
                {allActiveMedia.map((item, idx) => (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => { setViewerUris(allActiveMedia.map(m => m.uri)); setViewerIndex(idx); setViewerVisible(true); }}
                    onLongPress={() => item.fromClimb ? handleRemoveClimbMediaItem(item.climbId, item.uri) : handleRemoveActiveSessionMediaItem(item.sessionIndex, activeSession.sessionId, activeMediaItems, setActiveMediaItems, activeNotes, activeFriends, activeLocation)}
                    activeOpacity={0.9}
                    delayLongPress={400}
                    style={{ marginRight: SPACING.sm }}
                  >
                    <MediaThumb viewRef={registerPhoto(item.uri, 8)} uri={item.uri} type={item.type} style={styles.mediaThumbnail} />
                  </TouchableOpacity>
                ))}
              </ScrollView></TabSwipeGuard>
            ) : (
              <TouchableOpacity
                style={[styles.mediaBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
                onPress={() => handlePickActiveSessionMedia(activeSession.sessionId, activeMediaItems, setActiveMediaItems, activeNotes, activeFriends, activeLocation)}
                activeOpacity={0.7}
              >
                <Text style={[styles.mediaBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>+ Add Photo or Video</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Actions */}
          <View style={styles.detailActions}>
            <TouchableOpacity
              style={[styles.logClimbBtn, styles.solidBtn, { backgroundColor: colors.accent, flex: 1 }]}
              onPress={requestEndSession}
              activeOpacity={0.8}
            >
              <Text style={styles.logClimbBtnText}>End Session</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => setShareDay(activeSession)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>Share</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => setChangeDateSession(activeSession)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>Edit Date</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      </DetailScreen>
    );
  }

  // ── Session Edit Modal ────────────────────────────────────────────────────────

  function SessionEditModalContent({ day }: { day: DaySession }) {
    const { hardest, projecting, gradedCount, training } = sessionStats(day);
    const label = formatSessionLabel(day);
    const hardestTypeColor = CLIMB_TYPES.find(t => t.id === hardest?.type)?.color ?? colors.accent;
    const displayClimbs = mergeClimbs(day.climbs);

    const climbMedia: { uri: string; type: 'photo' | 'video'; fromClimb: true; climbId: string }[] = [];
    for (const c of day.climbs) {
      if (c.mediaUris && c.mediaUris.length > 0) {
        c.mediaUris.forEach((uri, i) => climbMedia.push({ uri, type: c.mediaTypes?.[i] ?? 'photo', fromClimb: true, climbId: c.id }));
      } else if (c.mediaUri) {
        climbMedia.push({ uri: c.mediaUri, type: c.mediaType ?? 'photo', fromClimb: true, climbId: c.id });
      }
    }
    const allMedia = [
      ...sessionMediaItems.map((m, i) => ({ ...m, fromClimb: false as const, sessionIndex: i })),
      ...climbMedia,
    ];

    return (
      <DetailScreen onBack={() => setSelectedDay(null)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.detailContainer}>

        <ScrollView
          ref={detailScrollRef}
          scrollEnabled={!climbDragging}
          onContentSizeChange={(_, h) => { detailContentH.current = h; }}
          onLayout={e => { detailViewH.current = e.nativeEvent.layout.height; }}
          contentContainerStyle={[styles.detailContent, { paddingTop: detailTopInset, paddingBottom: tabBarSpace }]}
          keyboardShouldPersistTaps="never"
          onScroll={e => { detailScrollY.current = e.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
        >
          {/* Session header */}
          <View style={[styles.detailHeader, styles.solidCard, { backgroundColor: colors.bgCard, borderColor: editingTitle ? colors.accent : 'transparent' }]}>
            <View style={styles.detailHeaderTop}>
              <Text style={[styles.detailDay, { color: colors.textMuted }]}>{label.top} · {label.bottom}</Text>
            </View>
            {sessionLocation.trim() ? (
              <View style={styles.detailLocationRow}>
                <Ionicons name="location-sharp" size={12} color={colors.textMuted} />
                <Text style={[styles.detailLocation, { color: colors.textMuted }]} numberOfLines={1}>{sessionLocation.trim()}</Text>
              </View>
            ) : null}

            {editingTitle ? (
              <View style={styles.detailTitleRow}>
                <AutoGrowTextInput
                  containerStyle={{ flex: 1 }}
                  style={[styles.detailTitle, styles.detailTitleHeavy, styles.detailTitleInput, { color: colors.textPrimary }]}
                  defaultValue={sessionTitle}
                  onChangeText={t => { titleInputValue.current = t; }}
                  onEndEditing={e => handleSaveTitle(e.nativeEvent.text.trim())}
                  placeholder={sessionTimeOfDay(day)}
                  placeholderTextColor={colors.textMuted}
                  autoFocus
                  selectTextOnFocus
                  returnKeyType="done"
                  // Multiline so a long title wraps exactly like the text it replaces;
                  // Return still saves instead of adding a line break
                  multiline
                  submitBehavior="blurAndSubmit"
                />
                <Ionicons name="pencil-outline" size={16} color={colors.textMuted} style={{ marginLeft: 6, marginTop: 3 }} />
              </View>
            ) : (
              <TouchableOpacity
                style={styles.detailTitleRow}
                onPress={() => { titleInputValue.current = sessionTitle; setEditingTitle(true); }}
                activeOpacity={0.7}
              >
                <Text style={[styles.detailTitle, styles.detailTitleHeavy, { color: colors.textPrimary, flex: 1 }]}>
                  {sessionTitle.trim() || sessionTimeOfDay(day)}
                </Text>
                <Ionicons name="pencil-outline" size={16} color={colors.textMuted} style={{ marginLeft: 6, marginTop: 3 }} />
              </TouchableOpacity>
            )}


            <SessionStatsBlock day={day} />
            <SessionGradeChart climbs={day.climbs} listOrder={!!day.climbOrder?.length} typeColors />
          </View>

          <SessionAwards badges={badgesBySession[day.sessionId]} trophies={trophiesBySession[day.sessionId]} colors={colors} style={{ marginBottom: SPACING.md }} boldTitle />

          {/* Climbs — first, so opening a past session shows its data before the edit panels */}
          {displayClimbs.length === 0 ? (
            <Text style={[styles.noClimbs, { color: colors.textMuted }]}>No climbs logged yet</Text>
          ) : (
            <ReorderList
              items={displayClimbs}
              keyOf={c => c.id}
              onReorder={next => handleReorderClimbs(day.sessionId, next)}
              onDragStart={lockDetailScroll}
              onDragEnd={unlockDetailScroll}
              autoScroll={climbAutoScroll}
              renderItem={(c, drag) => (
              <SwipeToDelete
                radius={16}
                disabled={drag.active}
                onSwipeStart={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: false })}
                onSwipeEnd={() => detailScrollRef.current?.setNativeProps({ scrollEnabled: true })}
                onDelete={async () => { await deleteClimb(c.id); triggerStatsRefresh(); load(); }}
              >
                <ClimbCard
                  climb={c}
                  compact
                  solid
                  showRoutineLink
                  expandRoutine={!!trainingKind(displayClimbs)}
                  onEdit={() => { setEditingClimb(c); setLogModalVisible(true); }}
                  onPress={() => setDetailClimb(c)}
                  onLongPress={drag.startDrag}
                  onPressOut={drag.endPress}
                />
              </SwipeToDelete>
              )}
            />
          )}
          {displayClimbs.length > 0 && (
            <TouchableOpacity style={[styles.loadPresetBtn, styles.solidBtn, { backgroundColor: colors.bgElevated, marginTop: SPACING.sm, marginBottom: 0 }]} onPress={() => saveSessionAsPreset(day)}>
              <Ionicons name="bookmark-outline" size={16} color={colors.textPrimary} />
              <Text style={[styles.loadPresetTxt, styles.solidBtnText, { color: colors.textPrimary }]}>Save climbs as preset</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated, marginTop: SPACING.sm, marginBottom: SPACING.lg }]}
            onPress={() => openLogModal(day.sessionId)}
            activeOpacity={0.7}
          >
            <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>+ Add Climb</Text>
          </TouchableOpacity>

          {/* Notes */}
          <View ref={notesCardRef} style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, editingNotes && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Notes</Text>
            {/* Overall note for the session; also shown under the title in the feed */}
            {editingNotes ? (
              <AutoGrowTextInput
                key={day.sessionId}
                style={[styles.sessionNote, styles.sessionNoteInput, { color: colors.textPrimary }]}
                defaultValue={sessionNotes}
                onChangeText={t => { notesInputValue.current = t; }}
                onEndEditing={e => handleSaveNotes(e.nativeEvent.text.trim())}
                placeholder="How'd the session go?"
                placeholderTextColor={colors.textMuted}
                multiline
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                autoFocus
              />
            ) : (
              <TouchableOpacity onPress={() => { notesInputValue.current = sessionNotes; setEditingNotes(true); }} activeOpacity={0.7}>
                <Text style={[styles.sessionNote, { color: sessionNotes.trim() ? colors.textSecondary : colors.textMuted }]}>
                  {sessionNotes.trim() || "How'd the session go?"}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Location */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, openPickerCard === 'location' && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Location</Text>
            <View style={{ marginBottom: -SPACING.md }}>
              <LocationPicker
                filled
                onOpenChange={open => setOpenPickerCard(open ? 'location' : null)}
                value={sessionLocation}
                onChange={(loc) => {
                  setSessionLocation(loc);
                  handleSaveSessionMeta(sessionNotes, sessionFriends, loc, sessionMediaItems);
                }}
              />
            </View>
          </View>

          {/* Climbing With */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }, openPickerCard === 'friends' && { borderColor: colors.accent }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Climbing with</Text>
            {/* The filled box brings its own bottom margin */}
            <View style={{ marginBottom: -SPACING.sm }}>
              <FriendPicker
                filled
                onOpenChange={open => setOpenPickerCard(open ? 'friends' : null)}
                selected={sessionFriends}
                onChange={(names) => {
                  setSessionFriends(names);
                  setSelectedDay(prev => prev ? { ...prev, friends: names } : null);
                  handleSaveSessionMeta(sessionNotes, names, sessionLocation, sessionMediaItems);
                }}
              />
            </View>
          </View>

          {/* Media */}
          <View style={[styles.metaCard, styles.solidCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.solidTitle, { color: colors.textPrimary }]}>Media</Text>
            {allMedia.length > 0 ? (
              <TabSwipeGuard><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SPACING.sm }}>
                <TouchableOpacity
                  style={[styles.mediaThumbnail, styles.mediaAddTile, { marginRight: SPACING.sm, borderColor: 'transparent', backgroundColor: colors.bgElevated }]}
                  onPress={handlePickSessionMedia}
                  activeOpacity={0.7}
                >
                  <Text style={{ fontSize: 30, color: colors.textMuted }}>+</Text>
                </TouchableOpacity>
                {allMedia.map((item, idx) => (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => { setViewerUris(allMedia.map(m => m.uri)); setViewerIndex(idx); setViewerVisible(true); }}
                    onLongPress={() => item.fromClimb ? handleRemoveClimbMediaItem(item.climbId, item.uri) : handleRemoveSessionMediaItem(item.sessionIndex)}
                    activeOpacity={0.9}
                    delayLongPress={400}
                    style={{ marginRight: SPACING.sm }}
                  >
                    <MediaThumb viewRef={registerPhoto(item.uri, 8)} uri={item.uri} type={item.type} style={styles.mediaThumbnail} />
                  </TouchableOpacity>
                ))}
              </ScrollView></TabSwipeGuard>
            ) : (
              <TouchableOpacity
                style={[styles.mediaBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
                onPress={handlePickSessionMedia}
                activeOpacity={0.7}
              >
                <Text style={[styles.mediaBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>+ Add Photo or Video</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Actions */}
          <View style={styles.detailActions}>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated, flex: 1 }]}
              onPress={() => setChangeDateSession(day)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.textPrimary }]}>Edit Date</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryBtn, styles.solidBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => handleDeleteSession(day)}
              activeOpacity={0.7}
            >
              <Text style={[styles.secondaryBtnText, styles.solidBtnText, { color: colors.danger }]}>Delete Session</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      </DetailScreen>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  const photoViewerModal = viewerVisible ? (
    <PhotoViewer uris={viewerUris} initialIndex={viewerIndex} origins={photoOrigins} clipTo={detailScrollRef} onClose={() => setViewerVisible(false)} />
  ) : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>

      <View style={{ flex: 1 }}>
        {selectedDay ? (
          SessionEditModalContent({ day: selectedDay })
        ) : activeSessionExpanded ? (
          ActiveSessionCard()
        ) : calendarMode ? (
          <MiniCalendar
            inline
            visible
            onClose={() => {}}
            activeDates={activeDates}
            dateTypeColors={dateTypeColors}
            streakWeeks={streakWeeks}
            onSelectDate={handleCalendarSelect}
            selectedDate={selectedCalDate}
            mode="view"
          />
        ) : (
          <>

            {!listReady ? (
              <View style={styles.listLoading}>
                <ActivityIndicator color={colors.accent} />
              </View>
            ) : (
            <Animated.View style={{ flex: 1, opacity: listEntrance, transform: [{ translateY: listEntrance.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>
            <PhotoClipContext.Provider value={sessionsScrollRef}>
            <ScrollView
              ref={sessionsScrollRef}
              contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
              scrollEnabled={listScrollEnabled}
              maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
              scrollEventThrottle={100}
              onScroll={e => {
                const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
                if (contentSize.height - contentOffset.y - layoutMeasurement.height < 800 && visibleCount < listDays.length) {
                  setVisibleCount(c => c + SESSIONS_PAGE);
                }
              }}
            >
              {ActiveSessionCard()}
              {listDays.length === 0 && !activeSession && (
                <EmptyState icon="" title="No sessions yet" subtitle="Press + to log your first climb" />
              )}
              {listDays.slice(0, visibleCount).map(day => (
                <View key={day.sessionId} onLayout={(e) => { sessionCardOffsets.current[day.sessionId] = e.nativeEvent.layout.y; }}>
                  <SessionCard
                    day={day}
                    colors={colors}
                    currentUserId={user?.id}
                    myAvatar={localAvatarUri ?? avatarUrl}
                    streakWeeks={streakBySession[day.sessionId]}
                    badges={badgesBySession[day.sessionId]}
                    trophies={trophiesBySession[day.sessionId]}
                    onEdit={() => setSelectedDay(day)}
                    onShare={() => setShareDay(day)}
                    onViewProfile={viewFriendProfile}
                  />
                </View>
              ))}
            </ScrollView>
            </PhotoClipContext.Provider>
            </Animated.View>
            )}
          </>
        )}
      </View>

      {/* Shared modals — used by both list and detail contexts */}
      {photoViewerModal}
      <LogClimbModal
        visible={logModalVisible}
        onClose={() => { setLogModalVisible(false); setModalSessionId(undefined); setEditingClimb(undefined); setLoggingPending(null); }}
        onSaved={async () => {
          // A logged placeholder is now a real climb: take it off the list
          if (loggingPending && modalSessionId) await removePending(modalSessionId, loggingPending.pendingId);
          load();
        }}
        defaultSessionId={modalSessionId}
        existingClimb={editingClimb}
        prefill={pendingPrefill}
      />
      <PresetEditorModal
        visible={!!presetDraft}
        initialName={presetDraft?.name}
        initialClimbs={presetDraft?.climbs}
        onClose={() => setPresetDraft(null)}
        onSaved={() => Alert.alert('Preset saved', 'Load it from any active session, or edit it in Projects → Presets.')}
      />
      <Modal visible={!!presetPicker} transparent animationType="fade" onRequestClose={() => setPresetPicker(null)}>
        <TouchableOpacity style={styles.pickerBackdrop} activeOpacity={1} onPress={() => setPresetPicker(null)}>
          <View style={[styles.pickerCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
            <Text style={[styles.pickerTitle, { color: colors.textPrimary }]}>Load a preset</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {(presetPicker ?? []).map(p => (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.pickerRow, { backgroundColor: colors.bgCard, borderColor: colors.border }]}
                  onPress={() => loadPreset(p)}
                  activeOpacity={0.6}
                  accessibilityRole="button"
                  accessibilityLabel={`Load ${p.name}`}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pickerName, { color: colors.textPrimary }]} numberOfLines={1}>{p.name}</Text>
                    <Text style={[styles.pickerMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      {p.climbs.length} {p.climbs.length === 1 ? 'climb' : 'climbs'} · {p.climbs.map(c => c.grade).filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <View style={[styles.pickerAdd, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
                    <Ionicons name="add" size={16} color={colors.accent} />
                    <Text style={[styles.pickerAddTxt, { color: colors.accent }]}>Load</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity style={styles.pickerCancel} onPress={() => setPresetPicker(null)}>
              <Text style={[styles.pickerCancelTxt, { color: colors.textSecondary }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
      <ClimbDetailModal
        visible={!!detailClimb}
        climb={detailClimb}
        onClose={() => setDetailClimb(null)}
        // The edit form opens on top of the climb page, so saving or
        // cancelling lands back on this climb.
        onEdit={() => setDetailEditOpen(true)}
      >
        <LogClimbModal
          visible={detailEditOpen}
          onClose={() => setDetailEditOpen(false)}
          onSaved={load}
          existingClimb={detailClimb ?? undefined}
        />
      </ClimbDetailModal>
      <MiniCalendar
        visible={changeDateSession !== null}
        onClose={() => setChangeDateSession(null)}
        activeDates={activeDates}
        onSelectDate={(date) => changeDateSession && handleChangeSessionDate(changeDateSession, date)}
        selectedDate={changeDateSession?.date}
        mode="pick"
        times={changeDateTimes}
      />
      <Modal visible={!!endPrompt} transparent animationType="fade" onRequestClose={() => setEndPrompt(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.endPromptBackdrop}>
          {/* Tapping outside the card cancels without ending */}
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setEndPrompt(null)} />
          {endPrompt && (
            <View style={[styles.endPromptCard, { backgroundColor: colors.bgCard }]}>
              <Text style={[styles.endPromptHeading, { color: colors.textPrimary }]}>Before you wrap up</Text>
              <Text style={[styles.endPromptSub, { color: colors.textMuted }]}>Add a title and notes for the feed?</Text>

              <View style={[styles.metaCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                <Text style={[styles.metaLabel, { color: colors.textMuted }]}>TITLE</Text>
                <AutoGrowTextInput
                  style={[styles.endPromptTitleInput, { color: colors.textPrimary }]}
                  defaultValue={endPrompt.title}
                  onChangeText={t => { endPromptTitle.current = t; }}
                  placeholder={activeSession ? sessionTimeOfDay(activeSession) : 'Add a Title'}
                  placeholderTextColor={colors.textMuted}
                  autoFocus={!endPrompt.title}
                  returnKeyType="next"
                  submitBehavior="blurAndSubmit"
                />
              </View>

              <View style={[styles.metaCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                <Text style={[styles.metaLabel, { color: colors.textMuted }]}>NOTES</Text>
                <AutoGrowTextInput
                  style={[styles.sessionNote, styles.sessionNoteInput, { color: colors.textPrimary, maxHeight: 160 }]}
                  defaultValue={endPrompt.notes}
                  onChangeText={t => { endPromptNotes.current = t; }}
                  placeholder="How'd the session go?"
                  placeholderTextColor={colors.textMuted}
                  autoFocus={!!endPrompt.title && !endPrompt.notes}
                  returnKeyType="done"
                  submitBehavior="blurAndSubmit"
                />
              </View>

              <View style={styles.detailActions}>
                <TouchableOpacity style={[styles.secondaryBtn, { borderColor: colors.border, flex: 1 }]} onPress={skipFromPrompt} activeOpacity={0.7}>
                  <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Skip</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.logClimbBtn, { backgroundColor: colors.accent, flex: 1 }]} onPress={saveAndEndFromPrompt} activeOpacity={0.8}>
                  <Text style={styles.logClimbBtnText}>Save & End</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
      <ShareModal
        visible={!!shareDay}
        data={shareDay ? {
          date: shareDay.date,
          climbs: shareDay.climbs,
          location: shareDay.location,
          title: shareDay.title,
          climbingWith: shareDay.friends?.map((f: any) => f?.name ?? f),
        } : null}
        accentColor={colors.accent}
        onDismiss={() => setShareDay(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  listLoading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1 },
  list: { padding: SPACING.xl },

  activeBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 },
  activeDot: { width: 7, height: 7, borderRadius: 4 },

  // Log climb button
  logClimbBtn: {
    borderRadius: 8,
    paddingVertical: SPACING.md,
    alignItems: 'center',
  },
  logClimbBtnText: { color: '#fff', fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },

  // Secondary button
  secondaryBtn: { borderRadius: 8, borderWidth: 1, paddingHorizontal: SPACING.md, paddingVertical: SPACING.md, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },

  hardestBadge: { borderRadius: 6, paddingHorizontal: SPACING.sm, paddingVertical: 3, borderWidth: 1 },
  hardestText: { fontSize: FONTS.sizes.sm },

  // Detail view
  detailContainer: { flex: 1 },
  detailContent: { padding: SPACING.lg, gap: SPACING.md },
  detailHeader: { borderRadius: 12, padding: SPACING.lg, flexDirection: 'column', gap: SPACING.xs },
  detailHeaderTop: { flexDirection: 'row', alignItems: 'center' },
  detailDay: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.bold, letterSpacing: 1 },
  detailLocationRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  detailLocation: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, flexShrink: 1 },
  detailTitleRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: SPACING.xs },
  // No custom lineHeight: iOS multiline inputs mis-measure their height with one, so a
  // long title wouldn't grow onto a second line while editing
  detailTitle: { fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.bold },
  // Same box as the read-only title so tapping to edit doesn't shift the layout
  detailTitleInput: { padding: 0, margin: 0 },
  // No custom lineHeight: iOS text inputs place extra line height differently from Text,
  // which made the note's text drop slightly when tapped into
  sessionNote: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.regular },
  // Same box as the read-only note (iOS gives multiline inputs default padding)
  sessionNoteInput: { padding: 0, margin: 0 },
  detailStatsRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg, marginTop: SPACING.sm, paddingTop: SPACING.sm, borderTopWidth: 1 },
  todayStat: { alignItems: 'center' },
  todayStatVal: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold, textAlign: 'center' },
  todayStatLbl: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, textAlign: 'center' },
  detailActions: { flexDirection: 'row', gap: SPACING.sm },
  noClimbs: { fontSize: FONTS.sizes.sm, textAlign: 'center', paddingVertical: SPACING.lg },
  pendingHeader: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium, letterSpacing: 1.2, marginBottom: SPACING.sm, marginTop: SPACING.xs },
  pendingCard: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', padding: SPACING.md, opacity: 0.75,
  },
  pendingName: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.medium, flexShrink: 1 },
  pendingHint: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  loadPresetBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', paddingVertical: SPACING.sm, marginBottom: SPACING.md,
  },
  loadPresetTxt: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.medium },
  pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: SPACING.lg },
  pickerCard: { borderRadius: 16, borderWidth: 1, padding: SPACING.lg },
  pickerTitle: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold, marginBottom: SPACING.md },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    borderRadius: 12, borderWidth: 1, padding: SPACING.md, marginBottom: SPACING.sm,
  },
  pickerAdd: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 8, borderWidth: 1, paddingHorizontal: SPACING.sm, paddingVertical: 6 },
  pickerAddTxt: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  pickerName: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },
  pickerMeta: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginTop: 2 },
  pickerCancel: { alignItems: 'center', paddingTop: SPACING.md },
  pickerCancelTxt: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.medium },

  // Media styles
  mediaThumbnail: {
    width: 120,
    height: 120,
    borderRadius: 8,
    backgroundColor: '#222',
  },
  mediaAddTile: {
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaBtn: {
    height: 44,
    borderWidth: 1,
    borderRadius: 8,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaBtnText: {
    fontSize: FONTS.sizes.sm,
  },

  // Notes & Friends meta cards
  metaCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  // Stats page look, used by the opened session views
  solidCard: {
    borderWidth: 1.5, borderColor: 'transparent', borderRadius: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  solidTitle: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.heavy, letterSpacing: -0.5 },
  detailTitleHeavy: { fontFamily: FONTS.family.heavy, letterSpacing: -0.5 },
  solidBtn: { borderWidth: 0, borderRadius: 10, paddingVertical: SPACING.md },
  solidBtnText: { fontFamily: FONTS.family.semibold },
  metaLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.semibold,
    letterSpacing: 1.2,
  },

  // End-session prompt
  endPromptBackdrop: { flex: 1, justifyContent: 'center', padding: SPACING.lg, backgroundColor: 'rgba(0,0,0,0.45)' },
  endPromptCard: { borderRadius: 16, padding: SPACING.lg, gap: SPACING.md },
  endPromptHeading: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold },
  endPromptSub: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, marginTop: -SPACING.sm },
  endPromptTitleInput: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.semibold, padding: 0, margin: 0 },
});
