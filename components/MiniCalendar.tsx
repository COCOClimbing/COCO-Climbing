import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  SafeAreaView, Modal, Dimensions, PanResponder, Animated, FlatList, Platform
} from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { endsNextDay } from '../utils/sessionTimes';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from './BottomTabBar';
import { FONTS, SPACING } from '../utils/theme';
import {
  format, startOfMonth, endOfMonth, eachDayOfInterval, startOfWeek, addWeeks,
  getDay, addMonths, subMonths, isToday, differenceInCalendarMonths, parseISO
} from 'date-fns';
import { STREAK_COLOR } from './StreakBadge';

const SCREEN_W = Dimensions.get('window').width;
const H_PAD = SPACING.md * 2;
const CELL_W = Math.floor((SCREEN_W - H_PAD) / 7);
const DAY_SIZE = 36;

interface Props {
  visible: boolean;
  onClose: () => void;
  activeDates: string[];
  // Optional: each date's climbing-type colours. A day gets one ring per type
  // (nested); days without an entry fall back to a single accent ring.
  dateTypeColors?: Record<string, string[]>;
  onSelectDate: (date: string) => void;
  selectedDate?: string;
  mode: 'view' | 'pick';
  // Render in place (e.g. as a tab) as a vertically scrolling list of months
  // instead of as a modal sheet that swipes between months.
  inline?: boolean;
  // Mondays (yyyy-MM-dd) of weeks that are part of a 2+ week streak; each
  // gets a band across its row, and back-to-back weeks join into one stripe.
  streakWeeks?: Set<string>;
  // Pick mode only: start/end time rows under the calendar. Leave `end` out
  // for a session that's still going — only its start can be changed.
  times?: SessionTimes;
}

export interface SessionTimes {
  start: Date;
  end?: Date;
  // Latest allowed start (now, for a session that's still going)
  maxStart?: Date;
  onChange: (start: Date, end?: Date) => void;
}

// Weeks start on Monday to match streak weeks (Monday–Sunday)
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS_PER_PAGE = 12;

// Day cells for one month, one row per Monday–Sunday week. Shared by the
// modal and the scrolling list.
function MonthGrid({ month, activeDates, dateTypeColors, selectedDate, onPressDay, streakWeeks }: {
  month: Date; activeDates: string[]; dateTypeColors?: Record<string, string[]>; selectedDate?: string; onPressDay: (iso: string) => void;
  streakWeeks?: Set<string>;
}) {
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) });
  const startPad = (getDay(startOfMonth(month)) + 6) % 7; // Monday = 0
  const cells: (Date | null)[] = [...Array(startPad).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, r) => cells.slice(r * 7, r * 7 + 7));
  const banded = (wk: Date) => !!streakWeeks?.has(format(wk, 'yyyy-MM-dd'));
  // Columns holding this month's days: the first and last rows are partial
  const span = (row: (Date | null)[]) => {
    const first = row.findIndex(Boolean);
    let last = row.length - 1;
    while (!row[last]) last--;
    return [first, last] as const;
  };
  return (
    <>
      {rows.map((row, r) => {
        const monday = startOfWeek(row.find(Boolean)!, { weekStartsOn: 1 });
        const band = banded(monday);
        const [first, last] = span(row);
        // Join the band to the rows above/below when those weeks are banded
        // too; a corner squares off only where the neighbouring band covers it
        const up = band && r > 0 && banded(addWeeks(monday, -1)) ? span(rows[r - 1]) : null;
        const down = band && r < rows.length - 1 && banded(addWeeks(monday, 1)) ? span(rows[r + 1]) : null;
        const radius = CELL_W / 2;
        return (
          <View key={format(monday, 'yyyy-MM-dd')} style={styles.weekRow}>
            {/* Band behind this month's days only, not the blank cells */}
            {band && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute', top: 0, bottom: 0,
                  left: first * CELL_W, width: (last - first + 1) * CELL_W,
                  backgroundColor: STREAK_COLOR + '33',
                  borderTopLeftRadius: up && up[0] <= first ? 0 : radius,
                  borderTopRightRadius: up && up[1] >= last ? 0 : radius,
                  borderBottomLeftRadius: down && down[0] <= first ? 0 : radius,
                  borderBottomRightRadius: down && down[1] >= last ? 0 : radius,
                }}
              />
            )}
            {row.map((day, i) => day
              ? <DayCell key={i} day={day} activeDates={activeDates} dateTypeColors={dateTypeColors} selectedDate={selectedDate} onPressDay={onPressDay} />
              : <View key={i} style={styles.cell} />)}
          </View>
        );
      })}
    </>
  );
}

