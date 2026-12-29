import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Polyline, Stop, Text as SvgText } from 'react-native-svg';
import { FONTS, SPACING } from '../../utils/theme';
import { scoreToGradeLabel } from '../../utils/gradeUtils';
import ChartRangeToggle, { ChartRange, DEFAULT_CHART_RANGE, filterByRange, rangeDateLabel } from '../ChartRangeToggle';

const H = 136;
const PAD = { top: 10, bottom: 24, left: 34, right: 8 };

// Average of each session's 3 hardest sends, over time
export default function TrendChart({ points: all, system, width, colors }: {
  points: { key: string; date: string; val: number }[]; system: string; width: number; colors: any;
}) {
  const [range, setRange] = useState<ChartRange>(DEFAULT_CHART_RANGE);
  const points = filterByRange(all, range);
  const vals = points.map(p => p.val);
  // A flat line (every session the same grade) gets about a grade of headroom
  // each way, so the axis reads e.g. 5.11a / 5.11b / 5.11c, not 5.11b three times.
  const pad = Math.max(...vals) === Math.min(...vals) ? 10 : 0;
  const min = Math.min(...vals) - pad;
  const span = Math.max(...vals) + pad - min;
  const innerW = width - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (i / (points.length - 1)) * innerW;
  const y = (v: number) => PAD.top + innerH - ((v - min) / span) * innerH;
  const line = points.map((p, i) => `${x(i)},${y(p.val)}`);
  const bottom = PAD.top + innerH;

  return (
    <View style={{ marginTop: SPACING.xl }}>
      <Text style={[styles.title, { color: colors.textPrimary }]}>Top 3 sends avg</Text>
      <ChartRangeToggle value={range} onChange={setRange} colors={colors} />
      {points.length < 2 ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Not enough sessions in this range</Text>
        </View>
      ) : (
        <Svg width={width} height={H}>
          <Defs>
            <LinearGradient id="area" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.accent} stopOpacity={0.45} />
              <Stop offset="1" stopColor={colors.accent} stopOpacity={0.02} />
            </LinearGradient>
          </Defs>
          {[0, 0.5, 1].map(t => (
            <React.Fragment key={t}>
              <Line x1={PAD.left} y1={bottom - t * innerH} x2={width - PAD.right} y2={bottom - t * innerH} stroke={colors.border} strokeWidth={1} strokeDasharray="3,4" />
              <SvgText x={PAD.left - 5} y={bottom - t * innerH + 4} fontSize={10} fill={colors.textSecondary} textAnchor="end" fontFamily={FONTS.family.medium}>
                {scoreToGradeLabel(min + t * span, system)}
              </SvgText>
            </React.Fragment>
          ))}
          <Path d={`M${x(0)},${bottom}L${line.join('L')}L${x(points.length - 1)},${bottom}Z`} fill="url(#area)" />
          <Polyline points={line.join(' ')} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => {
            const last = i === points.length - 1;
            return <Circle key={p.key} cx={x(i)} cy={y(p.val)} r={last ? 5 : 3} fill={colors.accent} stroke={last ? colors.bgCard : 'none'} strokeWidth={2} />;
          })}
          <SvgText x={x(0)} y={H - 4} fontSize={10} fill={colors.textSecondary} textAnchor="middle" fontFamily={FONTS.family.regular}>{rangeDateLabel(points[0].date, range)}</SvgText>
          <SvgText x={x(points.length - 1)} y={H - 4} fontSize={10} fill={colors.textSecondary} textAnchor="end" fontFamily={FONTS.family.regular}>{rangeDateLabel(points[points.length - 1].date, range)}</SvgText>
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.bold, marginBottom: SPACING.sm },
  empty: { height: H, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
});
