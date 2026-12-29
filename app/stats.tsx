import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, useWindowDimensions, TouchableOpacity, Modal, SafeAreaView, ActivityIndicator, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import StatSection from '../components/StatSection';
import PressGrow from '../components/PressGrow';
import BoldIcon from '../components/BoldIcon';
import { FONTS, SPACING, Climb, CLIMB_TYPES, CLIMB_STYLES, getGradeDifficulty, convertGrade } from '../utils/theme';
import { isTrainingClimb } from '../utils/sessionHelpers';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { useHeaderScroll } from '../utils/HeaderScroll';
import { useNav } from '../utils/NavigationContext';
import { useAuth } from '../utils/AuthContext';
import { getAllClimbs, getAllSessions, getPreferredDisplayGrades, setStatsRefreshCallback, bulkSaveClimbs, bulkSaveSessions, getDeletedClimbIds, getDeletedSessionIds } from '../utils/storage';
import { gradeScore, topScoresAverage, CHART_STYLES, ChartStyle, chartStyleOf, chartStyleDiscipline, defaultChartStyle } from '../utils/gradeUtils';
import { activeSessionDates, computeStreak } from '../utils/streaks';
import { gradeWall, isSend, progressionRoute, rangeStart, lastDaysStart, StatsRange } from '../utils/statsView';
import ChartStyleDropdown from '../components/ChartStyleDropdown';
import { supabase } from '../utils/supabase';
import { rowToClimb, rowToSession } from '../utils/cloudSync';
import { EmptyState } from '../components/UI';
import { CountUp, Reveal, useRevealHost } from '../components/stats/motion';
import GradeWall from '../components/stats/GradeWall';
import { HardestHolds, HOLD_PATHS } from '../components/stats/Holds';
import ClimbingDNA from '../components/stats/ClimbingDNA';
import ClimbMix from '../components/stats/ClimbMix';
import SummitRoute from '../components/stats/SummitRoute';
import TrendChart from '../components/stats/TrendChart';
import { HeatCalendar, StreakTrack } from '../components/stats/Rhythm';

const hardestOf = (climbs: Climb[]): Climb | undefined =>
  climbs.reduce<Climb | undefined>((best, c) => {
    const score = gradeScore(c.grade, c.gradeSystem);
    return score >= 0 && (!best || score > gradeScore(best.grade, best.gradeSystem)) ? c : best;
  }, undefined);

// ── Shared grade breakdown modal ─────────────────────────────────────────────

