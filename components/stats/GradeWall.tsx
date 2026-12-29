import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONTS, SPACING } from '../../utils/theme';
import { WallRow } from '../../utils/statsView';
import { useGrow } from './motion';

const ROWS_SHOWN = 8;

// One bar per grade, all on the same scale: length is climbs logged and the
// solid part is sends, so rows can be compared with each other. `color` is the
// climb type's own colour, as everywhere else in the app.
function GradeBar({ row, max, index, run, color, colors }: { row: WallRow; max: number; index: number; run: boolean; color: string; colors: any }) {
  const v = useGrow(run, { duration: 600, delay: 100 + index * 55 });
  const missed = row.total - row.sends;
  return (
    <View style={styles.row} accessible accessibilityLabel={`${row.grade}: ${row.sends} sent of ${row.total}`}>
      <Text style={[styles.grade, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>{row.grade}</Text>
      <View style={styles.lane}>
        <Animated.View style={[styles.bar, { width: `${(row.total / max) * 100}%`, transform: [{ scaleX: v }] }]}>
          {row.sends > 0 && <View style={{ flex: row.sends, backgroundColor: color }} />}
          {missed > 0 && <View style={{ flex: missed, backgroundColor: color + '40' }} />}
        </Animated.View>
      </View>
      <Text style={[styles.count, { color: colors.textSecondary }]}>
        <Text style={{ color: colors.textPrimary, fontFamily: FONTS.family.bold }}>{row.sends}</Text>/{row.total}
      </Text>
    </View>
  );
}

export default function GradeWall({ rows, run, color, colors }: { rows: WallRow[]; run: boolean; color: string; colors: any }) {
  const [all, setAll] = React.useState(false);
  // Scaled to every row, not just those showing, so "Show all" never rescales
  const max = Math.max(1, ...rows.map(r => r.total));
  const shown = all ? rows : rows.slice(0, ROWS_SHOWN);
  const key = (label: string, fill: string) => (
    <View style={styles.key}>
      <View style={[styles.swatch, { backgroundColor: fill }]} />
      <Text style={[styles.hint, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
  return (
    <View>
      {shown.map((r, i) => <GradeBar key={r.grade} row={r} max={max} index={i} run={run} color={color} colors={colors} />)}
      <View style={styles.footer}>
        {key('Sent', color)}
        {key('Not sent', color + '40')}
        <View style={{ flex: 1 }} />
        {rows.length > ROWS_SHOWN && (
          <TouchableOpacity onPress={() => setAll(a => !a)} hitSlop={10} accessibilityRole="button">
            <Text style={[styles.more, { color: colors.accent }]}>{all ? 'Show less' : `Show all ${rows.length}`}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', height: 36 },
  grade: { width: 52, paddingRight: 6, fontSize: FONTS.sizes.md, fontFamily: FONTS.family.heavy },
  lane: { flex: 1, height: 22 },
  bar: { height: 22, borderRadius: 6, overflow: 'hidden', flexDirection: 'row', transformOrigin: 'left' },
  count: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, minWidth: 48, textAlign: 'right' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, marginTop: SPACING.md },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 4 },
  hint: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
  more: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.semibold },
});
