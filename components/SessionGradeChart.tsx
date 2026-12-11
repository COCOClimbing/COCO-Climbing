import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Polyline, Circle, Text as SvgText, Line } from 'react-native-svg';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING } from '../utils/theme';
import { DaySession } from '../utils/sessionHelpers';
import { SessionGraph, sessionGraphs, sessionMinutes } from '../utils/sessionGraph';

const CHART_H = 132;
const PAD_X = 16;       // keeps the first/last dots off the edges
const PAD_TOP = 22;     // room for the grade labels above the dots
const PAD_BOTTOM = 20;  // the lowest dot sits above the baseline, with room for a label under it

// A session's climbs in order, each at its grade: filled dots are sends,
// open circles attempts, with the area under the line shaded. One graph per
// discipline (boulder vs rope) since their grades don't share a ladder.
// Renders nothing when no climb has a grade it can place.
export default function SessionGradeChart({ day }: { day: DaySession }) {
  const graphs = useMemo(() => sessionGraphs(day.climbs), [day.climbs]);
  const minutes = sessionMinutes(day.startedAt, day.endedAt, day.lastClimbAt, day.climbs);
  if (graphs.length === 0) return null;
  return (
    <View>
      {graphs.map((g, i) => (
        <GraphBlock key={g.discipline} graph={g} minutes={i === 0 ? minutes : null} showTitle={graphs.length > 1} />
      ))}
    </View>
  );
}

