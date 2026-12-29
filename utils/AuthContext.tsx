import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { Session, User } from '@supabase/supabase-js';
import { supabase, adminDeleteUser } from './supabase';
import { syncSessionCoords } from './sessionCoords';
import { mergePresets } from './presets';
import { mergeData, upsertProfile, getCloudProfile, reuploadMissingMedia, migrateLocalMediaUrls, migrateLocalMediaHost, recoverOrphanedR2Media, cleanupOrphanedR2Media, cleanupOrphanedCloudRecords, cleanupOrphanedLocalRecords, processPendingDeletes, retryPendingMediaOnForeground } from './cloudSync';
import { deleteMedia } from './mediaUpload';
import { setCloudUserId, setInitialSyncSettled, isInitialSyncSettled, triggerClimbsRefresh, triggerSessionsRefresh, triggerProjectsRefresh, triggerStatsRefresh, triggerFeedRefresh } from './storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { updateCheckSettled } from './updateGate';

const LOCAL_AVATAR_FILE = FileSystem.documentDirectory + 'avatar_cache.jpg';
const CACHED_AVATAR_URL_KEY = 'coco_cached_avatar_url';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  profileName: string | null;
  avatarUrl: string | null;
  localAvatarUri: string | null;
  username: string | null;
  hometown: string | null;
  bio: string | null;
  isPrivate: boolean;
  // Row in public.admins (only settable from the SQL editor). Gates the admin
  // feed button; the admin_feed RPC re-checks it server-side.
  isAdmin: boolean;
  pendingRequestCount: number;
  isPasswordRecovery: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, name: string, username?: string, isPrivate?: boolean) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<{ error: string | null }>;
  refreshProfile: () => Promise<void>;
  syncNow: () => Promise<void>;
  refreshPendingCount: () => Promise<void>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  clearPasswordRecovery: () => void;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);
export const useAuth = () => useContext(AuthContext);