function DayCell({ day, activeDates, dateTypeColors, selectedDate, onPressDay }: {
  day: Date; activeDates: string[]; dateTypeColors?: Record<string, string[]>; selectedDate?: string; onPressDay: (iso: string) => void;
}) {
  const { colors } = useTheme();
  const iso = format(day, 'yyyy-MM-dd');
  const hasClimbs = activeDates.includes(iso);
  const isSelected = selectedDate === iso;
  const today = isToday(day);
  const ringColors = hasClimbs ? (dateTypeColors?.[iso]?.length ? dateTypeColors[iso] : [colors.accent]) : [];
  const mainColor = ringColors[0] ?? colors.accent;
  // Extra types get extra rings outside the first, spaced tighter past three so they fit the cell
  const extraRings = ringColors.slice(1);
  const ringStep = extraRings.length > 2 ? 3 : 4;
  return (
    <TouchableOpacity style={styles.cell} onPress={() => onPressDay(iso)} activeOpacity={0.7}>
      {extraRings.map((c, i) => {
        const size = DAY_SIZE + ringStep * 2 * (i + 1);
        return (
          <View
            key={i}
            pointerEvents="none"
            style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 2.25, borderColor: c }}
          />
        );
      })}
      <View style={[
        styles.dayCircle,
        hasClimbs && !today && { borderWidth: 2.25, borderColor: mainColor },
        isSelected && !today && { backgroundColor: colors.accentSoft, borderWidth: 2.25, borderColor: colors.accent },
        today && { backgroundColor: colors.accent },
      ]}>
        <Text style={[styles.dayNum, {
          color: today ? '#000' : hasClimbs ? mainColor : isSelected ? colors.accent : colors.textPrimary,
          fontFamily: FONTS.family.bold,
          fontSize: isSelected && !today ? FONTS.sizes.md * 1.05 : FONTS.sizes.md,
        }]}>
          {format(day, 'd')}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

