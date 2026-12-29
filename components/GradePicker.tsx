import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Platform } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { useTheme } from '../utils/ThemeContext';
import { onColor } from './UI';
import { FONTS, SPACING, V_GRADES, YDS_GRADES, FRENCH_GRADES, BRITISH_GRADES, FONT_GRADES } from '../utils/theme';

export type GradeSystem = 'v-scale' | 'yds' | 'french' | 'british' | 'font' | 'custom';

export const CUSTOM_GRADE_MAX_LENGTH = 24;

interface Props {
  gradeSystem: GradeSystem;
  selected: string;
  onSystemChange: (system: GradeSystem) => void;
  onChange: (grade: string) => void;
  isBoulder?: boolean;
  lockSystem?: boolean;
  allowCustom?: boolean;
  // Stats page look: solid blocks, with the grade wheel filled in this colour.
  // (All of it, since the native iOS wheel can't colour the picked row on its own.)
  solidColor?: string;
}

const BOULDER_SYSTEMS: { id: GradeSystem; label: string }[] = [
  { id: 'v-scale', label: 'V Scale' },
  { id: 'font',    label: 'Font' },
];

const CUSTOM_SYSTEM: { id: GradeSystem; label: string } = { id: 'custom', label: 'Custom' };

const ROPE_SYSTEMS: { id: GradeSystem; label: string }[] = [
  { id: 'yds',     label: 'YDS' },
  { id: 'french',  label: 'French' },
  { id: 'british', label: 'British' },
];

function getGrades(system: GradeSystem): string[] {
  switch (system) {
    case 'v-scale': return V_GRADES;
    case 'yds':     return YDS_GRADES;
    case 'french':  return FRENCH_GRADES;
    case 'british': return BRITISH_GRADES;
    case 'font':    return FONT_GRADES;
    case 'custom':  return [];
  }
}

export default function GradePicker({ gradeSystem, selected, onSystemChange, onChange, isBoulder, lockSystem, allowCustom = true, solidColor }: Props) {
  const { colors } = useTheme();
  const systems = [...(isBoulder ? BOULDER_SYSTEMS : ROPE_SYSTEMS), ...(allowCustom ? [CUSTOM_SYSTEM] : [])];
  const isCustom = gradeSystem === 'custom';
  const grades = getGrades(gradeSystem);
  const validSelected = grades.includes(selected) ? selected : grades[0];

  function handleSystemChange(system: GradeSystem) {
    if (lockSystem) return;
    onSystemChange(system);
    onChange(system === 'custom' ? '' : getGrades(system)[0]);
  }

  return (
    <View style={[styles.container, { borderColor: colors.border }, !!solidColor && styles.containerSolid]}>
      {/* Left: grade system buttons */}
      <View style={[styles.systemCol, { borderRightColor: colors.border }, !!solidColor && styles.systemColSolid]}>
        {systems.map(s => {
          const isActive = gradeSystem === s.id;
          const isLocked = lockSystem && !isActive;
          return (
            <TouchableOpacity
              key={s.id}
              style={[
                styles.systemBtn,
                // Same tinted look as the other choices (Pill), not a solid fill
                isActive && { backgroundColor: colors.accent + '25', borderColor: colors.accent },
                !!solidColor && { backgroundColor: isActive ? solidColor : colors.bgElevated, borderColor: 'transparent' },
                isLocked && { opacity: 0.3 },
              ]}
              onPress={() => handleSystemChange(s.id)}
              activeOpacity={isLocked ? 1 : 0.7}
            >
              <Text style={[
                styles.systemTxt,
                {
                  color: isActive ? colors.accent : colors.textSecondary,
                  fontFamily: isActive ? FONTS.family.bold : FONTS.family.regular,
                },
                !!solidColor && { color: isActive ? onColor(solidColor) : colors.textPrimary, fontFamily: FONTS.family.semibold },
              ]}>
                {s.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Right: free-text input for custom grades, otherwise the native iOS picker wheel */}
      {isCustom ? (
        <View style={styles.customCol}>
          <TextInput
            style={[styles.customInput, { color: colors.textPrimary, backgroundColor: colors.bgCard, borderColor: colors.border, fontFamily: FONTS.family.bold }]}
            value={selected}
            onChangeText={onChange}
            placeholder="e.g. Purple, Level 4"
            placeholderTextColor={colors.textMuted}
            maxLength={CUSTOM_GRADE_MAX_LENGTH}
            autoCorrect={false}
            returnKeyType="done"
          />
        </View>
      ) : (
      <View style={[styles.pickerCol, !!solidColor && [styles.pickerColSolid, { backgroundColor: solidColor }]]}>
        {!!solidColor && Platform.OS === 'ios' && <View pointerEvents="none" style={[styles.band, { backgroundColor: onColor(solidColor) === '#fff' ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.4)' }]} />}
        <Picker
          selectedValue={validSelected}
          onValueChange={val => onChange(val as string)}
          style={[styles.picker, !!solidColor && styles.pickerSolid]}
          itemStyle={{
            color: solidColor ? onColor(solidColor) : colors.textPrimary,
            fontFamily: solidColor ? FONTS.family.heavy : FONTS.family.bold,
            fontSize: solidColor ? 24 : 20,
            height: 140,
          }}
        >
          {grades.map(g => (
            <Picker.Item key={g} label={g} value={g} />
          ))}
        </Picker>
      </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    marginBottom: SPACING.lg,
    height: 140,
  },
  containerSolid: { borderTopWidth: 0, borderBottomWidth: 0, marginBottom: SPACING.sm },
  systemColSolid: { borderRightWidth: 0, paddingHorizontal: 0 },
  pickerColSolid: { marginLeft: SPACING.sm, marginVertical: 6, borderRadius: 14, overflow: 'hidden' },
  // The wheel is as tall as the whole row; the panel is 6 shorter at each end
  pickerSolid: { marginVertical: -6 },
  // Darkens the colour (lightens it for dark text) under iOS's own picked-row pill, which greys the text over
  // it, so the grade still stands out. Same shape: round since iOS 26, squarer before.
  band: {
    position: 'absolute', left: 9, right: 9, top: '50%', height: 50, marginTop: -25,
    borderRadius: parseInt(String(Platform.Version), 10) >= 26 ? 25 : 8,
  },
  systemCol: {
    width: 90,
    borderRightWidth: 1,
    flexDirection: 'column',
    justifyContent: 'space-around',
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.xs,
  },
  systemBtn: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  systemTxt: {
    fontSize: FONTS.sizes.xs,
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  pickerCol: { flex: 1, justifyContent: 'center' },
  customCol: { flex: 1, justifyContent: 'center', paddingHorizontal: SPACING.md },
  customInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: SPACING.md, paddingVertical: SPACING.md, fontSize: 18 },
  picker: { flex: 1 },
});
