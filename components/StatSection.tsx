import React from 'react';
import { View, StyleSheet } from 'react-native';
import { SPACING } from '../utils/theme';

// A section of the Stats page: flat on the page, with a line above all but the first
export default function StatSection({ first, colors, children }: {
  first?: boolean;
  colors: any;
  children: React.ReactNode;
}) {
  return <View style={[styles.section, first ? styles.first : { borderTopColor: colors.border }]}>{children}</View>;
}

const styles = StyleSheet.create({
  section: { borderTopWidth: 1, paddingVertical: SPACING.xl },
  first: { borderTopWidth: 0, paddingTop: 0 },
});
