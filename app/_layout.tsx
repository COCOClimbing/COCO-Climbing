import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking, Animated, Easing, AppState } from 'react-native';
import * as Updates from 'expo-updates';
import * as Sentry from '@sentry/react-native';
import { supabase } from '../utils/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';

Sentry.init({
  dsn: 'https://83a0125fccfc61e3326563839294f07e@o4511210669801472.ingest.us.sentry.io/4511210674126848',
  tracesSampleRate: 0.2,
});
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_900Black,
} from '@expo-google-fonts/inter';
import * as SplashScreen from 'expo-splash-screen';
import { ThemeProvider, useTheme } from '../utils/ThemeContext';
import { NavigationProvider, useNav } from '../utils/NavigationContext';
import { AuthProvider, useAuth } from '../utils/AuthContext';
import AchievementCelebration from '../components/AchievementCelebration';
import { HeaderScrollProvider, useHeaderScrollContext, TabActiveContext } from '../utils/HeaderScroll';
import AppHeader from '../components/AppHeader';
import AdminFeedScreen from '../components/AdminFeedScreen';
import BottomTabBar from '../components/BottomTabBar';
import ResetPasswordScreen from './reset-password';

import LogScreen from './index';
import SessionsHub from './sessions-hub';
import StatsScreen from './stats';
import SettingsScreen from './settings';
import LoginScreen from './login';
import AccountScreen from './account';
import FriendsScreen from './friends';
import WelcomeScreen, { hasSeenWelcome } from './welcome';

// Turn back on once the four welcome slides are redesigned.
const SHOW_WELCOME_SLIDES = false;
import OnboardingScreen, { getOnboardingPrefs } from './onboarding';
import { getCloudProfile } from '../utils/cloudSync';
import { restoreActiveSession, triggerSessionsRefresh, triggerFeedRefresh, triggerStatsRefresh, getActiveSessionId } from '../utils/storage';
import { importPendingLockScreenClimbs, subscribeToLockScreenLogs, refreshLiveActivity } from '../utils/liveActivity';
import { registerForPushNotifications, useNotificationTapRouting } from '../utils/notifications';
import { markUpdateCheckSettled } from '../utils/updateGate';
import { useProfileLinkRouting } from '../utils/profileLinks';

SplashScreen.preventAutoHideAsync();

// Updates apply on the launch that finds them: the check runs while the
// splash screen is still up, and if the update downloads in time the app
// reloads before anything is on screen (you just see the splash a moment
// longer). If it takes longer than UPDATE_WAIT_MS, the app opens as normal
// and the download applies next launch — it never reloads mid-use, which
// used to make the app visibly load twice.
const UPDATE_WAIT_MS = 3000;
let splashHidden = false;
let reloadingForUpdate = false;

async function checkAndApplyUpdate() {
  // Builds without OTA updates (dev, local Release builds) throw "not supported"
  // from checkForUpdateAsync — Sentry REACT-NATIVE-B. Nothing to check there.
  if (__DEV__ || !Updates.isEnabled) {
    markUpdateCheckSettled();
    return;
  }
  try {
    const check = await Updates.checkForUpdateAsync();
    if (check.isAvailable) {
      await Updates.fetchUpdateAsync();
      // Still behind the splash: switch now. A fresh install also reloads
      // even after the splash, since its shipped bundle can predate sync
      // fixes sent as updates (see utils/updateGate.ts).
      if (!splashHidden || Updates.isEmbeddedLaunch) {
        reloadingForUpdate = true;
        await Updates.reloadAsync();
        return; // this JS context is tearing down — the new bundle re-runs its own check
      }
    }
  } catch (e) {
    Sentry.captureException(e);
  }
  markUpdateCheckSettled();
}

// Starts at launch, alongside fonts/auth loading, so the splash wait overlaps it
const updateCheckDone = checkAndApplyUpdate();

// How long a page takes to fade in when you switch tabs
const PAGE_FADE_MS = 100;

// Switching tabs fades the new page in instead of popping it on; the header
// and bottom bar stay solid. The page itself is always solid: a cover in the
// background color sits over it and fades away. Rendered with the screen as
// its key, so each switch mounts a new cover in the same update as the new
// page. (Fading the page's own container didn't hold: it stayed at the last
// fade's solid value until the new fade began, so a page that's slow to open,
// like Stats, flashed up, went blank, then faded in.)
function PageCover({ color }: { color: string }) {
  const opacity = useRef(new Animated.Value(1)).current;
  const [gone, setGone] = useState(false);
  useEffect(() => {
    // Start only once the new page has mounted, or part of the fade is missed
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        Animated.timing(opacity, { toValue: 0, duration: PAGE_FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true })
          .start(() => setGone(true));
      });
    });
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
  }, [opacity]);
  if (gone) return null;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 100, backgroundColor: color, opacity }]} />;
}

