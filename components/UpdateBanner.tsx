import React, { useEffect, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { Ionicons } from '@expo/vector-icons';
import { FONTS, SPACING } from '../utils/theme';
import { shouldShowUpdateNotice } from '../utils/updateNotice';

const APP_STORE_URL = 'https://apps.apple.com/app/id6762497120';
const DISMISSED_KEY = 'coco_update_notice_dismissed_at';

// Top of the Activity feed on older App Store versions: a nudge to update.
// Closing it hides it for a few days (see utils/updateNotice.ts).
export default function UpdateBanner({ colors }: { colors: any }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let mounted = true;
    const check = async () => {
      const saved = await AsyncStorage.getItem(DISMISSED_KEY).catch(() => null);
      if (mounted) setVisible(shouldShowUpdateNotice(Application.nativeApplicationVersion, Number(saved) || null, Date.now()));
    };
    check();
    // The app can stay open in the background for days, so look again on return
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { mounted = false; sub.remove(); };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    AsyncStorage.setItem(DISMISSED_KEY, String(Date.now())).catch(() => {});
  };

  return (
    <View style={[styles.banner, { backgroundColor: colors.bgElevated }]}>
      <View style={styles.top}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>A new version of COCO is out</Text>
          <Text style={[styles.sub, { color: colors.textSecondary }]}>Update to add and watch climbing videos.</Text>
        </View>
        <TouchableOpacity onPress={dismiss} hitSlop={12} accessibilityRole="button" accessibilityLabel="Dismiss update notice">
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
      <TouchableOpacity
        style={[styles.button, { backgroundColor: colors.accent }]}
        onPress={() => Linking.openURL(APP_STORE_URL).catch(() => {})}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Update COCO in the App Store"
      >
        <Text style={styles.buttonText}>Update</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: 12, padding: SPACING.md, gap: SPACING.md, marginBottom: SPACING.xl },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.md },
  title: { fontSize: 15, fontFamily: FONTS.family.bold },
  sub: { fontSize: 13, fontFamily: FONTS.family.regular, marginTop: 6 },
  button: { borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 14, fontFamily: FONTS.family.semibold },
});