function GradeBreakdownModal({ visible, title, filteredClimbs, accentColor, onClose }: {
  visible: boolean;
  title: string;
  filteredClimbs: Climb[];
  accentColor: string;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const gradeCounts: Record<string, { total: number; sends: number; system: string }> = {};
  filteredClimbs.forEach(c => {
    if (!gradeCounts[c.grade]) gradeCounts[c.grade] = { total: 0, sends: 0, system: c.gradeSystem };
    gradeCounts[c.grade].total += 1;
    if (c.outcome === 'send' || c.outcome === 'flash') gradeCounts[c.grade].sends += 1;
  });
  const gradeEntries = Object.entries(gradeCounts).sort((a, b) =>
    getGradeDifficulty(b[0], b[1].system) - getGradeDifficulty(a[0], a[1].system)
  );
  const maxCount = Math.max(...gradeEntries.map(([, v]) => v.total), 1);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[ss.modalContainer, { backgroundColor: colors.bg }]}>
        <View style={ss.modalHeader}>
          {/* Same round accent checkmark the app's other sheets close with */}
          <PressGrow onPress={onClose} style={[ss.modalClose, { backgroundColor: colors.accent }]} accessibilityLabel="Done">
            {pressed => <BoldIcon name="checkmark" size={24} color="#fff" weight={pressed ? 0.5 : 0} />}
          </PressGrow>
          <Text style={[ss.modalTitle, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[ss.modalSubtitle, { color: colors.textMuted }]}>{filteredClimbs.length} climbs</Text>
        </View>
        {gradeEntries.length === 0 ? (
          <View style={ss.modalEmpty}>
            <Text style={[ss.modalEmptyText, { color: colors.textMuted }]}>No climbs logged</Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={ss.modalScroll} showsVerticalScrollIndicator={false}>
            <Text style={[ss.modalSectionLabel, { color: colors.textMuted }]}>GRADE BREAKDOWN</Text>
            {gradeEntries.map(([grade, { total, sends }]) => (
              <View key={grade} style={ss.gradeRow}>
                <Text style={[ss.gradeLabel, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]}>{grade}</Text>
                <View style={ss.gradeBarWrap}>
                  <View style={[ss.gradeTrack, { backgroundColor: colors.bgElevated }]}>
                    <View style={[ss.gradeFill, { width: `${Math.round((total / maxCount) * 100)}%`, backgroundColor: '#555555' }]} />
                    {sends > 0 && (
                      <View style={[ss.gradeSendFill, { width: `${Math.round((sends / maxCount) * 100)}%`, backgroundColor: accentColor }]} />
                    )}
                  </View>
                </View>
                <Text style={[ss.gradeCount, { color: colors.textSecondary }]}>{total}</Text>
                {sends > 0 && (
                  <Text style={[ss.gradeSends, { color: accentColor, fontFamily: FONTS.family.semibold }]}>{sends}✓</Text>
                )}
              </View>
            ))}
            <View style={ss.gradeLegend}>
              <View style={ss.legendItem}>
                <View style={[ss.legendDot, { backgroundColor: accentColor }]} />
                <Text style={[ss.legendText, { color: colors.textMuted }]}>Sends</Text>
              </View>
              <View style={ss.legendItem}>
                <View style={[ss.legendDot, { backgroundColor: '#555555' }]} />
                <Text style={[ss.legendText, { color: colors.textMuted }]}>Climbs</Text>
              </View>
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

// ── Component ────────────────────────────────────────────────────────────────

// What Stats last showed. The screen is rebuilt on every visit, so without
// this it opened on a spinner each time while it re-downloaded everything;
// now it opens on the last numbers and refreshes them in place.
// Tied to the account, so a different sign-in never sees someone else's numbers.
type StatsData = { climbs: Climb[]; sessionDateMap: Record<string, string>; sessionLocationMap: Record<string, string>; sessionCount: number; activeDates: string[] };
let lastStatsCache: { userId: string | null; data: StatsData } | null = null;

export default function StatsScreen() {
  const tabBarSpace = useTabBarSpace();
  const { colors, mode } = useTheme();
  const { screen, navigateToSession } = useNav();
  const userId = useAuth().user?.id ?? null;
  const lastStats = lastStatsCache?.userId === userId ? lastStatsCache.data : null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const [climbs, setClimbs] = useState<Climb[]>(() => lastStats?.climbs ?? []);
  const [sessionDateMap, setSessionDateMap] = useState<Record<string, string>>(() => lastStats?.sessionDateMap ?? {});
  const [sessionLocationMap, setSessionLocationMap] = useState<Record<string, string>>(() => lastStats?.sessionLocationMap ?? {});
  const [sessionCount, setSessionCount] = useState(() => lastStats?.sessionCount ?? 0);
  // Days with any entry, training included: what streaks count
  const [activeDates, setActiveDates] = useState<string[]>(() => lastStats?.activeDates ?? []);
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [selectedStyle, setSelectedStyle] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !lastStats);
  const [range, setRange] = useState<StatsRange>('ALL');
  const [chosenStyle, setChosenStyle] = useState<ChartStyle | null>(null);
  // Chart labels follow the viewer's grade preference (Settings → Grades)
  const [gradePrefs, setGradePrefs] = useState({ boulder: 'v-scale', rope: 'yds' });
  useEffect(() => { getPreferredDisplayGrades().then(setGradePrefs).catch(() => {}); }, []);

  // Show something as soon as possible, then refresh in place: the last
  // numbers if Stats has been open before, otherwise the phone's own copy of
  // your climbs (quick to read) while the cloud download runs.
  const hasLoadedRef = useRef(!!lastStats);
  const apply = (d: StatsData) => {
    lastStatsCache = { userId: userIdRef.current, data: d };
    setClimbs(d.climbs);
    setSessionCount(d.sessionCount);
    setSessionDateMap(d.sessionDateMap);
    setSessionLocationMap(d.sessionLocationMap);
    setActiveDates(d.activeDates);
  };
  const fromLocal = async (): Promise<StatsData> => {
    const [allClimbs, allSessions] = await Promise.all([getAllClimbs(), getAllSessions()]);
    const map: Record<string, string> = {};
    const locMap: Record<string, string> = {};
    allSessions.forEach(s => {
      map[s.id] = s.date;
      if (s.location) locMap[s.id] = s.location;
    });
    return { climbs: allClimbs.filter(c => !isTrainingClimb(c)), sessionCount: allSessions.length, sessionDateMap: map, sessionLocationMap: locMap, activeDates: activeSessionDates(allSessions, allClimbs) };
  };
  const loadData = useCallback(async () => {
    if (!hasLoadedRef.current) {
      apply(await fromLocal());
      setLoading(false);
      hasLoadedRef.current = true;
    }
    let cloudClimbs: Climb[] | null = null;
    let cloudSessionCount: number | null = null;
    let cloudSessionMap: Record<string, string> | null = null;
    let cloudSessionLocationMap: Record<string, string> | null = null;
    let cloudActiveDates: string[] | null = null;

    try {
      // Pull fresh data from Supabase so stats always reflect the latest cloud state
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const userId = session.user.id;
        // Cloud reads here race a still-in-flight (not awaited) background
        // delete: navigate here right after deleting something and the row
        // can still come back with deleted_at unset, get written straight
        // into local storage below, and undo the deletion. mergeData()
        // guards against this with the local tombstone list; this path never
        // did, so apply the same guard here.
        const [climbsRes, sessionsRes, deletedClimbIds, deletedSessionIds] = await Promise.all([
          supabase.from('climbs').select('*').eq('user_id', userId),
          supabase.from('sessions').select('*').eq('user_id', userId),
          getDeletedClimbIds(),
          getDeletedSessionIds(),
        ]);
        if (climbsRes.data) {
          // Shared converter, so new columns (e.g. routine) can't be silently
          // dropped here — this write replaces the local copy of every climb.
          const mapped: Climb[] = climbsRes.data.filter((r: any) => !deletedClimbIds.has(r.id)).map(rowToClimb);
          await bulkSaveClimbs(mapped);
          cloudClimbs = mapped;
        }
        if (sessionsRes.data) {
          const mapped = sessionsRes.data.filter((r: any) => !deletedSessionIds.has(r.id)).map(rowToSession);
          await bulkSaveSessions(mapped);
          cloudSessionCount = mapped.length;
          cloudSessionMap = {};
          cloudSessionLocationMap = {};
          mapped.forEach((s: any) => {
            cloudSessionMap![s.id] = s.date;
            if (s.location) cloudSessionLocationMap![s.id] = s.location;
          });
          if (cloudClimbs) cloudActiveDates = activeSessionDates(mapped, cloudClimbs);
        }
      }
    } catch {
      // Network unavailable — fall through to local storage below
    }

    if (cloudClimbs !== null) {
      const prev = lastStatsCache?.data;
      apply({
        climbs: cloudClimbs.filter(c => !isTrainingClimb(c)),
        sessionCount: cloudSessionCount ?? prev?.sessionCount ?? 0,
        sessionDateMap: cloudSessionMap ?? prev?.sessionDateMap ?? {},
        sessionLocationMap: cloudSessionLocationMap ?? prev?.sessionLocationMap ?? {},
        activeDates: cloudActiveDates ?? prev?.activeDates ?? [],
      });
    } else {
      apply(await fromLocal());
    }
    setLoading(false);
    hasLoadedRef.current = true;
  }, []);

  useEffect(() => {
    if (screen === 'stats') loadData();
  }, [screen]);

  useEffect(() => {
    setStatsRefreshCallback(loadData);
    return () => setStatsRefreshCallback(null);
  }, [loadData]);

  const dayOf = useCallback(
    (c: Climb) => ((c.sessionId && sessionDateMap[c.sessionId]) || c.date).slice(0, 10),
    [sessionDateMap],
  );

  // The All time / 30 days switch covers the first group of cards
  const inRange = useMemo(() => {
    const from = rangeStart(range);
    const list = from ? climbs.filter(c => dayOf(c) >= from) : climbs;
    const sends = list.filter(isSend);

    const styles = CLIMB_STYLES.map(st => {
      const of = list.filter(c => c.styles.includes(st.id));
      return { id: st.id as string, label: st.label as string, count: of.length, hardest: hardestOf(of.filter(isSend))?.grade };
    }).filter(st => st.count > 0).sort((x, y) => y.count - x.count).slice(0, 6);

    const types = CLIMB_TYPES
      .map(t => ({ id: t.id as string, label: t.label as string, color: t.color as string, count: list.filter(c => c.type === t.id).length }))
      .filter(t => t.count > 0)
      .sort((x, y) => y.count - x.count);

    return {
      list, sends, styles, types,
      projects: new Set(list.map(c => c.projectId).filter(Boolean)).size,
      sendRate: list.length > 0 ? Math.round((sends.length / list.length) * 100) : 0,
      hardest: types.flatMap(t => {
        const best = hardestOf(sends.filter(c => c.type === t.id));
        return best ? [{ id: t.id, label: t.label, color: t.color, grade: best.grade, sessionId: best.sessionId }] : [];
      }),
      indoor: list.filter(c => c.environment === 'indoor').length,
      outdoor: list.filter(c => c.environment === 'outdoor').length,
    };
  }, [climbs, range, dayOf]);

  const overall = useMemo(() => {
    const climbsByDay: Record<string, number> = {};
    const bySession: Record<string, number> = {};
    const byMonth: Record<string, number> = {};
    const byLocation: Record<string, number> = {};
    climbs.forEach(c => {
      const day = dayOf(c);
      climbsByDay[day] = (climbsByDay[day] || 0) + 1;
      byMonth[day.slice(0, 7)] = (byMonth[day.slice(0, 7)] || 0) + 1;
      if (c.sessionId) bySession[c.sessionId] = (bySession[c.sessionId] || 0) + 1;
      // Location lives on the session; older climbs may still carry their own
      const loc = (c.sessionId && sessionLocationMap[c.sessionId]) || c.location;
      if (loc) byLocation[loc] = (byLocation[loc] || 0) + 1;
    });
    const top = (m: Record<string, number>) => Object.entries(m).sort((x, y) => y[1] - x[1])[0];
    const month = top(byMonth)?.[0];
    return {
      climbsByDay,
      streak: computeStreak(activeDates),
      biggestSession: Math.max(0, ...Object.values(bySession)),
      avgPerSession: sessionCount > 0 ? Math.round((climbs.length / sessionCount) * 10) / 10 : 0,
      bestMonth: month ? new Date(`${month}-02T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : null,
      favSpot: top(byLocation),
      // Types with at least one climb on a rankable grade, for the dropdowns
      gradedTypes: CHART_STYLES.filter(st => climbs.some(c => chartStyleOf(c.type, c.gradeSystem) === st.id && gradeScore(c.grade, c.gradeSystem) >= 0)).map(st => st.id),
    };
  }, [climbs, dayOf, sessionLocationMap, sessionCount, activeDates]);

  // One climb type drives both the grade wall and the progression card
  const gradedType: ChartStyle | null = useMemo(() => {
    const { gradedTypes } = overall;
    if (chosenStyle && gradedTypes.includes(chosenStyle)) return chosenStyle;
    if (gradedTypes.length === 0) return null;
    const count = (list: Climb[]) => Object.fromEntries(gradedTypes.map(t => [t, list.filter(c => c.type === t).length]));
    const sends = climbs.filter(isSend);
    return defaultChartStyle(count(sends.length > 0 ? sends : climbs), gradedTypes);
  }, [overall, chosenStyle, climbs]);
  const system = gradedType ? gradePrefs[chartStyleDiscipline(gradedType)] : 'v-scale';

  const wall = useMemo(
    () => gradeWall(inRange.list.filter(c => chartStyleOf(c.type, c.gradeSystem) === gradedType), system),
    [inRange, gradedType, system],
  );

  const progress = useMemo(() => {
    const mine = climbs.filter(c => chartStyleOf(c.type, c.gradeSystem) === gradedType);
    const sends = mine.filter(isSend);
    const monthStart = lastDaysStart(30);
    const yearStart = lastDaysStart(365);
    const best = (counts: (day: string) => boolean) => {
      const h = hardestOf(sends.filter(c => counts(dayOf(c))));
      return h ? convertGrade(h.grade, h.gradeSystem, system) : null;
    };
    // One chart point per session (several can share a date): the average of
    // its 3 hardest sends, matching the profile chart
    const bySession: Record<string, { date: string; scores: number[] }> = {};
    sends.forEach(c => {
      const score = gradeScore(c.grade, c.gradeSystem);
      if (score < 0) return;
      const key = c.sessionId || dayOf(c);
      (bySession[key] ??= { date: dayOf(c), scores: [] }).scores.push(score);
    });
    return {
      route: progressionRoute(gradeWall(mine, system), system),
      bests: [
        { label: 'All time', grade: best(() => true) },
        // Rolling: the last 365 and 30 days, not the previous calendar year and month
        { label: 'Last year', grade: best(day => day >= yearStart) },
        { label: 'Last month', grade: best(day => day >= monthStart) },
      ],
      points: Object.entries(bySession)
        .map(([key, p]) => ({ key, date: p.date, val: topScoresAverage(p.scores) }))
        .sort((x, y) => x.date.localeCompare(y.date)),
    };
  }, [climbs, gradedType, system, dayOf]);

  const { onScroll: headerScroll, topInset } = useHeaderScroll(!loading && climbs.length > 0);
  const { host, track } = useRevealHost();
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => { headerScroll(e); track(e); }, [headerScroll, track]);
  const { width } = useWindowDimensions();
  const innerW = width - SPACING.lg * 2;

  if (loading) {
    return (
      <View style={[ss.container, { backgroundColor: colors.bg, justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  if (climbs.length === 0) {
    return (
      <View style={[ss.container, { backgroundColor: colors.bg }]}>
        <EmptyState icon="" title="No data yet" subtitle="Log some climbs to see your stats" />
      </View>
    );
  }

  const typePicker = gradedType && (
    <ChartStyleDropdown value={gradedType} options={overall.gradedTypes} onChange={setChosenStyle} colors={colors} />
  );
  const cardHead = (title: string, right?: React.ReactNode) => (
    <View style={ss.cardHead}>
      <Text style={[ss.cardTitle, { color: colors.textPrimary }]}>{title}</Text>
      {right}
    </View>
  );
  const totals = [
    { label: 'climbs', value: inRange.list.length, color: colors.textPrimary },
    { label: 'sends', value: inRange.sends.length, color: colors.accentGreen },
    { label: 'projects', value: inRange.projects, color: colors.accent },
    { label: 'send rate', value: inRange.sendRate, suffix: '%', color: colors.accentGold },
  ];
  const sessionTiles = [
    { label: 'sessions', value: String(sessionCount) },
    { label: 'avg climbs a session', value: String(overall.avgPerSession) },
    { label: 'biggest session', value: String(overall.biggestSession) },
    ...(overall.bestMonth ? [{ label: 'biggest month', value: overall.bestMonth }] : []),
  ];

  return (
    <View style={[ss.container, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentContainerStyle={[ss.scroll, { paddingTop: SPACING.lg + topInset, paddingBottom: tabBarSpace + SPACING.xl }]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
      >
        <View style={[ss.range, { backgroundColor: colors.bgElevated }]}>
          {([['ALL', 'All time'], ['30D', '30 days']] as const).map(([id, label]) => (
            <TouchableOpacity
              key={id} onPress={() => setRange(id)} activeOpacity={0.8}
              style={[ss.rangeBtn, range === id && { backgroundColor: colors.accent }]}
              accessibilityRole="button" accessibilityState={{ selected: range === id }}
            >
              <Text style={[ss.rangeText, { color: range === id ? '#fff' : colors.textSecondary }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Reveal host={host}>{shown => (
          <StatSection first colors={colors}>
            <View style={ss.totals}>
              {totals.map((t, i) => (
                <React.Fragment key={t.label}>
                  {i > 0 && <View style={[ss.totalDivider, { backgroundColor: colors.border }]} />}
                  <View style={ss.total}>
                    <CountUp value={t.value} suffix={t.suffix} run={shown} style={[ss.totalNum, { color: t.color }]} />
                    <Text style={[ss.small, { color: colors.textSecondary }]}>{t.label}</Text>
                  </View>
                </React.Fragment>
              ))}
            </View>
          </StatSection>
        )}</Reveal>

        {gradedType && (
          <Reveal host={host}>{shown => (
            <StatSection colors={colors}>
              {cardHead('Your grade wall', typePicker)}
              {wall.length > 0
                ? <GradeWall key={`${range}-${gradedType}`} rows={wall} run={shown} color={CLIMB_TYPES.find(t => t.id === gradedType)?.color ?? colors.accent} colors={colors} />
                : <Text style={[ss.empty, { color: colors.textSecondary }]}>Nothing logged in the last 30 days</Text>}
            </StatSection>
          )}</Reveal>
        )}

        {inRange.hardest.length > 0 && (
          <Reveal host={host}>{shown => (
            <StatSection colors={colors}>
              {cardHead('Hardest sends')}
              <HardestHolds
                items={inRange.hardest.map(h => ({ ...h, onPress: h.sessionId ? () => navigateToSession(h.sessionId) : undefined }))}
                run={shown} width={innerW} colors={colors}
              />
            </StatSection>
          )}</Reveal>
        )}

        {inRange.styles.length > 0 && (
          <Reveal host={host}>{shown => (
            <StatSection colors={colors}>
              {cardHead('Climbing DNA')}
              <ClimbingDNA stats={inRange.styles} axisOrder={CLIMB_STYLES.map(s => s.id)} run={shown} width={innerW} colors={colors} onPress={setSelectedStyle} />
            </StatSection>
          )}</Reveal>
        )}

        {inRange.types.length > 0 && (
          <Reveal host={host}>{shown => (
            <StatSection colors={colors}>
              {cardHead('Your climbing mix')}
              <ClimbMix items={inRange.types} indoor={inRange.indoor} outdoor={inRange.outdoor} run={shown} colors={colors} onPress={setSelectedType} />
            </StatSection>
          )}</Reveal>
        )}

        {/* From here down the sections ignore the All time / 30 days switch */}
        {gradedType && (
          <Reveal host={host}>{shown => (
            <StatSection colors={colors}>
              {cardHead('Progression', typePicker)}
              {progress.route.steps.length > 0 ? (
                <>
                  <View style={{ marginHorizontal: -SPACING.lg }}>
                    <SummitRoute key={gradedType} route={progress.route} run={shown} width={width} dark={mode === 'dark'} colors={colors} />
                  </View>
                  <View style={ss.tiles}>
                    {progress.bests.map(b => (
                      <View key={b.label} style={[ss.tile, { backgroundColor: colors.bgElevated }]}>
                        <Text style={[ss.tileNum, { color: b.grade ? colors.textPrimary : colors.textSecondary }]}>{b.grade ?? '—'}</Text>
                        <Text style={[ss.small, { color: colors.textSecondary }]}>{b.label}</Text>
                      </View>
                    ))}
                  </View>
                  <TrendChart points={progress.points} system={system} width={innerW} colors={colors} />
                </>
              ) : (
                <Text style={[ss.empty, { color: colors.textSecondary }]}>Your first send starts the route</Text>
              )}
            </StatSection>
          )}</Reveal>
        )}

        <Reveal host={host}>{shown => (
          <StatSection colors={colors}>
            {cardHead('Your rhythm')}
            <HeatCalendar climbsByDay={overall.climbsByDay} activeDates={activeDates} run={shown} width={width} colors={colors} />
            <View style={ss.tiles}>
              {sessionTiles.map(t => (
                <View key={t.label} style={[ss.tile, ss.tileHalf, { backgroundColor: colors.bgElevated }]}>
                  <Text style={[ss.tileNum, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>{t.value}</Text>
                  <Text style={[ss.small, { color: colors.textSecondary }]}>{t.label}</Text>
                </View>
              ))}
            </View>
          </StatSection>
        )}</Reveal>

        <Reveal host={host}>{shown => (
          <StatSection colors={colors}>
            <StreakTrack streak={overall.streak} run={shown} colors={colors} />
          </StatSection>
        )}</Reveal>

        {overall.favSpot && (
          <Reveal host={host}>{() => (
            <StatSection colors={colors}>
              <View style={[ss.spot, { backgroundColor: colors.accent }]}>
                <Svg width={innerW} height={132} style={ss.spotHolds}>
                  {SPOT_HOLDS.map(([x, y, scale, turn], i) => (
                    <Path key={i} d={HOLD_PATHS[i % HOLD_PATHS.length]} fill="#fff" fillOpacity={0.16} transform={`translate(${x * innerW} ${y}) rotate(${turn}) scale(${scale})`} />
                  ))}
                </Svg>
                <View style={ss.spotTop}>
                  <Ionicons name="location" size={14} color="#fff" />
                  <Text style={ss.spotLabel}>Favorite spot</Text>
                </View>
                <Text style={ss.spotName} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7}>{overall.favSpot![0]}</Text>
                <Text style={ss.spotLabel}>{overall.favSpot![1]} {overall.favSpot![1] === 1 ? 'climb' : 'climbs'} here</Text>
              </View>
            </StatSection>
          )}</Reveal>
        )}
      </ScrollView>

      {/* ── Grade breakdown modals ── */}
      <GradeBreakdownModal
        visible={selectedType !== null}
        title={CLIMB_TYPES.find(t => t.id === selectedType)?.label ?? selectedType ?? ''}
        filteredClimbs={selectedType ? inRange.list.filter(c => c.type === selectedType) : []}
        accentColor={CLIMB_TYPES.find(t => t.id === selectedType)?.color ?? colors.accent}
        onClose={() => setSelectedType(null)}
      />
      <GradeBreakdownModal
        visible={selectedStyle !== null}
        title={CLIMB_STYLES.find(s => s.id === selectedStyle)?.label ?? selectedStyle ?? ''}
        filteredClimbs={selectedStyle ? inRange.list.filter(c => c.styles.includes(selectedStyle as any)) : []}
        accentColor={colors.accentBlue}
        onClose={() => setSelectedStyle(null)}
      />
    </View>
  );
}

// Faint holds behind the favourite spot: x (share of width), y, scale, turn
const SPOT_HOLDS = [[0.62, 4, 1.5, 10], [0.86, 18, 1.1, -20], [0.74, 72, 1.9, 24], [0.5, 86, 1, -8], [0.95, 84, 1.3, 40]] as const;

const ss = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: SPACING.lg },

  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm, marginBottom: SPACING.md, minHeight: 26 },
  cardTitle: { fontSize: 20, fontFamily: FONTS.family.bold, letterSpacing: -0.3, flexShrink: 1 },
  small: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  empty: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, textAlign: 'center', paddingVertical: SPACING.xl },

  range: { flexDirection: 'row', alignSelf: 'center', borderRadius: 999, padding: 3, marginBottom: SPACING.lg },
  rangeBtn: { paddingHorizontal: SPACING.xl, paddingVertical: 8, borderRadius: 999 },
  rangeText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },

  totals: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACING.sm },
  total: { flex: 1, alignItems: 'center', gap: 2 },
  totalDivider: { width: 1, height: 40 },
  totalNum: { fontSize: 28, letterSpacing: -0.3, fontFamily: FONTS.family.bold },

  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.lg },
  tile: { flex: 1, borderRadius: 12, padding: SPACING.md, gap: 2 },
  tileHalf: { flexBasis: '45%' },
  tileNum: { fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.bold, letterSpacing: -0.3 },

  spot: { borderRadius: 16, padding: SPACING.lg, minHeight: 132, justifyContent: 'flex-end', gap: 4, overflow: 'hidden' },
  // Pinned to the bottom, so the cut-off holds meet the edge when a long name makes the block taller
  spotHolds: { position: 'absolute', left: 0, bottom: 0 },
  spotTop: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  spotLabel: { color: '#fff', fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.medium },
  spotName: { color: '#fff', fontSize: FONTS.sizes.xl, fontFamily: FONTS.family.bold, letterSpacing: -0.3, maxWidth: '80%' },

  // Grade breakdown modal
  modalContainer: { flex: 1 },
  modalHeader: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.md, alignItems: 'center' },
  modalClose: {
    alignSelf: 'flex-end', width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  modalTitle: { fontSize: FONTS.sizes.xxl, fontFamily: FONTS.family.bold, marginTop: SPACING.sm },
  modalSubtitle: { fontSize: FONTS.sizes.sm, marginTop: SPACING.xs },
  modalScroll: { paddingHorizontal: SPACING.lg, paddingBottom: SPACING.xxl },
  modalSectionLabel: { fontSize: FONTS.sizes.xs, letterSpacing: 1.5, fontFamily: FONTS.family.semibold, marginBottom: SPACING.lg, marginTop: SPACING.md },
  modalEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  modalEmptyText: { fontSize: FONTS.sizes.md },
  gradeRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, marginBottom: SPACING.md },
  gradeLabel: { fontSize: FONTS.sizes.sm, width: 52 },
  gradeBarWrap: { flex: 1 },
  gradeTrack: { height: 8, borderRadius: 4, overflow: 'hidden', position: 'relative' },
  gradeFill: { position: 'absolute', left: 0, top: 0, height: '100%', borderRadius: 4 },
  gradeSendFill: { position: 'absolute', left: 0, top: 0, height: '100%', borderRadius: 4 },
  gradeCount: { fontSize: FONTS.sizes.xs, width: 20, textAlign: 'right' },
  gradeSends: { fontSize: FONTS.sizes.xs, width: 32, textAlign: 'right' },
  gradeLegend: { flexDirection: 'row', gap: SPACING.lg, marginTop: SPACING.xl },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: FONTS.sizes.xs },
});
