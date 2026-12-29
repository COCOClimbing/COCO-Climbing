import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { FONTS, SPACING } from '../../utils/theme';
import { CountUp, useGrow } from './motion';

export type MixItem = { id: string; label: string; count: number; color: string };

const SIZE = 136;
const STROKE = 22;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

export default function ClimbMix({ items, indoor, outdoor, run, colors, onPress }: {
  items: MixItem[]; indoor: number; outdoor: number; run: boolean; colors: any; onPress: (id: string) => void;
}) {
  const v = useGrow(run, { duration: 750, delay: 100 });
  const bar = useGrow(run, { duration: 700, delay: 300 });
  const total = items.reduce((n, i) => n + i.count, 0);
  const gap = items.length > 1 ? 2 : 0;
  let start = 0;
  return (
    <View>
      <View style={styles.top}>
        <View style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View style={[StyleSheet.absoluteFill, {
            opacity: v,
            transform: [
              { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['-200deg', '-90deg'] }) },
              { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1] }) },
            ],
          }]}>
            <Svg width={SIZE} height={SIZE}>
              {items.map(it => {
                const len = (it.count / total) * C;
                const at = start;
                start += len;
                return (
                  <Circle key={it.id} cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke={it.color} strokeWidth={STROKE}
                    strokeDasharray={[Math.max(1.5, len - gap), C]} strokeDashoffset={-at} />
                );
              })}
            </Svg>
          </Animated.View>
          <CountUp value={total} run={run} style={[styles.total, { color: colors.textPrimary }]} />
          <Text style={[styles.totalLabel, { color: colors.textSecondary }]}>climbs</Text>
        </View>
        <View style={styles.legend}>
          {items.map(it => (
            <TouchableOpacity key={it.id} style={styles.legendRow} onPress={() => onPress(it.id)} activeOpacity={0.6} accessibilityRole="button" accessibilityLabel={`${it.label}, ${it.count} ${it.count === 1 ? 'climb' : 'climbs'}. Show grades`}>
              <View style={[styles.swatch, { backgroundColor: it.color }]} />
              <Text style={[styles.legendName, { color: colors.textPrimary }]} numberOfLines={1}>{it.label}</Text>
              <Text style={[styles.legendNum, { color: colors.textPrimary }]}>{it.count}</Text>
              <Ionicons name="chevron-forward" size={12} color={colors.textMuted} />
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {indoor + outdoor > 0 && (
        <>
          <View style={styles.envLabels}>
            <Text style={[styles.envText, { color: colors.textSecondary }]}>Indoor <Text style={[styles.envNum, { color: colors.textPrimary }]}>{indoor}</Text></Text>
            <Text style={[styles.envText, { color: colors.textSecondary }]}>Outdoor <Text style={[styles.envNum, { color: colors.textPrimary }]}>{outdoor}</Text></Text>
          </View>
          <View style={[styles.track, { backgroundColor: colors.bgElevated }]}>
            <Animated.View style={[styles.bar, { transform: [{ scaleX: bar }] }]}>
              {indoor > 0 && <View style={{ flex: indoor, minWidth: 8, backgroundColor: colors.accent }} />}
              {outdoor > 0 && <View style={{ flex: outdoor, minWidth: 8, backgroundColor: colors.accentGreen }} />}
            </Animated.View>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  total: { fontSize: 26, fontFamily: FONTS.family.bold, letterSpacing: -0.3, maxWidth: 80 },
  totalLabel: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  legend: { flex: 1 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, paddingVertical: 6 },
  swatch: { width: 12, height: 12, borderRadius: 4 },
  legendName: { flex: 1, fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  legendNum: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.bold },
  envLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: SPACING.lg, marginBottom: SPACING.sm },
  envText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  envNum: { fontFamily: FONTS.family.bold },
  track: { height: 14, borderRadius: 7, overflow: 'hidden' },
  bar: { flex: 1, flexDirection: 'row', gap: 2, transformOrigin: 'left' },
});
