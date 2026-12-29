import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { addDays, format, parseISO } from 'date-fns';
import { FONTS, SPACING } from '../../utils/theme';
import { HeatWeek, heatWeeks, lastHeatPage, streakTrackWeeks } from '../../utils/statsView';
import { StreakInfo } from '../../utils/streaks';
import { STREAK_COLOR } from '../StreakBadge';
import { motionReduced, useGrow } from './motion';

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const ALPHA = ['', '40', '80', 'BF', 'FF'];
const ROW_H = 28;
const ROW_GAP = 5;
const shade = (level: number, colors: any) => (level === 0 ? colors.bgElevated : colors.accent + ALPHA[level]);

// `still` weeks (any page swiped to) skip the entrance and are simply there
function Week({ week, index, run, still, colors }: { week: HeatWeek; index: number; run: boolean; still: boolean; colors: any }) {
  const v = useGrow(run, { duration: 350, delay: 80 + index * 60 });
  return (
    <Animated.View style={[styles.week, !still && { opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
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

// Six weeks at a time. Swipe right for earlier weeks and left to come back, or
// use the arrows. Pages sit in a strip with page p at -p * width, so moving
// the strip to p * width shows it and nothing has to be reset after a swipe.
export function HeatCalendar({ climbsByDay, activeDates, run, width, colors }: {
  climbsByDay: Record<string, number>; activeDates: string[]; run: boolean; width: number; colors: any;
}) {
  const [page, setPage] = useState(0);
  const last = lastHeatPage(activeDates);
  const active = new Set(activeDates);
  const weeks = heatWeeks(climbsByDay, active, page);
  const title = page === 0
    ? 'Last 6 weeks'
    : `${format(parseISO(weeks[0].start), 'MMM d')} – ${format(addDays(parseISO(weeks[5].start), 6), 'MMM d, yyyy')}`;

  const x = useRef(new Animated.Value(0)).current;
  const moved = useRef(false);
  const from = useRef(0);
  function goTo(next: number) {
    const to = Math.min(last, Math.max(0, next));
    moved.current = true;
    setPage(to);
    if (motionReduced()) { x.setValue(to * width); return; }
    Animated.timing(x, { toValue: to * width, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }
  useEffect(() => { x.setValue(page * width); }, [width]);

  // The responder is built once, so it reads the latest values from here
  const live = useRef({ page, last, width, goTo });
  live.current = { page, last, width, goTo };
  const swipe = useRef(PanResponder.create({
    // Only clearly sideways drags; anything else is the page scrolling
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      from.current = live.current.page * live.current.width;
      x.stopAnimation(v => { from.current = v; });
    },
    onPanResponderMove: (_, g) => {
      const max = live.current.last * live.current.width;
      const at = from.current + g.dx;
      // Past either end it drags at a quarter speed, to show there's no more
      x.setValue(at < 0 ? at / 4 : at > max ? max + (at - max) / 4 : at);
    },
    onPanResponderRelease: (_, g) => {
      const far = Math.abs(g.dx) > live.current.width / 4 || Math.abs(g.vx) > 0.3;
      live.current.goTo(live.current.page + (far ? Math.sign(g.dx) : 0));
    },
    onPanResponderTerminate: () => live.current.goTo(live.current.page),
  })).current;

  const arrow = (dir: 1 | -1, name: 'chevron-back' | 'chevron-forward', label: string) => {
    const off = dir === 1 ? page >= last : page === 0;
    return (
      <TouchableOpacity onPress={() => goTo(page + dir)} disabled={off} hitSlop={12} accessibilityRole="button" accessibilityLabel={label}>
        <Ionicons name={name} size={18} color={off ? colors.border : colors.textPrimary} />
      </TouchableOpacity>
    );
  };
  return (
    <View {...swipe.panHandlers}>
      <View style={styles.nav}>
        {arrow(1, 'chevron-back', 'Earlier weeks')}
        <Text style={[styles.navTitle, { color: colors.textPrimary }]}>{title}</Text>
        {arrow(-1, 'chevron-forward', 'Later weeks')}
      </View>
      <View style={styles.week}>
        <View style={styles.weekLabelBox} />
        {DAYS.map((d, i) => <Text key={i} style={[styles.dayName, { color: colors.textSecondary }]}>{d}</Text>)}
      </View>
      <View style={styles.window}>
        <Animated.View style={{ transform: [{ translateX: x }] }}>
          {[page + 1, page, page - 1].filter(p => p >= 0 && p <= last).map(p => (
            <View
              key={p}
              style={[styles.page, { width, left: -p * width }]}
              accessibilityElementsHidden={p !== page}
              importantForAccessibility={p === page ? 'auto' : 'no-hide-descendants'}
            >
              {(p === page ? weeks : heatWeeks(climbsByDay, active, p)).map((w, i) => (
                <Week key={w.start} week={w} index={i} run={run} still={moved.current || p !== 0} colors={colors} />
              ))}
            </View>
          ))}
        </Animated.View>
      </View>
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
  const weeks = streakTrackWeeks(streak.thisWeekLogged);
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
          const toEarn = i === weeks.length - 1; // outlined, waiting to turn gold
          const joined = on && i > 0 && streak.weeks.has(weeks[i - 1]);
          return (
            <View key={w} style={styles.stop}>
              {i > 0 && <View style={[styles.link, { backgroundColor: joined ? STREAK_COLOR : colors.border }]} />}
              <View style={[styles.check, toEarn ? [styles.toEarn, { borderColor: colors.textSecondary }] : { backgroundColor: on ? STREAK_COLOR : colors.bgElevated }]}>
                {on && <Ionicons name="checkmark" size={16} color="#1A1A18" />}
                {toEarn && <Ionicons name="flash-outline" size={14} color={colors.textSecondary} />}
              </View>
              <Text style={[styles.stopLabel, { color: colors.textSecondary }]}>
                {toEarn ? (streak.thisWeekLogged ? 'Next week' : 'This week') : format(parseISO(w), 'MMM d')}
              </Text>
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
  week: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: ROW_GAP },
  // Runs to the screen's edges, so weeks slide out under them
  window: { height: 6 * (ROW_H + ROW_GAP), marginHorizontal: -SPACING.lg, overflow: 'hidden' },
  page: { position: 'absolute', top: 0, paddingHorizontal: SPACING.lg },
  weekLabelBox: { width: 46 },
  weekLabel: { width: 46, fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  dayName: { flex: 1, textAlign: 'center', fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium },
  cell: { flex: 1, height: ROW_H, borderRadius: 7 },
  key: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: SPACING.sm },
  keyCell: { width: 14, height: 14, borderRadius: 4 },
  keyText: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginHorizontal: 4 },
  streakTop: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, marginBottom: SPACING.lg },
  streakNum: { fontSize: FONTS.sizes.xxl, fontFamily: FONTS.family.bold, letterSpacing: -0.3 },
  streakSub: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  track: { flexDirection: 'row' },
  stop: { flex: 1, alignItems: 'center', gap: 6 },
  link: { position: 'absolute', height: 3, top: 13, left: '-50%', right: '50%', marginHorizontal: 14 },
  check: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  toEarn: { borderWidth: 1.5, borderStyle: 'dashed' },
  stopLabel: { fontSize: 10, fontFamily: FONTS.family.regular },
});