// Chronological, like the iOS Calendar: the current month sits at the bottom
// and scrolling up goes into the past. Starts far enough back to cover the
// oldest session and loads another year whenever you reach the top. The list
// is inverted, so item 0 (this month) renders at the bottom and "end reached"
// fires at the top.
function ScrollingMonths({ activeDates, dateTypeColors, selectedDate, onSelectDate, streakWeeks }: {
  activeDates: string[]; dateTypeColors?: Record<string, string[]>; selectedDate?: string; onSelectDate: (date: string) => void;
  streakWeeks?: Set<string>;
}) {
  const { colors } = useTheme();
  const tabBarSpace = useTabBarSpace();
  const oldest = activeDates.reduce<string | null>((min, d) => (min === null || d < min ? d : min), null);
  const monthsToOldest = oldest ? differenceInCalendarMonths(new Date(), parseISO(oldest)) + 1 : 0;
  const [monthCount, setMonthCount] = useState(Math.max(MONTHS_PER_PAGE, monthsToOldest));
  const offsets = Array.from({ length: monthCount }, (_, i) => i);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={[styles.row, styles.stickyDays, { borderBottomColor: colors.border }]}>
        {DAYS.map((d, i) => (
          <View key={i} style={styles.dayHeaderCell}>
            <Text style={[styles.dayHeader, { color: colors.textMuted, fontFamily: FONTS.family.medium }]}>{d}</Text>
          </View>
        ))}
      </View>
      <FlatList
        data={offsets}
        keyExtractor={i => String(i)}
        inverted
        // Inverted, so paddingTop is the visual bottom — room for the tab bar.
        contentContainerStyle={{ paddingTop: tabBarSpace }}
        showsVerticalScrollIndicator={false}
        onEndReached={() => setMonthCount(c => c + MONTHS_PER_PAGE)}
        onEndReachedThreshold={1}
        initialNumToRender={3}
        renderItem={({ item }) => {
          const month = subMonths(startOfMonth(new Date()), item);
          return (
            <View style={styles.monthBlock}>
              <Text style={[styles.listMonthName, { color: colors.textPrimary, fontFamily: FONTS.family.heavy }]}>
                {format(month, 'MMMM')}
                <Text style={[styles.listYearName, { color: colors.textMuted, fontFamily: FONTS.family.regular }]}>
                  {'  '}{format(month, 'yyyy')}
                </Text>
              </Text>
              <View style={styles.listGrid}>
                <MonthGrid month={month} activeDates={activeDates} dateTypeColors={dateTypeColors} selectedDate={selectedDate} onPressDay={onSelectDate} streakWeeks={streakWeeks} />
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

export default function MiniCalendar({ visible, onClose, activeDates, dateTypeColors, onSelectDate, selectedDate, mode, inline = false, streakWeeks, times }: Props) {
  if (inline) {
    return <ScrollingMonths activeDates={activeDates} dateTypeColors={dateTypeColors} selectedDate={selectedDate} onSelectDate={onSelectDate} streakWeeks={streakWeeks} />;
  }
  return (
    <ModalCalendar
      visible={visible} onClose={onClose} activeDates={activeDates}
      onSelectDate={onSelectDate} selectedDate={selectedDate} mode={mode} times={times}
    />
  );
}

// One "Start" / "End" row with the system time picker
function TimeRow({ label, value, onChange, maximumDate, note }: {
  label: string; value: Date; onChange: (d: Date) => void; maximumDate?: Date; note?: string;
}) {
  const { colors, mode } = useTheme();
  function onPicked(e: { type: string }, d?: Date) {
    if (e.type === 'set' && d) onChange(d);
  }
  return (
    <View style={styles.timeRow}>
      <Text style={[styles.timeLabel, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]}>{label}</Text>
      <View style={styles.timeRight}>
        {note ? <Text style={[styles.timeNote, { color: colors.textMuted, fontFamily: FONTS.family.medium }]}>{note}</Text> : null}
        {Platform.OS === 'ios' ? (
          <DateTimePicker
            value={value}
            mode="time"
            display="compact"
            maximumDate={maximumDate}
            onChange={onPicked}
            themeVariant={mode === 'dark' ? 'dark' : 'light'}
            accentColor={colors.accent}
          />
        ) : (
          <TouchableOpacity
            onPress={() => DateTimePickerAndroid.open({ value, mode: 'time', maximumDate, onChange: onPicked })}
            style={[styles.timePill, { backgroundColor: colors.bgElevated }]}
          >
            <Text style={[styles.timePillTxt, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]}>{format(value, 'h:mm a')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

function TimesSection({ times }: { times: SessionTimes }) {
  const { colors } = useTheme();
  // Local copy so the pickers move straight away; each change saves through onChange
  const [start, setStart] = useState(times.start);
  const [end, setEnd] = useState(times.end);
  useEffect(() => { setStart(times.start); setEnd(times.end); }, [times.start.getTime(), times.end?.getTime()]);

  // The iOS wheel reports every tick, so save once it settles (or when the sheet closes)
  const pending = useRef<{ start: Date; end?: Date } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(times.onChange);
  onChangeRef.current = times.onChange;
  function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    pending.current = null;
    if (p) onChangeRef.current(p.start, p.end);
  }
  useEffect(() => flush, []);
  function queue(s: Date, e?: Date) {
    pending.current = { start: s, end: e };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  }

  function changeStart(d: Date) {
    const next = times.maxStart && d > times.maxStart ? times.maxStart : d;
    setStart(next);
    queue(next, end);
  }
  function changeEnd(d: Date) {
    setEnd(d);
    queue(start, d);
  }
  return (
    <View style={[styles.timesBox, { borderTopColor: colors.border }]}>
      <TimeRow label="Start" value={start} onChange={changeStart} maximumDate={times.maxStart} />
      {end ? (
        <TimeRow label="End" value={end} onChange={changeEnd} note={endsNextDay(start, end) ? 'Next day' : undefined} />
      ) : (
        <View style={styles.timeRow}>
          <Text style={[styles.timeLabel, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]}>End</Text>
          <Text style={[styles.timeNote, { color: colors.textMuted, fontFamily: FONTS.family.medium }]}>In progress</Text>
        </View>
      )}
    </View>
  );
}

function ModalCalendar({ visible, onClose, activeDates, onSelectDate, selectedDate, times }: Props) {
  const { colors } = useTheme();
  const [month, setMonth] = useState(new Date());
  // The highlighted day: starts on the date being edited, moves to whatever is tapped
  const [picked, setPicked] = useState(selectedDate);
  // Open on the month of the date being edited
  useEffect(() => {
    if (visible) {
      setMonth(selectedDate ? parseISO(selectedDate) : new Date());
      setPicked(selectedDate);
    }
  }, [visible]);
  const slideAnim = useRef(new Animated.Value(0)).current;
  const animating = useRef(false);

  function changeMonth(direction: 1 | -1) {
    if (animating.current) return;
    animating.current = true;
    Animated.timing(slideAnim, {
      toValue: direction * -SCREEN_W,
      duration: 80,
      useNativeDriver: true,
    }).start(() => {
      setMonth(m => direction === 1 ? addMonths(m, 1) : subMonths(m, 1));
      slideAnim.setValue(direction * SCREEN_W);
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 80,
        useNativeDriver: true,
      }).start(() => { animating.current = false; });
    });
  }

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 30 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_, g) => {
        if (g.dx < -30) changeMonth(1);
        else if (g.dx > 30) changeMonth(-1);
      },
    })
  ).current;

  // Tapping a day picks it and highlights it; the sheet stays open until Done
  function handleDay(iso: string) {
    if (iso === picked) return;
    setPicked(iso);
    onSelectDate(iso);
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.navBtn}>
            <Text style={[styles.navArrow, { color: colors.textSecondary }]}>‹</Text>
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={[styles.monthName, { color: colors.textPrimary, fontFamily: FONTS.family.heavy }]}>
              {format(month, 'MMMM')}
            </Text>
            <Text style={[styles.yearName, { color: colors.textMuted, fontFamily: FONTS.family.regular }]}>
              {format(month, 'yyyy')}
            </Text>
          </View>
          <TouchableOpacity onPress={() => changeMonth(1)} style={styles.navBtn}>
            <Text style={[styles.navArrow, { color: colors.textSecondary }]}>›</Text>
          </TouchableOpacity>
        </View>

        {/* Day headers */}
        <View style={styles.row}>
          {DAYS.map((d, i) => (
            <View key={i} style={[styles.cell]}>
              <Text style={[styles.dayHeader, { color: colors.textMuted, fontFamily: FONTS.family.medium }]}>{d}</Text>
            </View>
          ))}
        </View>

        {/* Grid — swipe left/right to change month */}
        <Animated.View style={[styles.grid, { transform: [{ translateX: slideAnim }] }]} {...panResponder.panHandlers}>
          <MonthGrid month={month} activeDates={activeDates} selectedDate={picked} onPressDay={handleDay} />
        </Animated.View>

        {times && <TimesSection times={times} />}

        {/* Footer */}
        <View style={[styles.footer, { borderTopColor: colors.border }]}>
          <TouchableOpacity onPress={() => setMonth(new Date())} style={styles.todayBtn}>
            <Text style={[styles.todayTxt, { color: colors.accent, fontFamily: FONTS.family.semibold }]}>Today</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onClose} style={[styles.doneBtn, { backgroundColor: colors.accent }]}>
            <Text style={[styles.doneTxt, { fontFamily: FONTS.family.semibold }]}>Done</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg, paddingVertical: SPACING.lg, borderBottomWidth: 1,
  },
  navBtn: { width: 44, alignItems: 'center', padding: SPACING.sm },
  navArrow: { fontSize: 32, lineHeight: 36 },
  headerCenter: { alignItems: 'center' },
  monthName: { fontSize: 28, letterSpacing: -0.5 },
  yearName: { fontSize: FONTS.sizes.md, marginTop: 2 },
  row: { flexDirection: 'row', paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  grid: { paddingHorizontal: SPACING.md, flex: 1 },
  weekRow: { flexDirection: 'row' },
  cell: { width: CELL_W, height: CELL_W, alignItems: 'center', justifyContent: 'center' },
  dayHeader: { fontSize: FONTS.sizes.sm },
  dayCircle: { width: DAY_SIZE, height: DAY_SIZE, borderRadius: DAY_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  dayNum: { fontSize: FONTS.sizes.md },
  footer: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    padding: SPACING.xl, borderTopWidth: 1,
  },
  todayBtn: { padding: SPACING.md },
  todayTxt: { fontSize: FONTS.sizes.md },
  doneBtn: { paddingHorizontal: SPACING.xl, paddingVertical: SPACING.md, borderRadius: 10 },
  doneTxt: { color: '#000', fontSize: FONTS.sizes.md },
  timesBox: { borderTopWidth: 1, paddingHorizontal: SPACING.xl, paddingVertical: SPACING.sm },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  timeLabel: { fontSize: FONTS.sizes.md },
  timeRight: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  timeNote: { fontSize: FONTS.sizes.sm },
  timePill: { paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, borderRadius: 8 },
  timePillTxt: { fontSize: FONTS.sizes.md },
  stickyDays: { alignItems: 'center', borderBottomWidth: 1 },
  dayHeaderCell: { width: CELL_W, alignItems: 'center' },
  monthBlock: { paddingTop: SPACING.lg, paddingBottom: SPACING.sm },
  listMonthName: { fontSize: FONTS.sizes.xl, paddingHorizontal: SPACING.lg, marginBottom: SPACING.sm },
  listYearName: { fontSize: FONTS.sizes.md },
  listGrid: { paddingHorizontal: SPACING.md },
});