// A single-style session's type, climb count and hardest are already in the
// stats above, so its graph only adds the session length. Mixed sessions get
// a title and their own Total/Max per graph.
function GraphBlock({ graph, minutes, showTitle }: { graph: SessionGraph; minutes: number | null; showTitle: boolean }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);

  const stats = [
    ...(minutes != null ? [{ label: 'Min', value: String(minutes) }] : []),
    { label: 'Total', value: String(graph.total) },
    { label: 'Max', value: graph.hardest?.grade ?? '—' },
  ];

  return (
    <View style={[styles.block, { borderTopColor: colors.border }]}>
      {showTitle ? (
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>{graph.label}</Text>
          {stats.map(st => (
            <View key={st.label} style={styles.stat}>
              <Text style={[styles.num, { color: colors.textPrimary }]}>{st.value}</Text>
              <Text style={[styles.lbl, { color: colors.textSecondary }]}>{st.label}</Text>
            </View>
          ))}
        </View>
      ) : minutes != null ? (
        // Laid out like the Sends / Flashes / Attempts / Send rate row above
        // (four equal columns split by 1px dividers) so it sits under Sends.
        <View style={[styles.header, styles.quarters]}>
          <View style={styles.quarter}>
            <Text style={[styles.num, { color: colors.textPrimary }]}>{minutes}</Text>
            <Text style={[styles.lbl, { color: colors.textSecondary }]}>Min</Text>
          </View>
          {[0, 1, 2].map(i => (
            <React.Fragment key={i}><View style={styles.dividerGap} /><View style={styles.quarter} /></React.Fragment>
          ))}
        </View>
      ) : null}
      <View style={{ height: CHART_H }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && <Plot graph={graph} width={width} colors={colors} />}
      </View>
      <View style={styles.footer}>
        <View style={styles.legend}>
          <View style={[styles.legendDot, { backgroundColor: colors.accent, borderColor: colors.accent }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>Send</Text>
          <View style={[styles.legendDot, { borderColor: colors.accent, marginLeft: SPACING.sm }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>Attempt</Text>
        </View>
        {graph.unplaced > 0 && (
          <Text style={[styles.legendText, { color: colors.textMuted }]}>
            {graph.unplaced} custom-grade {graph.unplaced === 1 ? 'climb' : 'climbs'} not shown
          </Text>
        )}
      </View>
    </View>
  );
}

function Plot({ graph, width, colors }: { graph: SessionGraph; width: number; colors: any }) {
  const { points } = graph;
  const n = points.length;
  const scores = points.map(p => p.score);
  let lo = Math.min(...scores);
  let hi = Math.max(...scores);
  // All one grade: float the line mid-chart instead of pinning it to an edge.
  if (hi === lo) { lo -= 10; hi += 10; }
  const plotBottom = CHART_H - PAD_BOTTOM;
  const y = (s: number) => PAD_TOP + (1 - (s - lo) / (hi - lo)) * (plotBottom - PAD_TOP);
  const x = (i: number) => (n === 1 ? width / 2 : PAD_X + (i * (width - 2 * PAD_X)) / (n - 1));
  const xy = points.map((p, i) => ({ x: x(i), y: y(p.score), p }));

  // Smaller dots when they'd crowd each other on long sessions.
  const gap = n > 1 ? (width - 2 * PAD_X) / (n - 1) : width;
  const r = Math.max(2, Math.min(4.5, gap / 3));

  const area = `M0,${CHART_H} ${xy.map(q => `L${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')} L${width},${CHART_H} Z`;

  // Label the first climb and the peak (the latest on a tie, like the
  // session's top-out). Skip the first when it's the same grade or the two
  // labels would collide.
  const peak = xy.reduce((best, q) => (q.p.score >= best.p.score ? q : best), xy[0]);
  const labels: { x: number; y: number; p: typeof points[number]; below?: boolean }[] = [peak];
  const first = xy[0];
  if (first !== peak && first.p.grade !== peak.p.grade
    && (Math.abs(first.x - peak.x) > 28 || Math.abs(first.y - peak.y) > 14)) {
    // Under the dot when the next climb is higher and close enough to run into the text.
    labels.unshift({ ...first, below: xy[1].y < first.y && gap < 28 });
  }

  return (
    <Svg width={width} height={CHART_H}>
      <Path d={area} fill={colors.accent} fillOpacity={0.16} />
      <Line x1={0} y1={CHART_H - 0.5} x2={width} y2={CHART_H - 0.5} stroke={colors.border} strokeWidth={1} />
      {n > 1 && (
        <Polyline
          points={xy.map(q => `${q.x},${q.y}`).join(' ')}
          fill="none" stroke={colors.accent} strokeOpacity={0.5} strokeWidth={1.5} strokeLinejoin="round"
        />
      )}
      {xy.map((q, i) => (
        <Circle
          key={i} cx={q.x} cy={q.y} r={r}
          fill={q.p.sent ? colors.accent : colors.bgCard}
          stroke={colors.accent} strokeWidth={1.5}
        />
      ))}
      {labels.map((q, i) => (
        <SvgText
          key={i}
          x={q.x < 24 ? Math.max(q.x - r, 0) : q.x > width - 24 ? Math.min(q.x + r, width) : q.x}
          y={q.below ? q.y + r + 11 : q.y - r - 5}
          textAnchor={q.x < 24 ? 'start' : q.x > width - 24 ? 'end' : 'middle'}
          fontSize={11} fontFamily={FONTS.family.semibold} fill={colors.accent}
        >
          {q.p.grade}
        </SvgText>
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  block: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: SPACING.md, paddingBottom: SPACING.sm },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: SPACING.xs },
  title: { flex: 1, fontSize: 16, fontFamily: FONTS.family.semibold, paddingTop: 2 },
  stat: { minWidth: 52, alignItems: 'center', marginLeft: SPACING.sm },
  quarters: { flexDirection: 'row' },
  quarter: { flex: 1, alignItems: 'center' },
  dividerGap: { width: 1 },
  num: { fontSize: 18, fontFamily: FONTS.family.bold, letterSpacing: -0.3 },
  lbl: { fontSize: 12, fontFamily: FONTS.family.regular },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: SPACING.sm },
  legend: { flexDirection: 'row', alignItems: 'center' },
  legendDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, marginRight: 4 },
  legendText: { fontSize: 12, fontFamily: FONTS.family.regular },
});
