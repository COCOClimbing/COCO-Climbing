import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, Modal, TextInput, TouchableOpacity,
  KeyboardAvoidingView, Platform, ScrollView, Alert,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import PressGrow from './PressGrow';
import BoldIcon from './BoldIcon';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING, CLIMB_TYPES, HOLD_COLORS, ENVIRONMENTS, ClimbTypeId, HoldColorId, EnvironmentId } from '../utils/theme';
import { generateId } from '../utils/storage';
import { PresetClimb } from '../utils/presets';
import { isTrainingClimb } from '../utils/sessionHelpers';
import { Pill, Divider, HoldColorDot } from './UI';
import GradePicker, { GradeSystem } from './GradePicker';

// Add or edit one climb, hang or lift of a preset, on its own screen (like Log/Edit Climb).
// Nothing is stored here: the climb goes back to the preset editor, which
// saves the preset when you tick it.

interface Props {
  visible: boolean;
  onClose: () => void;
  onSave: (climb: PresetClimb) => void;
  onRemove?: () => void;
  // A hang or lift (type and routine) instead of a climb
  training?: boolean;
  // Editing this climb; without it the screen adds a new one
  climb?: PresetClimb;
  // Starting values for a new climb (e.g. the board from the climb before)
  defaults?: Partial<PresetClimb>;
}

const CLIMBING_TYPES = CLIMB_TYPES.filter(t => !isTrainingClimb({ type: t.id }));
const TRAINING_TYPES = CLIMB_TYPES.filter(t => isTrainingClimb({ type: t.id }));
const isBoulderType = (t: ClimbTypeId) => t === 'boulder' || t === 'board';

