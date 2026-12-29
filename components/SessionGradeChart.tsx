import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Polyline, Circle, Text as SvgText, Line } from 'react-native-svg';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING, CLIMB_TYPES } from '../utils/theme';
import { SessionGraph, sessionGraphs } from '../utils/sessionGraph';

type GraphClimbs = Parameters<typeof sessionGraphs>[0];

const CHART_H = 132;
const PAD_X = 16;       // keeps the first/last dots off the edges
const PAD_TOP = 22;     // room for the grade labels above the dots
const PAD_BOTTOM = 20;  // the lowest dot sits above the baseline, with room for a label under it

// A session's climbs in order, each at its grade: filled dots are sends,
// open circles attempts, with the area under the line shaded. One graph per
// discipline (boulder vs rope) since their grades don't share a ladder.
// Renders nothing when no climb has a grade it can place. Shown in an opened
// session, from the Sessions tab or the Activity feed. background is what it
// sits on (the card by default; the feed's session screen is the page), so
// open circles are hollow against it.
// listOrder: the session's climbs were rearranged, so the graph follows the list.
// typeColors: draw in the climb types' colors with bold titles, like the Stats page.
export default function SessionGradeChart({ climbs, background, listOrder, typeColors }: { climbs: GraphClimbs; background?: string; listOrder?: boolean; typeColors?: boolean }) {
  const graphs = useMemo(() => sessionGraphs(climbs, { listOrder }), [climbs, listOrder]);
  if (graphs.length === 0) return null;
  return (
    <View>
      {graphs.map(g => <GraphBlock key={g.discipline} graph={g} showTitle={graphs.length > 1} background={background} typeColors={typeColors} />)}
    </View>
  );
}

// A single-style session's type, climb count, hardest and length are already
// in the stats above, so its graph has no header. Mixed sessions get a title
// and their own Total/Max per graph.
function GraphBlock({ graph, showTitle, background, typeColors }: { graph: SessionGraph; showTitle: boolean; background?: string; typeColors?: boolean }) {
  const { colors } = useTheme();
  const colorOf = (type: string) => (typeColors && CLIMB_TYPES.find(t => t.id === type)?.color) || colors.accent;
  // Types mixed on one graph: each dot has its own color, so the key stays neutral
  const mixed = new Set(graph.points.map(p => colorOf(p.type))).size > 1;
  const keyColor = mixed ? colors.textSecondary : colorOf(graph.points[0].type);
  const [width, setWidth] = useState(0);

  const stats = [
    { label: 'Total', value: String(graph.total) },
    { label: 'Max', value: graph.hardest?.grade ?? '—' },
  ];

  return (
    <View style={[styles.block, { borderTopColor: colors.border }]}>
      {showTitle && (
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.textPrimary }, typeColors && styles.titleBold]} numberOfLines={1}>{graph.label}</Text>
          {stats.map(st => (
            <View key={st.label} style={styles.stat}>
              <Text style={[styles.num, { color: colors.textPrimary }]}>{st.value}</Text>
              <Text style={[styles.lbl, { color: colors.textSecondary }]}>{st.label}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={{ height: CHART_H }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && <Plot graph={graph} width={width} colors={colors} background={background ?? colors.bgCard} colorOf={colorOf} lineColor={keyColor} labelColor={typeColors ? colors.textPrimary : colors.accent} />}
      </View>
      <View style={styles.footer}>
        <View style={styles.legend}>
          <View style={[styles.legendDot, { backgroundColor: keyColor, borderColor: keyColor }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>Send</Text>
          <View style={[styles.legendDot, { borderColor: keyColor, marginLeft: SPACING.sm }]} />
          <Text style={[styles.legendText, { color: colors.textSecondary }]}>Attempt</Text>
        </View>
        {graph.unplaced > 0 && (
          <Text style={[styles.legendText, { color: colors.textMuted }]}>
            Custom grades hidden
          </Text>
        )}
      </View>
    </View>
  );
}

function Plot({ graph, width, colors, background, colorOf, lineColor, labelColor }: {
  graph: SessionGraph; width: number; colors: any; background: string;
  colorOf: (type: string) => string; lineColor: string; labelColor: string;
}) {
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
      <Path d={area} fill={lineColor} fillOpacity={0.16} />
      <Line x1={0} y1={CHART_H - 0.5} x2={width} y2={CHART_H - 0.5} stroke={colors.border} strokeWidth={1} />
      {n > 1 && (
        <Polyline
          points={xy.map(q => `${q.x},${q.y}`).join(' ')}
          fill="none" stroke={lineColor} strokeOpacity={0.5} strokeWidth={1.5} strokeLinejoin="round"
        />
      )}
      {xy.map((q, i) => (
        <Circle
          key={i} cx={q.x} cy={q.y} r={r}
          fill={q.p.sent ? colorOf(q.p.type) : background}
          stroke={colorOf(q.p.type)} strokeWidth={1.5}
        />
      ))}
      {labels.map((q, i) => (
        <SvgText
          key={i}
          x={q.x < 24 ? Math.max(q.x - r, 0) : q.x > width - 24 ? Math.min(q.x + r, width) : q.x}
          y={q.below ? q.y + r + 11 : q.y - r - 5}
          textAnchor={q.x < 24 ? 'start' : q.x > width - 24 ? 'end' : 'middle'}
          fontSize={11} fontFamily={FONTS.family.semibold} fill={labelColor}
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
  titleBold: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.heavy, letterSpacing: -0.5, paddingTop: 0 },
  stat: { minWidth: 52, alignItems: 'center', marginLeft: SPACING.sm },
  num: { fontSize: 18, fontFamily: FONTS.family.bold, letterSpacing: -0.3 },
  lbl: { fontSize: 12, fontFamily: FONTS.family.regular },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: SPACING.sm },
  legend: { flexDirection: 'row', alignItems: 'center' },
  legendDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, marginRight: 4 },
  legendText: { fontSize: 12, fontFamily: FONTS.family.regular },
});