function AppShell({ onReady }: { onReady: () => void }) {
  const { colors, mode } = useTheme();
  const { screen, navigate } = useNav();
  const { user, loading, isPasswordRecovery, isAdmin } = useAuth();
  const { floating, headerHeight, headerHidden } = useHeaderScrollContext();
  useNotificationTapRouting();
  // Scanned Friends-page QR codes (coco://u/<username>); search needs sign-in
  useProfileLinkRouting(!!user && !loading);

  // No fade on app start, only once you've switched tabs
  const firstScreen = useRef<string | null>(screen);
  if (screen !== firstScreen.current) firstScreen.current = null;

  // The Sessions tab stays mounted (hidden) after its first visit, so a
  // session you've opened is still open when you come back to the tab.
  const [sessionsMounted, setSessionsMounted] = useState(false);
  useEffect(() => {
    if (screen === 'sessions') setSessionsMounted(true);
  }, [screen]);

  const [welcomeSeen, setWelcomeSeen] = useState<boolean | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const readyCalled = React.useRef(false);

  // Load welcome flag once on mount. While the welcome slides are being
  // redesigned, treat them as seen so new users go straight to login.
  useEffect(() => {
    if (!SHOW_WELCOME_SLIDES) { setWelcomeSeen(true); return; }
    hasSeenWelcome().then(seen => setWelcomeSeen(seen));
  }, []);

  // Register push notifications whenever a user logs in
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId) {
      registerForPushNotifications(userId).catch(() => {});
    }
  }, [userId]);

  // Load onboarding flag whenever user ID changes
  useEffect(() => {
    if (!userId) {
      setOnboardingDone(null);
      return;
    }
    async function checkOnboarding() {
      // The splash waits on this. Someone who has finished onboarding on this
      // phone is remembered, so their launches don't wait on a network call.
      const cacheKey = `coco_onboarded_${userId}`;
      if ((await AsyncStorage.getItem(cacheKey).catch(() => null)) === '1') {
        setOnboardingDone(true);
        return;
      }
      // Capped so a slow connection can't hold the splash; falls back to the
      // local onboarding prefs below.
      const profile = await Promise.race([
        getCloudProfile(userId!).catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
      ]);
      // Treat as onboarded if the flag is set OR if the profile already exists
      // (covers users created before the onboarded column was added)
      if (profile?.onboarded || profile?.name) {
        AsyncStorage.setItem(cacheKey, '1').catch(() => {});
        setOnboardingDone(true);
        return;
      }
      // Fall back to local AsyncStorage (covers offline / new signup case)
      const prefs = await getOnboardingPrefs();
      setOnboardingDone(prefs !== null);
    }
    checkOnboarding();
  }, [userId]);

  // Handle deep links for password reset
  useEffect(() => {
    function handleUrl(url: string) {
      if (!url.startsWith('coco://')) return;
      // Parse the fragment — Supabase puts tokens after '#'
      const fragment = url.includes('#') ? url.split('#')[1] : url.split('?')[1] ?? '';
      const params = Object.fromEntries(new URLSearchParams(fragment));
      if (params.access_token && params.refresh_token) {
        supabase.auth.setSession({
          access_token: params.access_token,
          refresh_token: params.refresh_token,
        });
      }
    }

    // App opened from a link while closed
    Linking.getInitialURL().then(url => { if (url) handleUrl(url); });

    // App already open, link tapped
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, []);

  // Wait for everything to load
  const isReady = !loading && welcomeSeen !== null && (!user || onboardingDone !== null);
  useEffect(() => {
    if (isReady && !readyCalled.current) {
      readyCalled.current = true;
      onReady();
    }
  }, [isReady]);

  if (!isReady) return null;

  const statusBarStyle = mode === 'dark' ? 'light' : 'dark';

  if (isPasswordRecovery) {
    return (
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <StatusBar style={statusBarStyle} />
        <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
          <ResetPasswordScreen />
        </SafeAreaView>
      </View>
    );
  }

  // Not logged in → welcome (first launch) or login
  if (!user) {
    return (
      <View style={styles.root}>
        <StatusBar style={statusBarStyle} />
        {welcomeSeen ? <LoginScreen /> : <WelcomeScreen onDone={() => setWelcomeSeen(true)} />}
      </View>
    );
  }

  // Logged in, onboarding not done yet
  if (!onboardingDone) {
    return (
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <StatusBar style={statusBarStyle} />
        <SafeAreaView style={styles.root} edges={['top']}>
          <OnboardingScreen onDone={() => setOnboardingDone(true)} />
        </SafeAreaView>
      </View>
    );
  }

  // Main app
  const renderScreen = () => {
    switch (screen) {
      case 'log':      return <LogScreen />;
      case 'sessions': return null; // kept mounted below
      case 'stats':    return <StatsScreen />;
      case 'settings': return <SettingsScreen />;
      case 'friends':  return <FriendsScreen />;
      case 'account':  return <AccountScreen />;
      default:         return <LogScreen />;
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <StatusBar style={statusBarStyle} />
      {/* No top safe-area padding: the header covers the status bar area
          itself, so scrolled content can run all the way to the top. */}
      <SafeAreaView style={styles.root} edges={[]}>
        <View style={styles.body}>
          {/* Screens that opt into useHeaderScroll run under the floating
              header; the rest start below it. zIndex 0 keeps everything in
              the page, the cover included, under the header and bottom bar. */}
          <View style={[styles.body, { zIndex: 0, backgroundColor: colors.bg, paddingTop: floating || headerHidden ? 0 : headerHeight }]}>
            {screen !== 'friends' && renderScreen()}
            {(screen === 'sessions' || sessionsMounted) && (
              <View style={screen === 'sessions' ? styles.body : styles.hidden}>
                <TabActiveContext.Provider value={screen === 'sessions'}>
                  <SessionsHub />
                </TabActiveContext.Provider>
              </View>
            )}
            <FriendsScreen />
            {firstScreen.current === null && <PageCover key={screen} color={colors.bg} />}
          </View>
          {!headerHidden && <AppHeader />}
          {isAdmin && <AdminFeedScreen />}
        </View>
        <BottomTabBar />
      </SafeAreaView>
      <AchievementCelebration />
    </View>
  );
}

// Rendered by the top-level error boundary below when any uncaught render
// error occurs anywhere in the tree. Deliberately uses hardcoded colors
// rather than ThemeContext — if the crash originated inside ThemeProvider
// itself, this still needs to render something usable.
function ErrorFallback({ resetError }: { resetError: () => void }) {
  const handleReload = () => {
    Updates.reloadAsync().catch(() => resetError());
  };
  return (
    <View style={styles.errorFallback}>
      <Text style={styles.errorTitle}>Something went wrong</Text>
      <Text style={styles.errorBody}>COCO hit an unexpected error. Tap below to reload.</Text>
      <TouchableOpacity style={styles.errorButton} onPress={handleReload} activeOpacity={0.8}>
        <Text style={styles.errorButtonText}>Reload</Text>
      </TouchableOpacity>
    </View>
  );
}

// Inner component that has theme access and wraps SafeAreaProvider with the correct bg
function ThemedRoot({ onReady }: { onReady: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <SafeAreaProvider>
        <AuthProvider>
          <NavigationProvider>
            <HeaderScrollProvider>
              <AppShell onReady={onReady} />
            </HeaderScrollProvider>
          </NavigationProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </View>
  );
}

function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_900Black,
    'OilvareBase-Regular': require('../assets/fonts/OilvareBase-Regular.ttf'),
  });
  const [fontTimedOut, setFontTimedOut] = useState(false);

  // Restore the in-progress session tracker from disk as early as possible in
  // the boot sequence, so getActiveSessionId() is populated before any screen
  // (e.g. the default 'friends' landing screen) reads it — not just when the
  // Sessions tab happens to mount first.
  useEffect(() => {
    restoreActiveSession();
  }, []);

  // Climbs logged from the lock-screen Live Activity: import them when they're
  // logged (if JS is running) and whenever the app comes back to the foreground.
  useEffect(() => {
    const onImported = () => {
      triggerSessionsRefresh();
      triggerFeedRefresh();
      triggerStatsRefresh();
      const id = getActiveSessionId();
      if (id) refreshLiveActivity(id);
    };
    const unsubscribe = subscribeToLockScreenLogs(onImported);
    const sub = AppState.addEventListener('change', s => {
      if (s !== 'active') return;
      importPendingLockScreenClimbs().then(n => { if (n > 0) onImported(); }).catch(() => {});
    });
    return () => { unsubscribe(); sub.remove(); };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setFontTimedOut(true), 5000);
    return () => clearTimeout(t);
  }, []);

  // Absolute last-resort: hide splash after 12s no matter what
  useEffect(() => {
    const t = setTimeout(() => { splashHidden = true; SplashScreen.hideAsync().catch(() => {}); }, 12000);
    return () => clearTimeout(t);
  }, []);

  // The app is ready to show: give the launch update check up to
  // UPDATE_WAIT_MS more behind the splash, then hide it (unless an update is
  // already reloading the app, which brings its own splash)
  const handleReady = useCallback(async () => {
    await Promise.race([updateCheckDone, new Promise(r => setTimeout(r, UPDATE_WAIT_MS))]);
    if (reloadingForUpdate) return;
    splashHidden = true;
    await SplashScreen.hideAsync();
  }, []);

  if (!fontsLoaded && !fontError && !fontTimedOut) return null;

  return (
    <Sentry.ErrorBoundary fallback={({ resetError }) => <ErrorFallback resetError={resetError} />}>
      <ThemeProvider>
        <ThemedRoot onReady={handleReady} />
      </ThemeProvider>
    </Sentry.ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1 },
  hidden: { display: 'none' },
  errorFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, backgroundColor: '#FFFFFF' },
  errorTitle: { fontSize: 20, fontWeight: '700', color: '#1A1A1A', marginBottom: 8, textAlign: 'center' },
  errorBody: { fontSize: 15, color: '#666666', marginBottom: 24, textAlign: 'center', lineHeight: 21 },
  errorButton: { backgroundColor: '#BF5F29', borderRadius: 10, paddingVertical: 14, paddingHorizontal: 32 },
  errorButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
});

export default Sentry.wrap(RootLayout);
