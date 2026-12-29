import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Image,
  Alert,
  Modal,
  Switch,
  Share,
  Animated,
} from 'react-native';
import GradeChart, { GradePoint } from '../components/GradeChart';
import * as ImagePicker from 'expo-image-picker';
import ImageCropPicker from 'react-native-image-crop-picker';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { useHeaderScroll } from '../utils/HeaderScroll';
import { usePageRise } from '../utils/usePageRise';
import { useNav } from '../utils/NavigationContext';
import { useAuth } from '../utils/AuthContext';
import { upsertProfile } from '../utils/cloudSync';
import { uploadMedia } from '../utils/mediaUpload';
import { supabase } from '../utils/supabase';
import { getFriendCounts, getFollowing, getFollowers, FriendProfile } from '../utils/friendsApi';
import { FONTS, SPACING, Climb, convertGrade, GRADE_DIFFICULTY } from '../utils/theme';
import { isTrainingClimb } from '../utils/sessionHelpers';
import { gradeScore, isCustomGrade, Discipline, topScoresAverage, CHART_STYLES, ChartStyle, ChartStyleSeries, chartStyleOf, chartStyleCounts, chartStylesWithData } from '../utils/gradeUtils';
import { getAllClimbs, getAllSessions, getValidActiveSessionId, getPreferredDisplayGrades, savePreferredDisplayGrades, requestSessionsCalendar } from '../utils/storage';
import { getMyGalleryPhotos } from '../utils/gallery';
import { useTabSwipe } from '../utils/useTabSwipe';
import UnderlineTabs, { UnderlineTab } from '../components/UnderlineTabs';
import PhotoGallery from '../components/PhotoGallery';
import PhotoViewer, { usePhotoOrigins } from '../components/PhotoViewer';
import PushScreen from '../components/PushScreen';
import EditProfileModal from '../components/EditProfileModal';
import { StreakChip } from '../components/StreakBadge';
import { computeStreak, activeSessionDates, StreakInfo, MIN_STREAK_WEEKS } from '../utils/streaks';
import { computeAchievements, Achievements } from '../utils/achievements';
import TrophyCase from '../components/TrophyCase';


type ProfileTab = 'progress' | 'trophies' | 'gallery';
const PROFILE_TABS: UnderlineTab<ProfileTab>[] = [
  { id: 'progress', label: 'Progress', icon: 'stats-chart-outline', iconActive: 'stats-chart' },
  { id: 'trophies', label: 'Awards',   icon: 'trophy-outline',      iconActive: 'trophy' },
  { id: 'gallery',  label: 'Gallery',  icon: 'grid-outline',        iconActive: 'grid' },
];

