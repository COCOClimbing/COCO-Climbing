import React, { useState, useRef, useEffect, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, Animated, LayoutChangeEvent, PanResponder, GestureResponderEvent } from 'react-native';
import BoldIcon, { IoniconName } from './BoldIcon';
import { usePressPulse } from './PressGrow';
import { createNewSession, getValidActiveSessionId, setActiveSessionId, triggerSessionsRefresh, triggerProjectsRefresh, triggerStatsRefresh } from '../utils/storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../utils/ThemeContext';
import { useNav, ScreenId } from '../utils/NavigationContext';
import { useAuth } from '../utils/AuthContext';

import { FONTS, SPACING } from '../utils/theme';
import LogClimbModal from './LogClimbModal';
import Sheen, { DARK_GLASS, DARK_GLASS_SELECTED } from './Sheen';


// The bar floats as a rounded pill over the bottom of the screen, Strava-style,
// with content scrolling behind it. Scroll views pad their content by
// useTabBarSpace() so their last item can scroll clear of it.
const BAR_HEIGHT = 64;

// Sits down into the home-indicator area, like Strava's.
function barBottom(safeBottom: number) {
  return Math.max(safeBottom - 14, SPACING.sm);
}

export function useTabBarSpace() {
  const insets = useSafeAreaInsets();
  return barBottom(insets.bottom) + BAR_HEIGHT + SPACING.md;
}

const TABS: { id: ScreenId; label: string; icon: IoniconName; iconActive: IoniconName }[] = [
  { id: 'friends',  label: 'Activity', icon: 'pulse-outline',     iconActive: 'pulse' },
  { id: 'sessions', label: 'Sessions', icon: 'list-outline',      iconActive: 'list' },
  { id: 'stats',    label: 'Stats',    icon: 'bar-chart-outline', iconActive: 'bar-chart' },
  // Icon unused — the You tab renders the user's avatar instead.
  { id: 'account',  label: 'You',      icon: 'person-outline',    iconActive: 'person' },
];

// onTabPress runs before switching tabs — PushScreen's copy of this bar uses
// it to close its page first.
// The whole bar's grow on press. Ease-out, so it starts moving on the first
// frame, but over 180ms (vs the round buttons' 40ms) so a big surface glides
// up to full size rather than snapping there.
const BAR_GROW_MS = 180;
const BAR_PRESS_SCALE = 1.04;
// The one spring the highlight moves on, chasing the finger and then settling
// onto the tab: about a 0.56 damping ratio, so it overshoots a little and
// bounces back. One spring throughout, so letting go never changes its pace.
const SPRING_STIFFNESS = 220;
const SPRING_DAMPING = 16.6;
// Past the first or last tab the highlight's overshoot is squeezed so it
// never pokes out more than this (pt)
const END_GIVE = 8;
const squeeze = (e: number) => END_GIVE * (1 - Math.exp(-e / END_GIVE));
// Overshoot distances the native version of the squeeze is drawn through
const SQUEEZE_STEPS = [0, 2, 4, 6, 9, 12, 16, 20, 26, 34, 45, 60, 80, 120];
// How much the highlight swells while held
const HELD_SCALE_X = 1.12;
const HELD_SCALE_Y = 1.3;

