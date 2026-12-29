import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { FONTS, SPACING } from '../../utils/theme';
import { useGrow } from './motion';

// Climbing-hold outlines on a 40×40 grid
export const HOLD_PATHS = [
  'M8 14C11 6 22 4 30 8C37 12 38 22 33 29C28 35 17 36 10 31C4 27 5 20 8 14Z',
  'M6 20C8 11 17 8 26 9C35 10 38 17 35 24C32 31 22 32 14 31C7 30 4 26 6 20Z',
  'M10 9C17 4 27 7 32 14C37 21 36 29 29 32C21 35 11 34 7 27C4 20 5 13 10 9Z',
  'M12 8C20 5 34 10 35 17C36 24 26 33 18 34C10 35 5 29 6 21C7 15 8 10 12 8Z',
  'M5 18C9 12 20 11 28 12C36 13 37 19 34 24C30 29 18 30 11 28C5 27 3 22 5 18Z',
  'M14 6C21 4 28 10 32 18C36 26 32 33 24 34C15 35 8 30 7 22C6 15 8 8 14 6Z',
];

export type HardestItem = { id: string; label: string; grade: string; color: string; onPress?: () => void };

function BigHold({ item, index, run, size, colors }: { item: HardestItem; index: number; run: boolean; size: number; colors: any }) {
  const v = useGrow(run, { duration: 450, delay: 100 + index * 70 });
  return (
    <TouchableOpacity
      onPress={item.onPress} disabled={!item.onPress} activeOpacity={0.7} style={{ width: size, alignItems: 'center' }}
      accessibilityRole="button" accessibilityLabel={`Hardest ${item.label}: ${item.grade}`}
    >
      <Animated.View style={{
        width: size, height: size * 0.86, alignItems: 'center', justifyContent: 'center', opacity: v,
        transform: [
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
          { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['-25deg', '0deg'] }) },
        ],
      }}>
        <Svg width={size} height={size * 0.86} viewBox="2 3 37 34" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="big" x1="0" y1="0" x2="0.5" y2="1">
              <Stop offset="0" stopColor={item.color} stopOpacity={0.78} />
              <Stop offset="1" stopColor={item.color} />
            </LinearGradient>
          </Defs>
          <Path d={HOLD_PATHS[index % HOLD_PATHS.length]} fill="url(#big)" />
        </Svg>
        <Text style={styles.bigGrade} numberOfLines={1} adjustsFontSizeToFit>{item.grade}</Text>
      </Animated.View>
      <Text style={[styles.bigLabel, { color: colors.textSecondary }]}>{item.label}</Text>
    </TouchableOpacity>
  );
}

export function HardestHolds({ items, run, width, colors }: { items: HardestItem[]; run: boolean; width: number; colors: any }) {
  // Three to a row, except four, which sit 2 and 2 (a little bigger, to fill the space)
  const four = items.length === 4;
  const size = ((width - SPACING.md * 2) / 3) * (four ? 1.2 : 1);
  return (
    <View style={[styles.bigGrid, four && { alignSelf: 'center', width: size * 2 + SPACING.xl + 1, columnGap: SPACING.xl }]}>
      {items.map((it, i) => <BigHold key={it.id} item={it} index={i} run={run} size={size} colors={colors} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  bigGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: SPACING.md, rowGap: SPACING.md },
  bigGrade: { color: '#fff', fontSize: 24, fontFamily: FONTS.family.heavy, letterSpacing: -0.5, maxWidth: '72%' },
  bigLabel: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium, marginTop: 4 },
});