export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileName, setProfileName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [localAvatarUri, setLocalAvatarUri] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [hometown, setHometown] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const syncedRef = useRef(false);

  // Restore locally cached avatar immediately on mount so it shows even offline
  useEffect(() => {
    FileSystem.getInfoAsync(LOCAL_AVATAR_FILE)
      .then(info => { if (info.exists) setLocalAvatarUri(LOCAL_AVATAR_FILE); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      setSession(session);
      setUser(session?.user ?? null);
      if (event === 'INITIAL_SESSION') {
        setLoading(false);
      }
    });

    // Safety net: if INITIAL_SESSION never fires (e.g. network timeout), unblock the splash after 8s
    const timeout = setTimeout(() => setLoading(false), 8000);

    // Run local media migration whenever the app comes to foreground
    const appStateSub = AppState.addEventListener('change', async (state) => {
      if (state === 'active') {
        const migrated = await migrateLocalMediaUrls();
        if (migrated) {
          triggerClimbsRefresh();
          triggerSessionsRefresh();
          triggerProjectsRefresh();
          triggerStatsRefresh();
          triggerFeedRefresh();
        }
      }
    });

    return () => {
      subscription.unsubscribe();
      clearTimeout(timeout);
      appStateSub.remove();
    };
  }, []);

  // Set cloud user ID and load profile + sync when user changes
  useEffect(() => {
    setCloudUserId(user?.id ?? null);

    if (user) {
      loadProfile(user.id);
      loadAdmin(user.id);
      refreshPendingCount(user.id);
      if (!syncedRef.current) {
        syncedRef.current = true;
        // Wait for the startup OTA update check to settle before running
        // cloud sync — a freshly (re)installed app is still running the old
        // embedded bundle for the first few seconds, and any sync fix that
        // only shipped via OTA wouldn't be active yet otherwise. See
        // utils/updateGate.ts for why this matters.
        updateCheckSettled.then(() => handleSyncOnLogin(user.id));
      }
    } else {
      setProfileName(null);
      setAvatarUrl(null);
      setUsername(null);
      setHometown(null);
      setBio(null);
      setIsPrivate(false);
      setIsAdmin(false);
      setPendingRequestCount(0);
      syncedRef.current = false;
      setInitialSyncSettled(true);
    }
  }, [user]);

  // Back in the foreground: upload media that's still only on this phone (an
  // upload cut off by backgrounding the app). Friends' feeds only show uploaded
  // media, and without this a failed clip waited for the next cold launch.
  // Skipped while the launch sync is running, which does the same pass.
  useEffect(() => {
    if (!user) return;
    const userId = user.id;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && isInitialSyncSettled()) {
        retryPendingMediaOnForeground(userId).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [user?.id]);

  async function loadProfile(userId: string) {
    const { data } = await supabase
      .from('profiles')
      .select('name, avatar_url, username, hometown, bio, is_private')
      .eq('id', userId)
      .single();
    if (data) {
      setProfileName(data.name);
      setAvatarUrl(data.avatar_url);
      setUsername(data.username ?? null);
      setHometown(data.hometown ?? null);
      setBio(data.bio ?? null);
      setIsPrivate(data.is_private ?? false);
      if (data.name) supabase.auth.updateUser({ data: { display_name: data.name } });

      // Cache avatar locally so it shows when offline
      if (data.avatar_url) {
        try {
          const cachedUrl = await AsyncStorage.getItem(CACHED_AVATAR_URL_KEY);
          if (cachedUrl !== data.avatar_url) {
            await FileSystem.downloadAsync(data.avatar_url, LOCAL_AVATAR_FILE);
            await AsyncStorage.setItem(CACHED_AVATAR_URL_KEY, data.avatar_url);
          }
          setLocalAvatarUri(LOCAL_AVATAR_FILE);
        } catch {
          // Network unavailable — local cache (if any) is already set from mount
        }
      }
    }
  }

  async function loadAdmin(userId: string) {
    const { data } = await supabase
      .from('admins')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    setIsAdmin(!!data);
  }

  async function refreshProfile() {
    if (user) await loadProfile(user.id);
  }

  async function refreshPendingCount(userId?: string): Promise<void> {
    const uid = userId ?? user?.id;
    if (!uid) return;
    try {
      const { count } = await supabase
        .from('friendships')
        .select('*', { count: 'exact', head: true })
        .eq('receiver_id', uid)
        .eq('status', 'pending');
      setPendingRequestCount(count ?? 0);
    } catch {
      // ignore errors silently
    }
  }

  async function handleSyncOnLogin(userId: string) {
    // Block anything that infers "no local climbs = abandoned session" (see
    // cleanupEmptySessions's caller in app/sessions.tsx) until mergeData below
    // has finished writing both sessions and climbs to local storage — mergeData
    // writes them in two separate awaited steps, and a screen that reads local
    // storage in between would see freshly-pulled sessions with no climbs yet
    // and wrongly conclude they're empty and delete them from the cloud too.
    setInitialSyncSettled(false);
    try {
      // mergeData goes first, ahead of the media/cleanup housekeeping below —
      // it's the one step that actually puts the user's sessions and climbs
      // back on screen (everything else is background maintenance they can't
      // see). On a fresh reinstall, running it last meant the user stared at
      // an empty app through several housekeeping calls before their real
      // data ever showed up, easily long enough to think it was gone for
      // good. Refresh the screens the instant it's done instead of waiting
      // for the rest of this function to finish.
      // Before mergeData, which uploads every local session and climb: the
      // phone's photo links must already use the current media address.
      await migrateLocalMediaHost().catch(() => {});
      await mergeData(userId);
      // Presets are separate and optional: a missing table must not block login sync
      mergePresets(userId).catch(() => {});
      triggerSessionsRefresh();
      triggerStatsRefresh();
      triggerFeedRefresh();

      const migrated = await migrateLocalMediaUrls();
      if (migrated) {
        triggerClimbsRefresh();
        triggerSessionsRefresh();
        triggerProjectsRefresh();
        triggerStatsRefresh();
        triggerFeedRefresh();
      }
      await reuploadMissingMedia(userId);
      await processPendingDeletes();
      await recoverOrphanedR2Media(userId);
      await cleanupOrphanedR2Media(userId);
      // Runs after mergeData (not before, despite the historical ordering
      // here) so local storage has fully caught up with the cloud first —
      // see cleanupOrphanedCloudRecords for why that matters.
      await cleanupOrphanedCloudRecords(userId);
      await cleanupOrphanedLocalRecords(userId);
      // Not awaited: may do a few slow place lookups, nothing waits on it
      syncSessionCoords(userId).catch(() => {});
    } catch (e) {
      console.warn('Sync error:', e);
    } finally {
      setInitialSyncSettled(true);
      // History is on the phone now: trophies already earned shouldn't celebrate
      import('./achievementWatcher').then(({ primeAchievements }) => primeAchievements()).catch(() => {});
      // Uploads (or backfills) this user's session awards for friends' feeds
      import('./awardsSync').then(({ syncMyAwards }) => syncMyAwards()).catch(() => {});
      // Sessions/Stats screens may have skipped their own refresh while sync
      // was in flight (see the isInitialSyncSettled() guard in sessions.tsx);
      // now that local storage is consistent, make sure they pick it up.
      triggerSessionsRefresh();
      triggerStatsRefresh();
    }
  }

  async function syncNow() {
    if (!user) return;
    try {
      await reuploadMissingMedia(user.id);
      await mergeData(user.id);
      syncSessionCoords(user.id).catch(() => {});
    } catch (e) {
      console.warn('Sync error:', e);
    }
  }

  async function signIn(email: string, password: string): Promise<{ error: string | null }> {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    return { error: null };
  }

  async function signUp(email: string, password: string, name: string, usernameArg?: string, isPrivateArg?: boolean): Promise<{ error: string | null }> {
    // Clear previous user's local data and reset onboarding so the new account
    // always goes through the setup flow
    await AsyncStorage.multiRemove([
      'coco_climbs',
      'coco_sessions',
      'coco_named_projects',
      'coco_project_order',
      'coco_climb_presets',
      'coco_session_pending',
      'coco_deleted_climb_ids',
      'coco_deleted_session_ids',
      'coco_pending_deletes',
      '@coco_onboarding_prefs',
    ]);

    const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: name } } });
    if (error) return { error: error.message };

    // Auto sign-in after sign up
    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) return { error: signInError.message };

    const userId = signInData.user?.id ?? data.user?.id;
    if (userId) {
      await upsertProfile(userId, name, undefined, usernameArg, undefined, undefined, isPrivateArg);
      setProfileName(name);
      if (usernameArg) setUsername(usernameArg);
      if (isPrivateArg !== undefined) setIsPrivate(isPrivateArg);
    }
    return { error: null };
  }

  async function updatePassword(password: string): Promise<{ error: string | null }> {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: error.message };
    setIsPasswordRecovery(false);
    return { error: null };
  }

  function clearPasswordRecovery() {
    setIsPasswordRecovery(false);
  }

  async function signOut() {
    await AsyncStorage.multiRemove([
      'coco_climbs',
      'coco_sessions',
      'coco_named_projects',
      'coco_project_order',
      'coco_climb_presets',
      'coco_session_pending',
      'coco_deleted_climb_ids',
      'coco_deleted_session_ids',
      'coco_pending_deletes',
      'coco_theme_mode',
      'coco_theme_accent',
      'coco_grade_system',
      'coco_preferred_display_grades',
      'coco_last_climb_type',
      '@coco_onboarding_prefs',
      CACHED_AVATAR_URL_KEY,
    ]);
    FileSystem.deleteAsync(LOCAL_AVATAR_FILE, { idempotent: true }).catch(() => {});
    setLocalAvatarUri(null);
    await supabase.auth.signOut();
  }

  async function deleteAccount(): Promise<{ error: string | null }> {
    if (!user) return { error: 'Not signed in' };
    try {
      const uid = user.id;

      // Delete avatar from R2 (not covered by DB cascade)
      const { data: { session: authSession } } = await supabase.auth.getSession();
      if (authSession) {
        await deleteMedia(`${uid}/avatar.jpg`, authSession.access_token);
      }

      // Delete auth user — cascades to all related DB tables
      const { error: adminError } = await adminDeleteUser(uid);
      if (adminError) throw new Error(adminError);

      // Clear local data and sign out
      await AsyncStorage.clear();
      await supabase.auth.signOut();
      return { error: null };
    } catch (e: any) {
      return { error: e.message ?? 'Failed to delete account' };
    }
  }

  return (
    <AuthContext.Provider value={{
      user,
      session,
      loading,
      profileName,
      avatarUrl,
      localAvatarUri,
      username,
      hometown,
      bio,
      isPrivate,
      isAdmin,
      pendingRequestCount,
      isPasswordRecovery,
      signIn,
      signUp,
      signOut,
      deleteAccount,
      refreshProfile,
      syncNow,
      refreshPendingCount,
      updatePassword,
      clearPasswordRecovery,
    }}>
      {children}
    </AuthContext.Provider>
  );
}