export default function BottomTabBar({ onTabPress }: { onTabPress?: () => void } = {}) {
  const { colors, mode } = useTheme();
  const { screen, returnTo, navigate } = useNav();
  // While viewing a profile opened from another tab, the screen is 'friends'
  // underneath but you're really looking at a pushed detail view — keep
  // highlighting the origin tab, since "← Back" lands you there. Only applies
  // on the 'friends' screen: returnTo is also set by navigateToSession (e.g.
  // Stats -> a session), where the current screen genuinely is the
  // destination and should be highlighted normally.
  const originScreen = (screen === 'friends' && returnTo) ? returnTo : screen;
  // Settings is reached from your profile, so it stays under the You tab.
  const activeScreen = originScreen === 'settings' ? 'account' : originScreen;
  const { avatarUrl, localAvatarUri, profileName } = useAuth();
  const avatarUri = localAvatarUri ?? avatarUrl;
  const initials = profileName
    ? profileName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
    : '?';

  const insets = useSafeAreaInsets();
  // The whole bar grows a little while a tab (or the +) is held; the held tab's icon draws bolder
  const barPress = usePressPulse(BAR_PRESS_SCALE, BAR_GROW_MS);
  const [heldTab, setHeldTab] = useState<string | null>(null);
  const [logModalVisible, setLogModalVisible] = useState(false);
  const sessionIdRef = useRef<string | undefined>();

  const leftTabs = TABS.slice(0, 2);
  const rightTabs = TABS.slice(2);

  // Highlight bubble behind the active tab that slides between tabs. Tabs sit
  // inside two groups either side of the +, so each tab's x within the bar is
  // its group's x plus its own x within the group.
  const groupX = useRef<Record<'left' | 'right', number>>({ left: 0, right: 0 });
  const tabX = useRef<Record<string, { group: 'left' | 'right'; x: number }>>({});
  const [tabWidth, setTabWidth] = useState(0);
  const bubbleX = useRef(new Animated.Value(0)).current;
  // While a finger is down the highlight is drawn at fingerLeft (it chases the
  // finger, see followFinger); otherwise at bubbleX. `held` switches between
  // them: translateX = tab*(1-held) + finger*held.
  const fingerLeft = useRef(new Animated.Value(0)).current;
  const held = useRef(new Animated.Value(0)).current;
  // The highlight swells while a finger is on it (0 resting, 1 held), a touch
  // wider and taller than the bar, and shrinks back on release
  const swell = useRef(new Animated.Value(0)).current;
  const swellX = useRef(swell.interpolate({ inputRange: [0, 1], outputRange: [1, HELD_SCALE_X] })).current;
  const swellY = useRef(swell.interpolate({ inputRange: [0, 1], outputRange: [1, HELD_SCALE_Y] })).current;
  const notHeld = useRef(held.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })).current;
  const bubblePlaced = useRef(false);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const activeIndex = TABS.findIndex(t => t.id === activeScreen);

  // Where the bubble is headed, so a slide already started from a tap isn't
  // restarted (and jolted) when the screen change catches up
  const bubbleTarget = useRef<number | null>(null);
  function slideBubbleTo(id: string) {
    const t = tabX.current[id];
    if (!t || !tabWidth) return;
    const x = groupX.current[t.group] + t.x;
    if (!bubblePlaced.current) {
      bubbleX.setValue(x);
      bubblePlaced.current = true;
    } else if (bubbleTarget.current !== x) {
      Animated.spring(bubbleX, { toValue: x, useNativeDriver: true, speed: 11, bounciness: 4 }).start();
    }
    bubbleTarget.current = x;
  }

  useEffect(() => { slideBubbleTo(activeScreen); }, [activeScreen, tabWidth, layoutVersion]);

  // Press and drag along the bar: the highlight follows the finger, and
  // letting go opens the tab it's nearest. A plain tap works the same way.
  const barRef = useRef<View>(null);
  const barFrame = useRef({ x: 0, width: 0 });
  function measureBar() {
    barRef.current?.measureInWindow((x, _y, width) => { if (width) barFrame.current = { x, width }; });
  }
  // Finger's x within the bar, undoing the bar's grow while it's held
  function fingerX(e: GestureResponderEvent) {
    const { x, width } = barFrame.current;
    return (e.nativeEvent.pageX - x - width / 2) / BAR_PRESS_SCALE + width / 2;
  }
  function tabLefts() {
    return TABS.map(t => {
      const p = tabX.current[t.id];
      return p ? { id: t.id, left: groupX.current[p.group] + p.x } : null;
    }).filter((t): t is { id: ScreenId; left: number } => !!t);
  }
  // bubbleX drawn with the overshoot past the first/last tab squeezed (see
  // drawnAt), built from the tabs' positions once they're laid out
  const lefts = tabLefts().map(t => t.left);
  const minLeft = lefts.length ? Math.min(...lefts) : 0;
  const maxLeft = lefts.length ? Math.max(...lefts) : 0;
  const highlightX = useMemo(() => {
    let drawn: Animated.AnimatedInterpolation<number> | Animated.Value = bubbleX;
    if (maxLeft > minLeft) {
      const out = SQUEEZE_STEPS.map(squeeze);
      drawn = bubbleX.interpolate({
        inputRange: [...SQUEEZE_STEPS.map(e => minLeft - e).reverse(), ...SQUEEZE_STEPS.slice(1).map(e => maxLeft + e)],
        outputRange: [...out.map(o => minLeft - o).reverse(), ...out.slice(1).map(o => maxLeft + o)],
        extrapolate: 'clamp',
      });
    }
    return Animated.add(Animated.multiply(drawn, notHeld), Animated.multiply(fingerLeft, held));
  }, [minLeft, maxLeft]);
  function nearestTab(x: number) {
    let best: ScreenId | null = null, bestD = Infinity;
    for (const t of tabLefts()) {
      const d = Math.abs(t.left + tabWidth / 2 - x);
      if (d < bestD) { bestD = d; best = t.id; }
    }
    return best;
  }
  // While held, the highlight chases the finger on a slightly bouncy spring,
  // run here frame by frame so its speed carries through every move: a quick
  // slide overshoots the finger a touch and settles back. (A native spring
  // restarted on each move would start from rest every time and judder.)
  const follow = useRef({ pos: 0, vel: 0, target: 0, frame: 0, last: 0, min: 0, max: 0 });
  function followFinger(x: number) {
    const lefts = tabLefts().map(t => t.left);
    if (!lefts.length || !tabWidth) return;
    const f = follow.current;
    f.min = Math.min(...lefts);
    f.max = Math.max(...lefts);
    f.target = Math.max(f.min, Math.min(f.max, x - tabWidth / 2));
    setHeldTab(nearestTab(x));
  }
  // Where the highlight is drawn for a spring position: past the first or last
  // tab the overshoot is squeezed, so it never pokes more than END_GIVE out
  function drawnAt(pos: number) {
    const f = follow.current;
    if (pos < f.min) return f.min - squeeze(f.min - pos);
    if (pos > f.max) return f.max + squeeze(pos - f.max);
    return pos;
  }
  function stepFollow(now: number) {
    const f = follow.current;
    let dt = Math.min(0.05, (now - f.last) / 1000);
    f.last = now;
    // Small fixed steps keep the spring stable however long a frame took
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      f.vel += (SPRING_STIFFNESS * (f.target - f.pos) - SPRING_DAMPING * f.vel) * h;
      f.pos += f.vel * h;
      dt -= h;
    }
    fingerLeft.setValue(drawnAt(f.pos));
    f.frame = requestAnimationFrame(stepFollow);
  }
  function startFollow(from: number) {
    const f = follow.current;
    cancelAnimationFrame(f.frame);
    f.pos = from; f.vel = 0;
    f.last = performance.now();
    fingerLeft.setValue(drawnAt(f.pos));
    held.setValue(1);
    Animated.spring(swell, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 8 }).start();
    f.frame = requestAnimationFrame(stepFollow);
  }
  useEffect(() => () => cancelAnimationFrame(follow.current.frame), []);
  // Let go: keep the highlight moving as fast as it was and spring it onto
  // the tab, overshooting a little and bouncing back
  // The rest runs as a native spring (the same spring, picking up the same
  // speed), so drawing the new screen can't stall it the way it would the
  // frame-by-frame loop.
  function letGo(id: ScreenId | null) {
    const f = follow.current;
    cancelAnimationFrame(f.frame);
    Animated.spring(swell, { toValue: 0, useNativeDriver: true, speed: 16, bounciness: 6 }).start();
    bubbleX.stopAnimation();
    bubbleX.setValue(f.pos);
    held.setValue(0);
    const t = tabX.current[id ?? activeScreen];
    if (t) {
      const x = groupX.current[t.group] + t.x;
      // The screen change re-aims the highlight at this tab: it's already headed there
      bubbleTarget.current = x;
      Animated.spring(bubbleX, { toValue: x, useNativeDriver: true, stiffness: SPRING_STIFFNESS, damping: SPRING_DAMPING, mass: 1, velocity: f.vel }).start();
    }
    if (id) requestAnimationFrame(() => { onTabPress?.(); navigate(id); });
  }
  function openTab(id: ScreenId) {
    // Start the highlight's slide now, and switch screens a frame later,
    // so drawing the new screen can't hold the slide (or the bar's
    // spring back) up — they all move together.
    slideBubbleTo(id);
    requestAnimationFrame(() => { onTabPress?.(); navigate(id); });
  }
  const handlers = useRef<{ grant: (e: GestureResponderEvent) => void; move: (e: GestureResponderEvent) => void; release: (e: GestureResponderEvent) => void; cancel: () => void }>(undefined);
  handlers.current = {
    grant: e => {
      measureBar();
      barPress.pressIn();
      // Start from where the highlight is resting, so it springs over to the finger
      startFollow(bubbleTarget.current ?? 0);
      followFinger(fingerX(e));
    },
    move: e => followFinger(fingerX(e)),
    release: e => {
      setHeldTab(null);
      barPress.pressOut();
      followFinger(fingerX(e));
      letGo(nearestTab(fingerX(e)));
    },
    cancel: () => { setHeldTab(null); barPress.pressOut(); letGo(null); },
  };
  const tabPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => handlers.current!.grant(e),
    onPanResponderMove: e => handlers.current!.move(e),
    onPanResponderRelease: e => handlers.current!.release(e),
    onPanResponderTerminate: () => handlers.current!.cancel(),
  })).current;

  function onGroupLayout(group: 'left' | 'right') {
    return (e: LayoutChangeEvent) => {
      groupX.current[group] = e.nativeEvent.layout.x;
      setLayoutVersion(v => v + 1);
    };
  }

  function onTabLayout(id: string, group: 'left' | 'right') {
    return (e: LayoutChangeEvent) => {
      tabX.current[id] = { group, x: e.nativeEvent.layout.x };
      setTabWidth(e.nativeEvent.layout.width);
      setLayoutVersion(v => v + 1);
    };
  }

  function renderTab(tab: typeof TABS[number], group: 'left' | 'right') {
    const active = activeScreen === tab.id;
    const showBadge = false;
    return (
      <View
        key={tab.id}
        onLayout={onTabLayout(tab.id, group)}
        style={styles.tab}
        accessible
        accessibilityRole="button"
        accessibilityLabel={tab.label}
        accessibilityState={{ selected: active }}
        onAccessibilityTap={() => openTab(tab.id)}
      >
        {(() => { const pressed = heldTab === tab.id; return (<>
        {tab.id === 'account' ? (
          <View style={[
            styles.avatar,
            { backgroundColor: colors.accentSoft, borderColor: active ? colors.accent : 'transparent' },
          ]}>
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={styles.avatarImage} />
            ) : (
              <Text style={[styles.avatarInitials, { color: colors.accent }]}>{initials}</Text>
            )}
          </View>
        ) : (
          <BoldIcon
            name={active ? tab.iconActive : tab.icon}
            size={22}
            color={active ? colors.accent : colors.textPrimary}
            weight={pressed ? 0.55 : 0.3}
          />
        )}
        <Text style={[
          styles.tabLabel,
          { color: active ? colors.accent : colors.textPrimary },
          active && { fontFamily: FONTS.family.bold },
        ]}>
          {tab.label}
        </Text>
        {showBadge && (
          <View style={[styles.badge, { backgroundColor: colors.accent }]}>
            <Text style={styles.badgeText}>{pendingRequestCount > 9 ? '9+' : pendingRequestCount}</Text>
          </View>
        )}
        </>); })()}
      </View>
    );
  }

  return (
    <>
      <Animated.View ref={barRef} onLayout={measureBar} style={[
        styles.bar,
        {
          transform: [{ scale: barPress.scale }],
          // Slightly see-through, so content scrolling behind shows faintly.
          // (A true frosted blur needs a native module and an App Store build.)
          // Dark mode lifts the bar a shade so its sheen reads against the page
          backgroundColor: (mode === 'dark' ? DARK_GLASS : colors.bgCard) + 'EB',
          bottom: barBottom(insets.bottom),
        },
      ]}>
        {/* Glassy rim + top highlight (replaces the old hairline border) */}
        <Sheen radius={BAR_HEIGHT / 2} />
        {activeIndex >= 0 && tabWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[styles.bubble, { width: tabWidth, backgroundColor: mode === 'dark' ? DARK_GLASS_SELECTED : colors.bgElevated, transform: [{ translateX: highlightX }, { scaleX: swellX }, { scaleY: swellY }] }]}
          />
        )}
        <View style={styles.tabGroup} onLayout={onGroupLayout('left')} {...tabPan.panHandlers}>
          {leftTabs.map(t => renderTab(t, 'left'))}
        </View>

        {/* Centre FAB */}
        <TouchableOpacity
          style={[styles.fab, { backgroundColor: colors.accent }]}
          onPress={async () => {
            let id = await getValidActiveSessionId();
            if (!id) {
              id = await createNewSession('indoor');
              setActiveSessionId(id);
            }
            sessionIdRef.current = id;
            setLogModalVisible(true);
          }}
          onPressIn={barPress.pressIn}
          onPressOut={barPress.pressOut}
          activeOpacity={0.85}
        >
          <Text style={styles.fabText}>+</Text>
        </TouchableOpacity>

        <View style={styles.tabGroup} onLayout={onGroupLayout('right')} {...tabPan.panHandlers}>
          {rightTabs.map(t => renderTab(t, 'right'))}
        </View>
      </Animated.View>

      <LogClimbModal
        visible={logModalVisible}
        onClose={() => { setLogModalVisible(false); sessionIdRef.current = undefined; }}
        onSaved={() => { setLogModalVisible(false); sessionIdRef.current = undefined; triggerSessionsRefresh(); triggerProjectsRefresh(); triggerStatsRefresh(); }}
        defaultSessionId={sessionIdRef.current}
      />
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
    paddingHorizontal: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 10,
  },
  tabGroup: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
  },
  tab: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    position: 'relative',
  },
  bubble: {
    position: 'absolute',
    left: 0,
    top: 5,
    bottom: 5,
    borderRadius: 27,
  },
  tabLabel: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.regular,
    marginTop: 2,
  },
  avatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Round the image itself too — the wrapper's overflow: 'hidden' clip isn't
  // reliable on device, which left the photo showing square.
  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 12,
  },
  avatarInitials: {
    fontSize: 9,
    fontFamily: FONTS.family.semibold,
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: '15%',
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: '#fff',
    fontSize: 10,
    fontFamily: FONTS.family.bold,
    lineHeight: 12,
  },
  fab: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: SPACING.xs,
  },
  fabText: {
    color: '#fff',
    fontSize: 28,
    lineHeight: 32,
    fontFamily: FONTS.family.regular,
    marginTop: -1,
  },
});