export default function AccountScreen() {
  const tabBarSpace = useTabBarSpace();
  const { colors, preference, setMode } = useTheme();
  const { settingsOpen, closeSettings, navigate, screen, friendsOpen, viewFriendProfile } = useNav();
  const { user, profileName, avatarUrl, localAvatarUri, username, hometown, bio, isPrivate, signOut, deleteAccount, refreshProfile, syncNow } = useAuth();

  const [friendCounts, setFriendCounts] = useState<{ followers: number; following: number } | null>(null);
  const [profileTab, setProfileTab] = useState<ProfileTab>('progress');
  const tabSwipe = useTabSwipe<ProfileTab>(PROFILE_TABS.map(t => t.id), profileTab, setProfileTab);
  const [editProfileVisible, setEditProfileVisible] = useState(false);
  const [galleryUris, setGalleryUris] = useState<string[] | null>(null);
  const [achievements, setAchievements] = useState<Achievements | null>(null);
  // Tap your photo to see it full-screen; long-press (or tap with no photo) to change it
  const [avatarViewerOpen, setAvatarViewerOpen] = useState(false);
  const { origins: avatarOrigins, register: registerAvatar } = usePhotoOrigins();
  const [followListModal, setFollowListModal] = useState<'following' | 'followers' | null>(null);
  const [followTab, setFollowTab] = useState<'following' | 'followers'>('following');
  const [followingList, setFollowingList] = useState<FriendProfile[]>([]);
  const [followersList, setFollowersList] = useState<FriendProfile[]>([]);
  const [followListLoading, setFollowListLoading] = useState(false);
  const [climbStats, setClimbStats] = useState<ClimbStatsData | null>(null); // defined below component
  const [streak, setStreak] = useState<StreakInfo | null>(null);
  const [pendingAvatarUri, setPendingAvatarUri] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [preferredBoulder, setPreferredBoulder] = useState<'v-scale' | 'font'>('v-scale');
  const [preferredRope, setPreferredRope] = useState<'yds' | 'french' | 'british'>('yds');

  // Realtime subscription: update follow counts the instant the DB row changes
  useEffect(() => {
    if (!user) return;

    // Initial fetch
    getFriendCounts(user.id).then(setFriendCounts).catch(() => {});

    // Subscribe to any UPDATE on this user's profile row
    const channel = supabase
      .channel(`profile-counts-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${user.id}`,
        },
        () => {
          getFriendCounts(user.id).then(setFriendCounts).catch(() => {});
        }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user?.id]);

  useEffect(() => {
    if (screen === 'account') {
      loadStats();
    }
  }, [screen]);

  // Opening Awards shows anything earned but not yet celebrated
  useEffect(() => {
    if (screen === 'account' && profileTab === 'trophies') {
      import('../utils/achievementWatcher').then(({ checkForNewAchievements }) => checkForNewAchievements()).catch(() => {});
    }
  }, [screen, profileTab]);

  useEffect(() => {
    if (screen === 'account' && profileTab === 'gallery') {
      getMyGalleryPhotos().then(setGalleryUris).catch(() => setGalleryUris([]));
    }
  }, [screen, profileTab]);

  async function loadStats() {
    const { boulder, rope } = await getPreferredDisplayGrades();
    const boulderSys = boulder as 'v-scale' | 'font';
    const ropeSys = rope as 'yds' | 'french' | 'british';
    setPreferredBoulder(boulderSys);
    setPreferredRope(ropeSys);

    // The session still in progress doesn't count anywhere on the profile until
    // it's ended. getValidActiveSessionId also auto-ends one idle for 1.5 hours.
    const activeId = await getValidActiveSessionId();
    const [allClimbs, allSessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
    // Streaks count the session in progress too, once it has an entry
    const dates = activeSessionDates(allSessions, allClimbs);
    setStreak(computeStreak(dates));
    // Trophies count the session in progress too, so they match the unlock sheet
    setAchievements(computeAchievements(allClimbs, allSessions));
    const climbs = activeId ? allClimbs.filter(c => c.sessionId !== activeId) : allClimbs;
    const sessions = activeId ? allSessions.filter(s => s.id !== activeId) : allSessions;
    const now = new Date();
    const thirtyDaysAgo = new Date(now); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const monthAgo = thirtyDaysAgo.toISOString().slice(0, 10);

    // Sessions count any entry, but climb/send totals leave out hangboard and lift.
    const thisMonthEntries = climbs.filter(c => c.date.slice(0, 10) >= monthAgo);
    const thisMonthClimbs = thisMonthEntries.filter(c => !isTrainingClimb(c));
    const thisMonthSends = thisMonthClimbs.filter(c => c.outcome === 'send' || c.outcome === 'flash');
    const thisMonthSessionIds = new Set(thisMonthEntries.map(c => c.sessionId));

    const climbsOnly = climbs.filter(c => !isTrainingClimb(c));
    const sends = climbsOnly.filter(c => c.outcome === 'send' || c.outcome === 'flash');

    const GRADED_TYPES = [
      { id: 'boulder',  label: 'Boulder' },
      { id: 'top_rope', label: 'Top Rope' },
      { id: 'sport',    label: 'Sport' },
      { id: 'trad',     label: 'Trad' },
      { id: 'board',    label: 'Board' },
    ] as const;

    const hardestByType: HardestByType[] = GRADED_TYPES.map(({ id, label }) => {
      const typeSends = sends.filter(c => c.type === id && !isCustomGrade(c.gradeSystem));
      if (typeSends.length === 0) return { label, grade: null, gradeSystem: null };
      const preferredSys = id === 'boulder' || id === 'board' ? boulderSys : ropeSys;
      const best = typeSends
        .map(c => ({ converted: convertGrade(c.grade, c.gradeSystem, preferredSys) }))
        .sort((a, b) => {
          const da = GRADE_DIFFICULTY[preferredSys]?.[a.converted] ?? 0;
          const db = GRADE_DIFFICULTY[preferredSys]?.[b.converted] ?? 0;
          return db - da;
        })[0];
      return { label, grade: best?.converted ?? null, gradeSystem: preferredSys };
    });

    // Avg of each session's 3 hardest sends, one series per climb type;
    // every session, oldest first.
    const recentSessions = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
    const styleCounts = chartStyleCounts(sends.map(c => ({ type: c.type, system: c.gradeSystem })));
    const pointsFor = (style: ChartStyle) => recentSessions.map(s => {
      const scores = sends
        .filter(c => c.sessionId === s.id && chartStyleOf(c.type, c.gradeSystem) === style)
        .map(c => gradeScore(c.grade, c.gradeSystem))
        .filter(v => v >= 0);
      if (scores.length === 0) return null;
      const avg = topScoresAverage(scores);
      return { date: s.date.slice(0, 10), avg };
    }).filter(Boolean) as GradePoint[];
    const chartSeries: ChartStyleSeries<GradePoint> = Object.fromEntries(CHART_STYLES.map(st => [st.id, pointsFor(st.id)]));

    setClimbStats({
      thisMonthClimbs: thisMonthClimbs.length,
      thisMonthSessions: thisMonthSessionIds.size,
      thisMonthSends: thisMonthSends.length,
      totalSessions: sessions.length,
      totalClimbs: climbsOnly.length,
      totalSends: sends.length,
      hardestByType,
      chartSeries,
      styleCounts,
      chartLabelSys: { boulder: boulderSys, rope: ropeSys },
    });
  }

  const { onScroll, topInset } = useHeaderScroll(!!user);
  const rise = usePageRise(true);

  if (!user) {
    return (
      <View style={[styles.container, { backgroundColor: colors.bg }]}>
        <View style={styles.notLoggedIn}>
          <Text style={[styles.notLoggedInTitle, { color: colors.textPrimary }]}>No Account</Text>
          <Text style={[styles.notLoggedInDesc, { color: colors.textSecondary }]}>
            Sign in to sync your climbs across devices and keep your data safe.
          </Text>
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.accent }]}
            onPress={() => navigate('login')}
            activeOpacity={0.8}
          >
            <Text style={styles.primaryButtonText}>Sign In / Create Account</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const initials = (profileName ?? user.email ?? '?')
    .split(' ')
    .map(w => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  async function openFollowList(type: 'following' | 'followers') {
    if (!user) return;
    setFollowTab(type);
    setFollowListModal(type);
    setFollowListLoading(true);
    setFollowingList([]);
    setFollowersList([]);
    try {
      const [following, followers] = await Promise.all([getFollowing(user.id), getFollowers(user.id)]);
      setFollowingList(following);
      setFollowersList(followers);
    } catch {}
    setFollowListLoading(false);
  }

  async function handlePickPhoto() {
    try {
      const image = await ImageCropPicker.openPicker({
        width: 400,
        height: 400,
        cropping: true,
        cropperCircleOverlay: true,
        compressImageQuality: 0.9,
        cropperToolbarTitle: 'Move and Scale',
      });
      await handleConfirmAvatar(image.path);
    } catch {
      // User cancelled — no-op
    }
  }

  async function handleConfirmAvatar(uri?: string) {
    const avatarUri = uri ?? pendingAvatarUri;
    if (!avatarUri || !user) return;
    setUploadingAvatar(true);
    try {
      const path = `${user.id}/avatar.jpg`;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const publicUrl = await uploadMedia(avatarUri, path, session.access_token);
      await upsertProfile(user.id, profileName ?? '', publicUrl);
      await refreshProfile();
      setPendingAvatarUri(null);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? JSON.stringify(e) ?? 'Failed to update photo.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    await syncNow();
    setSyncing(false);
    Alert.alert('Synced', 'Your data has been synced with the cloud.');
  }

  async function handleSignOut() {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            setSigningOut(true);
            await signOut();
            setSigningOut(false);
            navigate('log');
          },
        },
      ]
    );
  }

  function handleDeleteAccount() {
    Alert.alert(
      'Delete Account',
      'This will permanently delete all your climbs, sessions, projects and profile. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Are you sure?',
              'Your data cannot be recovered once deleted.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete Account',
                  style: 'destructive',
                  onPress: async () => {
                    setDeleting(true);
                    const { error } = await deleteAccount();
                    setDeleting(false);
                    if (error) Alert.alert('Error', error);
                  },
                },
              ]
            );
          },
        },
      ]
    );
  }

  function handleInviteFriends() {
    Share.share({
      message: 'Join me on COCO and track your climbs https://apps.apple.com/app/id6762497120',
    }).catch(() => {});
  }

  return (
    // Swipe sideways to move between Progress / Gallery
    <Animated.View style={rise} {...tabSwipe.panHandlers}>
    <ScrollView
      style={[styles.container, { backgroundColor: colors.bg }]}
      contentContainerStyle={[styles.scroll, { paddingTop: topInset, paddingBottom: tabBarSpace }]}
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={16}
      onScroll={onScroll}
    >
      {/* Profile Header */}
      <View style={styles.profileHeader}>
        {/* Top row: avatar + name/username/hometown */}
        <View style={styles.profileTop}>
          <TouchableOpacity
            ref={(localAvatarUri ?? avatarUrl) ? registerAvatar((localAvatarUri ?? avatarUrl)!, 40) : undefined}
            onPress={() => (localAvatarUri ?? avatarUrl) ? setAvatarViewerOpen(true) : handlePickPhoto()}
            onLongPress={handlePickPhoto}
            activeOpacity={0.8}
          >
            <View style={[styles.avatarCircle, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
              {(localAvatarUri ?? avatarUrl) ? (
                <Image source={{ uri: localAvatarUri ?? avatarUrl! }} style={styles.avatarImage} />
              ) : (
                <Text style={[styles.avatarInitials, { color: colors.accent }]}>{initials}</Text>
              )}
            </View>
          </TouchableOpacity>
          <View style={styles.profileInfo}>
            <Text style={[styles.profileName, { color: colors.textPrimary }]} numberOfLines={1}>
              {profileName || 'Your Name'}
            </Text>
            {username ? (
              <Text style={[styles.profileUsername, { color: colors.textSecondary }]}>@{username}</Text>
            ) : null}
            {hometown ? (
              <Text style={[styles.profileHometown, { color: colors.textMuted }]} numberOfLines={1}>
                {hometown}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Bio */}
        {bio ? (
          <Text style={[styles.profileBio, { color: colors.textPrimary }]}>{bio}</Text>
        ) : null}

        {/* Streak: its own row between the bio and the counts, same as friends' profiles */}
        {streak && streak.current >= MIN_STREAK_WEEKS && (
          <View style={styles.streakItem}>
            <StreakChip weeks={streak.current} colors={colors} onPress={() => { requestSessionsCalendar(); navigate('sessions'); }} />
          </View>
        )}

        {/* Follow counts, then Edit Profile / Invite Friends side by side */}
        <View style={styles.profileBottom}>
          <View style={styles.countsRow}>
            <TouchableOpacity style={styles.countItem} onPress={() => openFollowList('following')} activeOpacity={0.7}>
              <Text style={[styles.countLabel, { color: colors.textMuted }]}>Following</Text>
              <Text style={[styles.countNumber, { color: colors.textPrimary }]}>{friendCounts?.following ?? '—'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.countItem} onPress={() => openFollowList('followers')} activeOpacity={0.7}>
              <Text style={[styles.countLabel, { color: colors.textMuted }]}>Followers</Text>
              <Text style={[styles.countNumber, { color: colors.textPrimary }]}>{friendCounts?.followers ?? '—'}</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.profileButtons}>
            <TouchableOpacity
              onPress={() => setEditProfileVisible(true)}
              activeOpacity={0.7}
              style={[styles.editProfileBtn, { borderColor: colors.border }]}
            >
              <Text style={[styles.editProfileText, { color: colors.textPrimary }]}>Edit Profile</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleInviteFriends}
              activeOpacity={0.7}
              style={[styles.editProfileBtn, { borderColor: colors.border }]}
            >
              <Text style={[styles.editProfileText, { color: colors.textPrimary }]}>Invite Friends</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
      <EditProfileModal visible={editProfileVisible} onClose={() => setEditProfileVisible(false)} />
      {avatarViewerOpen && (localAvatarUri ?? avatarUrl) && (
        <PhotoViewer uris={[(localAvatarUri ?? avatarUrl)!]} initialIndex={0} origins={avatarOrigins} onClose={() => setAvatarViewerOpen(false)} />
      )}

      {/* Last 30 days, then a Progress / Gallery toggle */}
      {climbStats && <ClimbStatsSection stats={climbStats} colors={colors} part="month" />}
      <UnderlineTabs<ProfileTab> tabs={PROFILE_TABS} value={profileTab} onChange={setProfileTab} />
      <Animated.View style={tabSwipe.slideStyle}>
      {profileTab === 'progress' ? (
          climbStats && <ClimbStatsSection stats={climbStats} colors={colors} part="progress" />
        ) : profileTab === 'trophies' ? (
          <TrophyCase achievements={achievements} isSelf />
        ) : (
          <View style={styles.gallery}>
            <PhotoGallery uris={galleryUris ?? []} loading={galleryUris === null} emptyText="Photos and videos you add to sessions and climbs show up here." />
          </View>
        )}
      </Animated.View>

      {/* Avatar preview / confirm modal */}
      <Modal
        visible={pendingAvatarUri !== null}
        animationType="fade"
        transparent
        onRequestClose={() => setPendingAvatarUri(null)}
      >
        <View style={styles.avatarModalOverlay}>
          <View style={[styles.avatarModalCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.avatarModalTitle, { color: colors.textPrimary }]}>Use this photo?</Text>
            <View style={[styles.avatarModalPreview, { borderColor: colors.accent }]}>
              {pendingAvatarUri && (
                <Image source={{ uri: pendingAvatarUri }} style={styles.avatarModalImage} />
              )}
            </View>
            <View style={styles.avatarModalButtons}>
              <TouchableOpacity
                onPress={() => setPendingAvatarUri(null)}
                style={[styles.avatarModalBtn, { borderColor: colors.border }]}
                activeOpacity={0.7}
                disabled={uploadingAvatar}
              >
                <Text style={[styles.avatarModalBtnText, { color: colors.textSecondary }]}>Choose Different</Text>
              </TouchableOpacity>
              <TouchableOpacity
                // Not onPress={handleConfirmAvatar}: that passes the tap event in as the photo uri
                onPress={() => handleConfirmAvatar()}
                style={[styles.avatarModalBtn, styles.avatarModalBtnPrimary, { backgroundColor: colors.accent }]}
                activeOpacity={0.7}
                disabled={uploadingAvatar}
              >
                {uploadingAvatar
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={[styles.avatarModalBtnText, { color: '#fff' }]}>Use Photo</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Following / Followers page — slides in like the app's other pages */}
      <PushScreen visible={followListModal !== null} title={profileName || 'You'} onBack={() => setFollowListModal(null)}>
        <View style={styles.followModalContainer}>
          {/* Header with tab switcher */}
          <View style={[styles.followModalHeader, { borderBottomColor: colors.border }]}>
            <View style={styles.followModalTabs}>
              <TouchableOpacity onPress={() => setFollowTab('following')} activeOpacity={0.7} style={styles.followModalTab}>
                <Text style={[styles.followModalTabText, { color: followTab === 'following' ? colors.textPrimary : colors.textMuted }, followTab === 'following' && { fontFamily: FONTS.family.bold }]}>
                  Following
                </Text>
                {followTab === 'following' && <View style={[styles.followModalTabBar, { backgroundColor: colors.accent }]} />}
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setFollowTab('followers')} activeOpacity={0.7} style={styles.followModalTab}>
                <Text style={[styles.followModalTabText, { color: followTab === 'followers' ? colors.textPrimary : colors.textMuted }, followTab === 'followers' && { fontFamily: FONTS.family.bold }]}>
                  Followers
                </Text>
                {followTab === 'followers' && <View style={[styles.followModalTabBar, { backgroundColor: colors.accent }]} />}
              </TouchableOpacity>
            </View>
          </View>

          {followListLoading ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: SPACING.xl }} />
          ) : (() => {
            const list = followTab === 'following' ? followingList : followersList;
            const emptyText = followTab === 'following' ? "You're not following anyone yet." : "No followers yet.";
            return list.length === 0 ? (
              <Text style={[styles.followModalEmpty, { color: colors.textMuted }]}>{emptyText}</Text>
            ) : (
              <ScrollView contentContainerStyle={[styles.followModalList, { paddingBottom: tabBarSpace }]}>
                {list.map(p => (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.followModalRow, { borderBottomColor: colors.border }]}
                    activeOpacity={0.7}
                    onPress={() => {
                      setFollowListModal(null);
                      viewFriendProfile(p);
                    }}
                  >
                    <View style={[styles.followModalAvatar, { backgroundColor: colors.accentSoft }]}>
                      {p.avatar_url ? (
                        <Image source={{ uri: p.avatar_url }} style={styles.followModalAvatarImage} />
                      ) : (
                        <Text style={[styles.followModalAvatarText, { color: colors.accent }]}>
                          {(p.name ?? '?')[0].toUpperCase()}
                        </Text>
                      )}
                    </View>
                    <View>
                      <Text style={[styles.followModalName, { color: colors.textPrimary }]}>{p.name}</Text>
                      {p.username ? <Text style={[styles.followModalUsername, { color: colors.textMuted }]}>@{p.username}</Text> : null}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            );
          })()}
        </View>
      </PushScreen>

      {/* Settings Modal */}
      <Modal
        visible={settingsOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeSettings}
      >
        <View style={[styles.modalContainer, { backgroundColor: colors.bg }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Settings</Text>
            <TouchableOpacity onPress={closeSettings} activeOpacity={0.7}>
              <Text style={[styles.doneText, { color: colors.accent }]}>Done</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.modalScroll}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* About */}
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.border, gap: SPACING.xs }]}>
              <Text style={[styles.aboutAppName, { color: colors.accent }]}>COCO</Text>
              <Text style={[styles.aboutVersion, { color: colors.textMuted }]}>Version 1.0</Text>
              <Text style={[styles.aboutDesc, { color: colors.textSecondary }]}>
                Your climbing logbook. Track every send, session, and project.
              </Text>
            </View>

            {/* Appearance */}
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
              <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>APPEARANCE</Text>
              <View style={styles.modeRow}>
                {(['light', 'dark', 'auto'] as const).map(m => {
                  const isDarkBtn = m === 'dark';
                  const isActive = preference === m;
                  // Auto follows the app's current colours; Light and Dark preview their own
                  const bg = m === 'auto' ? colors.bgElevated : isDarkBtn ? '#141414' : '#F5F5F2';
                  const textColor = m === 'auto' ? colors.textPrimary : isDarkBtn ? '#F0EDE8' : '#1A1A18';
                  return (
                    <TouchableOpacity
                      key={m}
                      style={[
                        styles.modeButton,
                        { backgroundColor: bg, borderColor: isActive ? colors.accent : colors.border },
                        isActive && { borderWidth: 2 },
                      ]}
                      onPress={() => setMode(m)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.modeLabel, { color: isActive ? colors.accent : textColor }]}>
                        {m === 'dark' ? 'Dark' : m === 'light' ? 'Light' : 'Auto'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {preference === 'auto' && (
                <Text style={{ color: colors.textMuted, fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular }}>
                  Light during the day, dark after sunset
                </Text>
              )}
            </View>

            {/* Grades */}
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
              <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>GRADES</Text>
              <Text style={[styles.fieldLabel, { color: colors.textMuted, marginBottom: SPACING.sm }]}>Boulder</Text>
              <View style={[styles.modeRow, { marginBottom: SPACING.lg }]}>
                {(['v-scale', 'font'] as const).map(sys => (
                  <TouchableOpacity
                    key={sys}
                    style={[styles.modeButton, { borderColor: preferredBoulder === sys ? colors.accent : colors.border }, preferredBoulder === sys && { borderWidth: 2 }]}
                    onPress={() => { setPreferredBoulder(sys); savePreferredDisplayGrades(sys, preferredRope); }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.modeLabel, { color: preferredBoulder === sys ? colors.accent : colors.textSecondary }]}>
                      {sys === 'v-scale' ? 'V-Scale' : 'Font'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={[styles.fieldLabel, { color: colors.textMuted, marginBottom: SPACING.sm }]}>Rope</Text>
              <View style={styles.modeRow}>
                {(['yds', 'french', 'british'] as const).map(sys => (
                  <TouchableOpacity
                    key={sys}
                    style={[styles.modeButton, { borderColor: preferredRope === sys ? colors.accent : colors.border }, preferredRope === sys && { borderWidth: 2 }]}
                    onPress={() => { setPreferredRope(sys); savePreferredDisplayGrades(preferredBoulder, sys); }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.modeLabel, { color: preferredRope === sys ? colors.accent : colors.textSecondary }]}>
                      {sys === 'yds' ? 'YDS' : sys === 'french' ? 'French' : 'British'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Privacy */}
            <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>PRIVACY</Text>
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
              <View style={styles.fieldValueRow}>
                <View>
                  <Text style={[styles.fieldValue, { color: colors.textPrimary }]}>Private Account</Text>
                  <Text style={[styles.fieldHint, { color: colors.textMuted }]}>Require approval to follow you</Text>
                </View>
                <Switch
                  value={isPrivate}
                  onValueChange={async (val) => {
                    try {
                      await upsertProfile(user!.id, profileName ?? '', avatarUrl ?? undefined, username ?? undefined, hometown ?? undefined, bio ?? undefined, val);
                      await refreshProfile();
                    } catch {
                      Alert.alert('Error', 'Failed to update privacy setting.');
                    }
                  }}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor="#fff"
                />
              </View>
            </View>

            {/* Cloud + Account */}
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.border, gap: SPACING.md }]}>
              <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>CLOUD</Text>
              <TouchableOpacity
                style={[styles.rowButton, { borderColor: colors.border, marginBottom: SPACING.sm }]}
                onPress={handleSyncNow}
                disabled={syncing}
                activeOpacity={0.7}
              >
                {syncing ? (
                  <ActivityIndicator color={colors.accent} />
                ) : (
                  <Text style={[styles.rowButtonText, { color: colors.accent }]}>Sync Now</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.rowButton, { borderColor: colors.border }]}
                onPress={handleSignOut}
                disabled={signingOut}
                activeOpacity={0.7}
              >
                {signingOut ? (
                  <ActivityIndicator color={colors.danger} />
                ) : (
                  <Text style={[styles.rowButtonText, { color: colors.danger }]}>Sign Out</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Danger Zone */}
            <Text style={[styles.sectionTitle, { color: colors.danger, marginBottom: SPACING.sm }]}>DANGER ZONE</Text>
            <View style={[styles.section, { backgroundColor: colors.bgCard, borderColor: colors.danger + '40' }]}>
              <Text style={[styles.dangerDesc, { color: colors.textSecondary }]}>
                Permanently delete your account and all associated data. This cannot be undone.
              </Text>
              <TouchableOpacity
                style={[styles.rowButton, { borderColor: colors.danger }]}
                onPress={handleDeleteAccount}
                disabled={deleting}
                activeOpacity={0.7}
              >
                {deleting ? (
                  <ActivityIndicator color={colors.danger} />
                ) : (
                  <Text style={[styles.rowButtonText, { color: colors.danger }]}>Delete Account</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </ScrollView>
    </Animated.View>
  );
}

// ─── Grade helpers ────────────────────────────────────────────────────────────

// ─── Stats section component ──────────────────────────────────────────────────
interface HardestByType {
  label: string;   // e.g. "Boulder", "Sport"
  grade: string | null;
  gradeSystem: string | null;
}

interface ClimbStatsData {
  thisMonthClimbs: number;
  thisMonthSessions: number;
  thisMonthSends: number;
  totalSessions: number;
  totalClimbs: number;
  totalSends: number;
  hardestByType: HardestByType[];
  chartSeries: ChartStyleSeries<GradePoint>;
  styleCounts: Partial<Record<ChartStyle, number>>;
  chartLabelSys: Record<Discipline, string>;
}

// part "month" is the Last 30 Days block above the profile's toggle; part
// "progress" is everything shown under its Progress tab.
function ClimbStatsSection({ stats, colors, part }: { stats: ClimbStatsData; colors: any; part: 'month' | 'progress' }) {
  const { thisMonthClimbs, thisMonthSessions, thisMonthSends, totalSessions, totalClimbs, totalSends, hardestByType, chartSeries, styleCounts, chartLabelSys } = stats;
  const showChart = chartStylesWithData(chartSeries).length > 0;

  if (part === 'month') return (
    <View style={[statStyles.wrapper, { marginBottom: SPACING.md }]}>
      {/* This Month */}
      <View style={statStyles.sectionLabelRow}>
        <Text style={[statStyles.sectionLabel, { color: colors.textPrimary }]}>Last 30 days</Text>
      </View>
      <View style={statStyles.monthRow}>
        {[
          { label: 'Sessions', value: String(thisMonthSessions) },
          { label: 'Climbs', value: String(thisMonthClimbs) },
          { label: 'Sends', value: String(thisMonthSends) },
        ].map(item => (
          <View key={item.label} style={statStyles.monthItem}>
            <Text style={[statStyles.monthLabel, { color: colors.textMuted }]}>{item.label}</Text>
            <Text style={[statStyles.monthValue, { color: colors.textPrimary }]}>{item.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View style={[statStyles.wrapper, { marginTop: SPACING.lg }]}>
      {/* Avg Grade Per Session line chart */}
      {showChart && (
        <View style={statStyles.sectionLabelRow}>
          <GradeChart
            title="Top 3 sends avg"
            titleStyle={statStyles.sectionLabel}
            series={chartSeries}
            counts={styleCounts}
            labelSys={chartLabelSys}
            colors={colors}
          />
        </View>
      )}

      {/* Hardest All Time */}
      <>
        {showChart && <View style={[statStyles.divider, { backgroundColor: colors.border }]} />}
        <View style={statStyles.sectionLabelRow}>
          <Text style={[statStyles.sectionLabel, { color: colors.textPrimary }]}>Hardest sends</Text>
        </View>
        <View style={statStyles.hardestRow}>
          {hardestByType.map(({ label, grade }) => (
            <View key={label} style={statStyles.hardestItem}>
              <Text style={[statStyles.hardestLabel, { color: colors.textMuted }]}>{label}</Text>
              <Text style={[statStyles.hardestGrade, { color: grade ? colors.accent : colors.textMuted }]}>
                {grade ?? 'N/A'}
              </Text>
            </View>
          ))}
        </View>
      </>
      <>
        <View style={[statStyles.divider, { backgroundColor: colors.border }]} />
        <View style={statStyles.sectionLabelRow}>
          <Text style={[statStyles.sectionLabel, { color: colors.textPrimary }]}>Totals</Text>
        </View>
        <View style={statStyles.hardestRow}>
          {[
            { label: 'Sessions', value: totalSessions },
            { label: 'Climbs',   value: totalClimbs },
            { label: 'Sends',    value: totalSends },
          ].map(({ label, value }) => (
            <View key={label} style={statStyles.hardestItem}>
              <Text style={[statStyles.hardestLabel, { color: colors.textMuted }]}>{label}</Text>
              <Text style={[statStyles.hardestGrade, { color: colors.textPrimary }]}>{value}</Text>
            </View>
          ))}
        </View>
      </>
    </View>
  );
}

const statStyles = StyleSheet.create({
  wrapper: {
    marginLeft: SPACING.xl,
    marginRight: SPACING.xl,
    marginBottom: SPACING.xl,
  },
  sectionLabelRow: {
    marginBottom: SPACING.sm,
  },
  // Same as the section titles on Stats
  sectionLabel: {
    fontSize: 20,
    fontFamily: FONTS.family.bold,
    letterSpacing: -0.3,
  },
  monthRow: {
    flexDirection: 'row',
    gap: SPACING.xxl,
    marginBottom: SPACING.lg,
  },
  monthItem: {
    alignItems: 'flex-start',
  },
  monthValue: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.bold,
  },
  monthLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    marginBottom: 2,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginBottom: SPACING.lg,
  },
  hardestRow: {
    flexDirection: 'column',
    gap: SPACING.sm,
    marginBottom: SPACING.lg,
    alignSelf: 'flex-start',
    minWidth: 180,
  },
  hardestItem: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.lg,
  },
  hardestGrade: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.bold,
    letterSpacing: -0.3,
  },
  hardestLabel: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    width: 96,
  },
});

const styles = StyleSheet.create({
  gallery: { marginTop: 2 },
  container: {
    flex: 1,
  },
  scroll: {
    paddingBottom: SPACING.xxl * 2,
  },
  notLoggedIn: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    padding: SPACING.xxl,
    paddingTop: 160,
  },
  notLoggedInTitle: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.bold,
    marginBottom: SPACING.md,
  },
  notLoggedInDesc: {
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
  // Profile header
  profileHeader: {
    flexDirection: 'column',
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.lg,
    gap: SPACING.md,
  },
  profileTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.xl,
  },
  avatarModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarModalCard: {
    width: 300,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    gap: 20,
  },
  avatarModalTitle: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.semibold,
  },
  avatarModalPreview: {
    width: 180,
    height: 180,
    borderRadius: 90,
    borderWidth: 3,
    overflow: 'hidden',
  },
  avatarModalImage: {
    width: '100%',
    height: '100%',
  },
  avatarModalButtons: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  avatarModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarModalBtnPrimary: {
    borderWidth: 0,
  },
  avatarModalBtnText: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
  avatarCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarInitials: {
    fontSize: FONTS.sizes.xxl,
    fontFamily: FONTS.family.bold,
  },
  profileInfo: {
    flex: 1,
    gap: 2,
    paddingTop: SPACING.xs,
  },
  profileName: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.bold,
  },
  profileUsername: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.medium,
    marginTop: 1,
  },
  profileHometown: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    marginTop: 2,
  },
  profileBio: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    lineHeight: 20,
  },
  profileBottom: {
    gap: SPACING.md,
  },
  profileButtons: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  countsRow: {
    flexDirection: 'row',
    gap: SPACING.xl,
  },
  streakItem: {
    alignSelf: 'flex-start',
  },
  countItem: {
    alignItems: 'flex-start',
  },
  countNumber: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.bold,
  },
  countLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    marginBottom: 2,
  },
  followModalContainer: { flex: 1 },
  followModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACING.lg,
    borderBottomWidth: 1,
  },
  followModalTabs: {
    flexDirection: 'row',
    flex: 1,
    paddingLeft: SPACING.md,
  },
  followModalTab: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    alignItems: 'center',
    position: 'relative',
  },
  followModalTabText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
  },
  followModalTabBar: {
    position: 'absolute',
    bottom: 0,
    left: SPACING.lg,
    right: SPACING.lg,
    height: 2,
    borderRadius: 1,
  },
  followModalEmpty: {
    textAlign: 'center',
    marginTop: SPACING.xl * 2,
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
  },
  followModalList: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  followModalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  followModalAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followModalAvatarText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.bold,
  },
  followModalAvatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 22,
  },
  followModalName: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.semibold,
  },
  followModalUsername: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    marginTop: 1,
  },
  editPill: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
  },
  editPillText: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.semibold,
  },
  editProfileBtn: {
    flex: 1,
    alignItems: 'center',
    borderWidth: 1.5,
    // Same corner as the Settings page's Edit Profile button
    borderRadius: 10,
    paddingVertical: 5,
    paddingHorizontal: SPACING.md,
  },
  editProfileText: {
    fontSize: 12.5,
    fontFamily: FONTS.family.semibold,
  },
  // Settings modal
  modalContainer: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderBottomWidth: 1,
  },
  modalTitle: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold },
  doneText: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.medium },
  modalScroll: { padding: SPACING.xl, paddingBottom: SPACING.xxl * 2 },
  section: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  sectionTitle: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.semibold,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: SPACING.md,
  },
  field: {
    paddingVertical: SPACING.sm,
  },
  fieldLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.semibold,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: SPACING.xs,
  },
  fieldHint: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    marginTop: 1,
  },
  fieldValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldValue: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    flex: 1,
  },
  editHint: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.medium,
    marginLeft: SPACING.sm,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  fieldInput: {
    flex: 1,
    marginBottom: 0,
  },
  bioInput: {
    minHeight: 90,
    paddingTop: SPACING.md,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.regular,
    marginBottom: SPACING.sm,
  },
  saveButton: {
    borderRadius: 10,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 60,
  },
  saveButtonText: {
    color: '#fff',
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.bold,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: SPACING.sm,
  },
  errorText: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.medium,
    marginTop: SPACING.xs,
  },
  hint: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    marginTop: SPACING.xs,
  },
  rowButton: {
    paddingVertical: SPACING.md,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
  },
  rowButtonText: {
    fontSize: FONTS.sizes.md,
    fontFamily: FONTS.family.semibold,
  },
  dangerDesc: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    lineHeight: 20,
    marginBottom: SPACING.lg,
  },
  aboutAppName: {
    fontSize: FONTS.sizes.xl,
    fontFamily: FONTS.family.heavy,
    letterSpacing: 4,
  },
  aboutVersion: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    letterSpacing: 0.5,
  },
  aboutDesc: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.regular,
    lineHeight: 20,
    marginTop: SPACING.xs,
  },
  modeRow: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginTop: SPACING.xs,
  },
  modeButton: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1.5,
    paddingVertical: SPACING.md,
    alignItems: 'center',
  },
  modeLabel: {
    fontSize: FONTS.sizes.sm,
    fontFamily: FONTS.family.semibold,
  },
});
