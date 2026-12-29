import React, { useState } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { addDays, format, parseISO } from 'date-fns';
import { FONTS, SPACING } from '../../utils/theme';
import { HeatWeek, heatWeeks, lastHeatPage } from '../../utils/statsView';
import { StreakInfo } from '../../utils/streaks';
import { STREAK_COLOR } from '../StreakBadge';
import { useGrow } from './motion';

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const ALPHA = ['', '40', '80', 'BF', 'FF'];
const shade = (level: number, colors: any) => (level === 0 ? colors.bgElevated : colors.accent + ALPHA[level]);

function Week({ week, index, run, colors }: { week: HeatWeek; index: number; run: boolean; colors: any }) {
  const v = useGrow(run, { duration: 350, delay: 80 + index * 60 });
  return (
    <Animated.View style={[styles.week, { opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
      <Text style={[styles.weekLabel, { color: colors.textSecondary }]}>{format(parseISO(week.start), 'MMM d')}</Text>
      {week.days.map(d => (
        <View
          key={d.date}
          style={[styles.cell, { backgroundColor: shade(d.level, colors) }, d.future && { opacity: 0.4 }, d.today && { borderWidth: 2, borderColor: colors.textPrimary }]}
          accessible={d.level > 0}
          accessibilityLabel={`${format(parseISO(d.date), 'MMMM d')}: ${d.climbs > 0 ? `${d.climbs} ${d.climbs === 1 ? 'climb' : 'climbs'}` : 'training'}`}
        />
      ))}
    </Animated.View>
  );
}

export function HeatCalendar({ climbsByDay, activeDates, run, colors }: {
  climbsByDay: Record<string, number>; activeDates: string[]; run: boolean; colors: any;
}) {
  const [page, setPage] = useState(0);
  const last = lastHeatPage(activeDates);
  const weeks = heatWeeks(climbsByDay, new Set(activeDates), page);
  const title = page === 0
    ? 'Last 6 weeks'
    : `${format(parseISO(weeks[0].start), 'MMM d')} – ${format(addDays(parseISO(weeks[5].start), 6), 'MMM d, yyyy')}`;
  const arrow = (dir: 1 | -1, name: 'chevron-back' | 'chevron-forward', label: string) => {
    const off = dir === 1 ? page >= last : page === 0;
    return (
      <TouchableOpacity onPress={() => setPage(p => p + dir)} disabled={off} hitSlop={12} accessibilityRole="button" accessibilityLabel={label}>
        <Ionicons name={name} size={18} color={off ? colors.border : colors.textPrimary} />
      </TouchableOpacity>
    );
  };
  return (
    <View>
      <View style={styles.nav}>
        {arrow(1, 'chevron-back', 'Earlier weeks')}
        <Text style={[styles.navTitle, { color: colors.textPrimary }]}>{title}</Text>
        {arrow(-1, 'chevron-forward', 'Later weeks')}
      </View>
      <View style={styles.week}>
        <View style={styles.weekLabelBox} />
        {DAYS.map((d, i) => <Text key={i} style={[styles.dayName, { color: colors.textSecondary }]}>{d}</Text>)}
      </View>
      {weeks.map((w, i) => <Week key={i} week={w} index={i} run={run} colors={colors} />)}
      <View style={styles.key}>
        <Text style={[styles.keyText, { color: colors.textSecondary }]}>Fewer climbs</Text>
        {[0, 1, 2, 3, 4].map(l => <View key={l} style={[styles.keyCell, { backgroundColor: shade(l, colors) }]} />)}
        <Text style={[styles.keyText, { color: colors.textSecondary }]}>More</Text>
      </View>
    </View>
  );
}

export function StreakTrack({ streak, run, colors }: { streak: StreakInfo; run: boolean; colors: any }) {
  const v = useGrow(run, { duration: 700, delay: 200 });
  // Between streaks, lead with the best one rather than a zero
  const headline = streak.current || streak.longest;
  const weeks = heatWeeks({}, new Set(), 0).map(w => w.start);
  return (
    <View>
      <View style={styles.streakTop}>
        <Animated.View style={{ transform: [{ scale: v.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.4, 1.2, 1] }) }] }}>
          <Ionicons name="flash" size={40} color={streak.current > 0 ? STREAK_COLOR : colors.border} />
        </Animated.View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.streakNum, { color: colors.textPrimary }]}>{headline} {headline === 1 ? 'week' : 'weeks'}</Text>
          <Text style={[styles.streakSub, { color: colors.textSecondary }]}>
            {streak.current > 0 ? `Current streak · longest ${streak.longest}` : 'Longest streak · climb this week to start a new one'}
          </Text>
        </View>
      </View>
      <View style={styles.track}>
        {weeks.map((w, i) => {
          const on = streak.weeks.has(w);
          const joined = on && i > 0 && streak.weeks.has(weeks[i - 1]);
          return (
            <View key={w} style={styles.stop}>
              {i > 0 && <View style={[styles.link, { backgroundColor: joined ? STREAK_COLOR : colors.border }]} />}
              <View style={[styles.check, on ? { backgroundColor: STREAK_COLOR } : { backgroundColor: colors.bgElevated }]}>
                {on && <Ionicons name="checkmark" size={16} color="#1A1A18" />}
              </View>
              <Text style={[styles.stopLabel, { color: colors.textSecondary }]}>{format(parseISO(w), 'MMM d')}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: SPACING.md },
  navTitle: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  week: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 5 },
  weekLabelBox: { width: 46 },
  weekLabel: { width: 46, fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  dayName: { flex: 1, textAlign: 'center', fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium },
  cell: { flex: 1, height: 28, borderRadius: 7 },
  key: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: SPACING.sm },
  keyCell: { width: 14, height: 14, borderRadius: 4 },
  keyText: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginHorizontal: 4 },
  streakTop: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, marginBottom: SPACING.lg },
  streakNum: { fontSize: FONTS.sizes.xxl, fontFamily: FONTS.family.heavy, letterSpacing: -0.5 },
  streakSub: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  track: { flexDirection: 'row' },
  stop: { flex: 1, alignItems: 'center', gap: 6 },
  link: { position: 'absolute', height: 3, top: 13, left: '-50%', right: '50%', marginHorizontal: 14 },
  check: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  stopLabel: { fontSize: 10, fontFamily: FONTS.family.regular },
});
