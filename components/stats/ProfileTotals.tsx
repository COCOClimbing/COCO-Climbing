import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { FONTS, SPACING } from '../../utils/theme';
import { TotalsRow } from './TotalsRow';

// All-time totals on a profile (yours or a friend's), drawn like the Stats page
export default function ProfileTotals({ sessions, climbs, sends, colors }: {
  sessions?: number;
  climbs: number;
  sends: number;
  colors: any;
}) {
  return (
    <>
      <Text style={[styles.title, { color: colors.textPrimary }]}>Totals</Text>
      <TotalsRow
        run colors={colors}
        totals={[
          ...(sessions === undefined ? [] : [{ label: 'sessions', value: sessions, color: colors.accent }]),
          { label: 'climbs', value: climbs, color: colors.textPrimary },
          { label: 'sends', value: sends, color: colors.accentGreen },
        ]}
      />
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 20, fontFamily: FONTS.family.heavy, letterSpacing: -0.4, marginBottom: SPACING.md },
});
