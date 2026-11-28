import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Modal, Animated, Easing, TouchableOpacity, Pressable } from 'react-native';
import * as Haptics from 'expo-haptics';
import { requireOptionalNativeModule } from 'expo';

// expo-haptics' native side only exists in builds made after it was added;
// App Store build 1.1.4 (which gets this code over the air) doesn't have it.
// There the celebration just skips the buzz.
const hasHaptics = !!requireOptionalNativeModule('ExpoHaptics');
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING } from '../utils/theme';
import { BADGE_INFO } from '../utils/achievements';
import { onAchievementsUnlocked, Unlock } from '../utils/achievementWatcher';
import { TrophyIconView, MedalIcon, TROPHY_GOLD } from './AchievementIcons';

// Mounted once at the app root: shows each newly earned trophy or badge in
// turn, with a pop-in and a success haptic.
export default function AchievementCelebration() {
  const { colors } = useTheme();
  const [queue, setQueue] = useState<Unlock[]>([]);
  const scale = useRef(new Animated.Value(0.3)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const current = queue[0];

  useEffect(() => onAchievementsUnlocked(u => setQueue(q => [...q, ...u])), []);

  useEffect(() => {
    if (!current) return;
    scale.setValue(0.3);
    spin.setValue(0);
    if (hasHaptics) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, friction: 4, tension: 70, useNativeDriver: true }),
      Animated.timing(spin, { toValue: 1, duration: 600, easing: Easing.out(Easing.back(2)), useNativeDriver: true }),
    ]).start();
  }, [current?.id]);

  const next = () => setQueue(q => q.slice(1));
  if (!current) return null;

  const isTrophy = current.kind === 'trophy';
  const title = isTrophy ? current.trophy.title : BADGE_INFO[current.badge].title;
  const kicker = isTrophy ? 'TROPHY UNLOCKED' : `${current.badge.toUpperCase()} BADGE`;
  const body = isTrophy
    ? current.trophy.id === 'grade-chaser' ? 'New hardest send. Keep chasing!'
      : current.trophy.id === 'project' ? 'Project sent. All that work paid off!'
      : current.trophy.description.replace(/^(Log|Send|Climb)/, m => ({ Log: 'You logged', Send: 'You sent', Climb: 'You climbed' }[m] ?? m))
    : BADGE_INFO[current.badge].description;
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['-12deg', '0deg'] });
  const remaining = queue.length - 1;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={next}>
      <Pressable style={styles.overlay} onPress={next}>
        <View style={[styles.card, { backgroundColor: colors.bgCard }]}>
          <Text style={[styles.kicker, { color: TROPHY_GOLD }]}>{kicker}</Text>
          <Animated.View style={{ transform: [{ scale }, { rotate }], marginVertical: SPACING.lg }}>
            {isTrophy
              ? <TrophyIconView icon={current.trophy.icon} size={150} />
              : <MedalIcon badge={current.badge} size={150} />}
          </Animated.View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{body}</Text>
          <TouchableOpacity style={[styles.button, { backgroundColor: colors.accent }]} onPress={next} activeOpacity={0.8}>
            <Text style={styles.buttonText}>{remaining > 0 ? `Nice! (${remaining} more)` : 'Nice!'}</Text>
          </TouchableOpacity>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center', padding: SPACING.xl },
  card: { width: '100%', maxWidth: 340, borderRadius: 24, alignItems: 'center', paddingVertical: SPACING.xl, paddingHorizontal: SPACING.xl },
  kicker: { fontFamily: FONTS.family.heavy, fontSize: FONTS.sizes.sm, letterSpacing: 1.5 },
  title: { fontFamily: FONTS.family.heavy, fontSize: FONTS.sizes.xxl, textAlign: 'center' },
  body: { fontFamily: FONTS.family.regular, fontSize: FONTS.sizes.md, textAlign: 'center', marginTop: SPACING.xs },
  button: { marginTop: SPACING.xl, borderRadius: 14, paddingVertical: SPACING.md, alignSelf: 'stretch', alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontFamily: FONTS.family.bold, fontSize: FONTS.sizes.md },
});
