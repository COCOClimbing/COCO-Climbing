import React from 'react';
import { StyleProp, Text, TextStyle } from 'react-native';
import { CLIMB_TYPES } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';

// The Hardest value on a session card: each grade in its climb type's color,
// so a boulder + rope session reads "V4 / 5.11a" in two colors.
export default function HardestText({ grades, style }: {
  grades: { grade: string; type?: string | null }[];
  style: StyleProp<TextStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Text style={[style, { color: colors.textMuted }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
      {grades.map((g, i) => (
        <React.Fragment key={i}>
          {i > 0 ? ' / ' : ''}
          <Text style={{ color: CLIMB_TYPES.find(t => t.id === g.type)?.color ?? colors.accent }}>{g.grade}</Text>
        </React.Fragment>
      ))}
    </Text>
  );
}
