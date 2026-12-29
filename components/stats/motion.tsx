import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Dimensions, Easing, NativeScrollEvent, NativeSyntheticEvent, StyleProp, Text, TextStyle } from 'react-native';

// Motion for the Stats page: cards rise in as they're scrolled to, and their
// drawings play once at that moment. All of it is skipped with Reduce Motion.

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled().then(v => { reduceMotion = v; }).catch(() => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', v => { reduceMotion = v; });
export const motionReduced = () => reduceMotion;

export type RevealHost = { bottom: React.MutableRefObject<number>; listeners: Set<() => void> };

// Tracks how far down the page has been seen. Call `track` from onScroll.
export function useRevealHost() {
  const bottom = useRef(Dimensions.get('window').height);
  const listeners = useRef(new Set<() => void>()).current;
  const host = useRef<RevealHost>({ bottom, listeners }).current;
  const track = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    bottom.current = e.nativeEvent.contentOffset.y + e.nativeEvent.layoutMeasurement.height;
    listeners.forEach(fn => fn());
  }, [listeners]);
  return { host, track };
}

// 0 → 1 once `run` turns true
export function useGrow(run: boolean, { duration = 700, delay = 0, native = true } = {}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!run) return;
    if (reduceMotion) { v.setValue(1); return; }
    const anim = Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: native });
    anim.start();
    return () => anim.stop();
  }, [run]);
  return v;
}

// Must be a direct child of the scroll content, so its layout is page-relative
export function Reveal({ host, children }: { host: RevealHost; children: (shown: boolean) => React.ReactNode }) {
  const [shown, setShown] = useState(false);
  const top = useRef<number | null>(null);
  const check = useCallback(() => {
    if (top.current !== null && top.current + 90 < host.bottom.current) setShown(true);
  }, [host]);
  useEffect(() => {
    if (shown) return;
    host.listeners.add(check);
    return () => { host.listeners.delete(check); };
  }, [shown, host, check]);
  const v = useGrow(shown, { duration: 420 });
  return (
    <Animated.View
      onLayout={e => { top.current = e.nativeEvent.layout.y; check(); }}
      style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }] }}
    >
      {children(shown)}
    </Animated.View>
  );
}

// A number that counts to its value, and on to the next when it changes
export function CountUp({ value, suffix = '', run, style }: { value: number; suffix?: string; run: boolean; style?: StyleProp<TextStyle> }) {
  const [text, setText] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (!run) return;
    if (reduceMotion) { from.current = value; setText(value); return; }
    const v = new Animated.Value(from.current);
    v.addListener(({ value: n }) => { from.current = n; setText(Math.round(n)); });
    const anim = Animated.timing(v, { toValue: value, duration: 800, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    anim.start();
    return () => { anim.stop(); v.removeAllListeners(); };
  }, [value, run]);
  return (
    <Text style={style} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${value}${suffix}`}>
      {text}{suffix}
    </Text>
  );
}