export default function PresetClimbModal({ visible, onClose, onSave, onRemove, climb, defaults, training }: Props) {
  const { colors } = useTheme();
  const [environment, setEnvironment] = useState<EnvironmentId>('indoor');
  const [climbType, setClimbType] = useState<ClimbTypeId>('board');
  const [gradeSystem, setGradeSystem] = useState<GradeSystem>('v-scale');
  const [grade, setGrade] = useState('V3');
  const [routeName, setRouteName] = useState('');
  const [boardName, setBoardName] = useState('');
  const [boardAngle, setBoardAngle] = useState('');
  const [holdColor, setHoldColor] = useState<HoldColorId | undefined>();
  const [routine, setRoutine] = useState('');

  useEffect(() => {
    if (!visible) return;
    const from = climb ?? defaults ?? {};
    setEnvironment(from.environment ?? 'indoor');
    setClimbType(from.type ?? (training ? 'hangboard' : 'board'));
    setGradeSystem((from.gradeSystem as GradeSystem) ?? 'v-scale');
    setGrade(from.grade ?? 'V3');
    setRouteName(climb?.routeName ?? '');
    setBoardName(from.boardName ?? '');
    setBoardAngle(from.boardAngle != null ? String(from.boardAngle) : '');
    setHoldColor(climb?.holdColor);
    setRoutine(climb?.routine ?? '');
  }, [visible, climb, defaults, training]);

  function pickType(id: ClimbTypeId) {
    setClimbType(id);
    if (isBoulderType(id) && gradeSystem !== 'v-scale' && gradeSystem !== 'font') { setGradeSystem('v-scale'); setGrade('V3'); }
    if (!isBoulderType(id) && (gradeSystem === 'v-scale' || gradeSystem === 'font')) { setGradeSystem('yds'); setGrade('5.10a'); }
  }

  const showHold = environment === 'indoor' && climbType !== 'board';

  function handleSave() {
    if (training) {
      onSave({
        id: climb?.id ?? generateId(),
        type: climbType,
        environment,
        grade: '',
        gradeSystem: 'v-scale',
        routine: routine.trim() || undefined,
      });
      return;
    }
    if (gradeSystem === 'custom' && !grade.trim()) {
      Alert.alert('Enter a grade', 'Type the grade your gym uses, or pick another grade system.');
      return;
    }
    const angle = parseInt(boardAngle);
    onSave({
      id: climb?.id ?? generateId(),
      type: climbType,
      environment,
      grade: grade.trim(),
      gradeSystem,
      routeName: routeName.trim() || undefined,
      boardName: climbType === 'board' && boardName.trim() ? boardName.trim() : undefined,
      boardAngle: climbType === 'board' && !isNaN(angle) ? angle : undefined,
      holdColor: showHold ? holdColor : undefined,
      styles: climb?.styles,
    });
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={[ss.container, { backgroundColor: colors.bg }]}>
          <View style={[ss.header, { borderBottomColor: colors.border }]}>
            <PressGrow onPress={onClose} style={[ss.roundBtn, { backgroundColor: colors.bgCard }]} accessibilityLabel="Cancel">
              {pressed => <BoldIcon name="chevron-back" size={24} color={colors.textPrimary} weight={pressed ? 0.5 : 0} />}
            </PressGrow>
            <Text style={[ss.title, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]}>{training ? (climb ? `Edit ${climbType === 'lift' ? 'Lift' : 'Hang'}` : 'Add Hang or Lift') : climb ? 'Edit Climb' : 'Add Climb'}</Text>
            <PressGrow onPress={handleSave} style={[ss.roundBtn, { backgroundColor: colors.accent }]} accessibilityLabel="Save">
              {pressed => (
                <Svg width={24} height={24} viewBox="0 0 512 512">
                  <Path d="M416 128L192 384l-96-96" fill="none" stroke="#fff" strokeWidth={pressed ? 60 : 48} strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
              )}
            </PressGrow>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={ss.content} keyboardShouldPersistTaps="handled">
            {training ? (<>
              <Text style={[ss.label, { color: colors.textPrimary }]}>Type</Text>
              <View style={ss.row}>
                {TRAINING_TYPES.map(t => (
                  <Pill solid key={t.id} label={t.label} selected={climbType === t.id} color={t.color} onPress={() => setClimbType(t.id)} />
                ))}
              </View>
              <Divider />
              <Text style={[ss.label, { color: colors.textPrimary }]}>Routine</Text>
              <TextInput
                style={[ss.input, ss.inputMulti, { backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                placeholder="Sets, reps, hold types..." placeholderTextColor={colors.textMuted}
                value={routine} onChangeText={setRoutine} multiline
              />
            </>) : (<>
            <Text style={[ss.label, { color: colors.textPrimary }]}>Environment</Text>
            <View style={ss.row}>
              {ENVIRONMENTS.map(env => (
                <Pill solid key={env.id} label={env.label} selected={environment === env.id} onPress={() => setEnvironment(env.id)} />
              ))}
            </View>
            <Divider />

            <Text style={[ss.label, { color: colors.textPrimary }]}>Type</Text>
            <View style={ss.row}>
              {CLIMBING_TYPES.map(ct => (
                <Pill solid key={ct.id} label={ct.label} selected={climbType === ct.id} color={ct.color} onPress={() => pickType(ct.id)} />
              ))}
            </View>
            <Divider />

            {climbType === 'board' && (<>
              <Text style={[ss.label, { color: colors.textPrimary }]}>Board</Text>
              <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                <TextInput
                  style={[ss.input, { flex: 2, backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                  placeholder="Board (e.g. Kilter)" placeholderTextColor={colors.textMuted}
                  value={boardName} onChangeText={setBoardName}
                />
                <TextInput
                  style={[ss.input, { flex: 1, backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                  placeholder="Angle°" placeholderTextColor={colors.textMuted} keyboardType="number-pad"
                  value={boardAngle} onChangeText={setBoardAngle}
                />
              </View>
              <Divider />
            </>)}

            <Text style={[ss.label, { color: colors.textPrimary }]}>{climbType === 'board' ? 'Problem name' : 'Route name'}</Text>
            <TextInput
              style={[ss.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
              placeholder={climbType === 'board' ? 'Optional, e.g. Pockets of joy' : 'Optional, e.g. The blue arete'}
              placeholderTextColor={colors.textMuted}
              value={routeName} onChangeText={setRouteName}
            />
            <Divider />

            <Text style={[ss.label, { color: colors.textPrimary }]}>Grade</Text>
            <GradePicker
              gradeSystem={gradeSystem}
              selected={grade}
              onSystemChange={setGradeSystem}
              onChange={setGrade}
              isBoulder={isBoulderType(climbType)}
              solidColor={CLIMB_TYPES.find(t => t.id === climbType)?.color ?? colors.accent}
            />

            {showHold && (<>
              <Divider />
              <Text style={[ss.label, { color: colors.textPrimary }]}>Hold color</Text>
              <View style={ss.row}>
                {HOLD_COLORS.map(h => {
                  const selected = holdColor === h.id;
                  return (
                    <TouchableOpacity
                      key={h.id}
                      onPress={() => setHoldColor(selected ? undefined : h.id)}
                      accessibilityLabel={`${h.label} holds${selected ? ', selected' : ''}`}
                      style={[ss.swatchWrap, { borderColor: selected ? colors.textPrimary : 'transparent' }]}
                    >
                      <HoldColorDot colorId={h.id} size={32} />
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>)}

            </>)}

            {climb && onRemove && (
              <TouchableOpacity style={[ss.removeBtn, { backgroundColor: colors.bgElevated }]} onPress={onRemove}>
                <Text style={[ss.removeTxt, { color: colors.danger, fontFamily: FONTS.family.semibold }]}>Remove from preset</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.md, borderBottomWidth: 1,
  },
  roundBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  title: { fontSize: FONTS.sizes.lg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl * 3 },
  label: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold, letterSpacing: -0.3, marginBottom: SPACING.md },
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  input: { borderRadius: 10, fontSize: FONTS.sizes.md, padding: SPACING.md },
  inputMulti: { minHeight: 140, textAlignVertical: 'top' },
  swatchWrap: { borderWidth: 3, borderRadius: 24, padding: 2, marginRight: SPACING.xs, marginBottom: SPACING.xs },
  removeBtn: { borderRadius: 10, padding: SPACING.md, alignItems: 'center', marginTop: SPACING.xl },
  removeTxt: { fontSize: FONTS.sizes.md },
});
