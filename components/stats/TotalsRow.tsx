import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FONTS, SPACING } from '../../utils/theme';
import { CountUp } from './motion';

export type Total = { label: string; value: number; suffix?: string; color: string };

// Big numbers side by side with thin lines between them
export function TotalsRow({ totals, run, colors }: { totals: Total[]; run: boolean; colors: any }) {
  return (
    <View style={styles.row}>
      {totals.map((t, i) => (
        <React.Fragment key={t.label}>
          {i > 0 && <View style={[styles.divider, { backgroundColor: colors.border }]} />}
          <View style={styles.item}>
            <CountUp value={t.value} suffix={t.suffix} run={run} style={[styles.num, { color: t.color }]} />
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t.label}</Text>
          </View>
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACING.sm },
  item: { flex: 1, alignItems: 'center', gap: 2 },
  divider: { width: 1, height: 40 },
  num: { fontSize: 28, letterSpacing: -1, fontFamily: FONTS.family.heavy },
  label: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
});
