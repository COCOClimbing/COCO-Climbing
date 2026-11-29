import React, { useState, useEffect, useMemo } from 'react';
import {
  View, Text, StyleSheet, Modal, TextInput, TouchableOpacity,
  KeyboardAvoidingView, Platform, ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import PressGrow from './PressGrow';
import BoldIcon from './BoldIcon';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING, CLIMB_TYPES } from '../utils/theme';
import { generateId } from '../utils/storage';
import { ClimbPreset, PresetClimb, savePreset } from '../utils/presets';
import { boardLabel } from '../utils/sessionHelpers';
import { HoldColorDot, GradeBadge } from './UI';
import PresetClimbModal from './PresetClimbModal';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  existingPreset?: ClimbPreset;
  // New preset started from a session's climbs ("Save as preset")
  initialName?: string;
  initialClimbs?: PresetClimb[];
}

export function presetClimbTitle(c: PresetClimb): string {
  if (c.type === 'board') {
    const board = c.boardName ? boardLabel(c.boardName, c.boardAngle) : '';
    return [c.routeName, board].filter(Boolean).join(' · ') || 'Board climb';
  }
  return c.routeName || CLIMB_TYPES.find(t => t.id === c.type)?.label || 'Climb';
}

export default function PresetEditorModal({ visible, onClose, onSaved, existingPreset, initialName, initialClimbs }: Props) {
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [climbs, setClimbs] = useState<PresetClimb[]>([]);
  const [saving, setSaving] = useState(false);
  // Add/Edit Climb screen: closed, adding a new climb, or editing one
  const [climbScreen, setClimbScreen] = useState<{ climb?: PresetClimb } | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName(existingPreset?.name ?? initialName ?? '');
    setClimbs(existingPreset?.climbs ?? initialClimbs ?? []);
    setClimbScreen(null);
  }, [visible, existingPreset, initialName, initialClimbs]);

  // A new climb starts like the last one in the list (same board, angle, grade)
  // (memoized: the climb screen resets its form whenever this object changes)
  const newClimbDefaults = useMemo<Partial<PresetClimb> | undefined>(() => {
    const last = climbs[climbs.length - 1];
    return last
      ? { type: last.type, environment: last.environment, gradeSystem: last.gradeSystem, grade: last.grade, boardName: last.boardName, boardAngle: last.boardAngle }
      : undefined;
  }, [climbs]);

  function saveClimb(c: PresetClimb) {
    setClimbs(prev => prev.some(x => x.id === c.id) ? prev.map(x => x.id === c.id ? c : x) : [...prev, c]);
    setClimbScreen(null);
  }

  function removeClimb(id: string) {
    setClimbs(prev => prev.filter(x => x.id !== id));
  }

  function move(index: number, dir: -1 | 1) {
    setClimbs(prev => {
      const next = [...prev];
      const j = index + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  }

  async function handleSave() {
    if (!name.trim()) { Alert.alert('Name your preset', 'Give it a name, like "Kilter warmup".'); return; }
    if (climbs.length === 0) { Alert.alert('No climbs yet', 'Add at least one climb to the preset.'); return; }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      await savePreset({
        id: existingPreset?.id ?? generateId(),
        name: name.trim(),
        climbs,
        createdAt: existingPreset?.createdAt ?? now,
        updatedAt: now,
      });
      onSaved();
      onClose();
    } catch {
      Alert.alert('Error', 'Could not save the preset. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={[ss.container, { backgroundColor: colors.bg }]}>
          <View style={[ss.header, { borderBottomColor: colors.border }]}>
            <PressGrow onPress={onClose} style={[ss.roundBtn, { backgroundColor: colors.bgCard }]} accessibilityLabel="Cancel">
              {pressed => <BoldIcon name="chevron-back" size={24} color={colors.textPrimary} weight={pressed ? 0.5 : 0} />}
            </PressGrow>
            <Text style={[ss.title, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]}>{existingPreset ? 'Edit Preset' : 'New Preset'}</Text>
            <PressGrow onPress={handleSave} style={[ss.roundBtn, { backgroundColor: colors.accent }, saving && { opacity: 0.6 }]} disabled={saving} accessibilityLabel="Save">
              {pressed => saving
                ? <ActivityIndicator size="small" color="#fff" />
                : (
                  <Svg width={24} height={24} viewBox="0 0 512 512">
                    <Path d="M416 128L192 384l-96-96" fill="none" stroke="#fff" strokeWidth={pressed ? 60 : 48} strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                )}
            </PressGrow>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={ss.content} keyboardShouldPersistTaps="handled">
            <Text style={[ss.label, { color: colors.textMuted }]}>PRESET NAME</Text>
            <TextInput
              style={[ss.input, { backgroundColor: colors.bgCard, borderColor: colors.accent, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
              placeholder="e.g. Kilter warmup"
              placeholderTextColor={colors.textMuted}
              value={name}
              onChangeText={setName}
            />

            <Text style={[ss.label, { color: colors.textMuted }]}>CLIMBS ({climbs.length})</Text>
            {climbs.length === 0 && (
              <Text style={[ss.empty, { color: colors.textMuted }]}>No climbs yet. Add them in the order you climb them.</Text>
            )}
            {climbs.map((c, i) => (
              <View key={c.id} style={[ss.climbRow, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
                <TouchableOpacity
                  style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm }}
                  onPress={() => setClimbScreen({ climb: c })}
                  activeOpacity={0.6}
                  accessibilityLabel={`Edit climb ${i + 1}, ${c.grade} ${presetClimbTitle(c)}`}
                >
                  <Text style={[ss.index, { color: colors.textMuted }]}>{i + 1}</Text>
                  <GradeBadge grade={c.grade} outcome="attempt" colorOverride={colors.textSecondary} />
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {c.holdColor ? <HoldColorDot colorId={c.holdColor} /> : null}
                    <Text style={[ss.climbName, { color: colors.textPrimary, fontFamily: FONTS.family.medium }]} numberOfLines={1}>{presetClimbTitle(c)}</Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => move(i, -1)} disabled={i === 0} hitSlop={6} accessibilityLabel="Move up">
                  <Ionicons name="chevron-up" size={20} color={i === 0 ? colors.border : colors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => move(i, 1)} disabled={i === climbs.length - 1} hitSlop={6} accessibilityLabel="Move down">
                  <Ionicons name="chevron-down" size={20} color={i === climbs.length - 1 ? colors.border : colors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => removeClimb(c.id)} hitSlop={6} accessibilityLabel="Remove climb">
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ))}

            <TouchableOpacity style={[ss.addBtn, { borderColor: colors.accent }]} onPress={() => setClimbScreen({})}>
              <Text style={[ss.addBtnTxt, { color: colors.accent, fontFamily: FONTS.family.semibold }]}>+ Add climb</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

      {/* Inside this Modal so it opens on top of the preset editor */}
      <PresetClimbModal
        visible={!!climbScreen}
        climb={climbScreen?.climb}
        defaults={newClimbDefaults}
        onClose={() => setClimbScreen(null)}
        onSave={saveClimb}
        onRemove={climbScreen?.climb ? () => { removeClimb(climbScreen.climb!.id); setClimbScreen(null); } : undefined}
      />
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
  label: { fontSize: FONTS.sizes.xs, letterSpacing: 1.5, marginBottom: SPACING.md },
  input: { borderRadius: 10, borderWidth: 1, fontSize: FONTS.sizes.md, padding: SPACING.md, marginBottom: SPACING.lg },
  empty: { fontSize: FONTS.sizes.sm, marginBottom: SPACING.md },
  climbRow: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    borderRadius: 10, borderWidth: 1, padding: SPACING.sm, marginBottom: SPACING.sm,
  },
  index: { width: 18, textAlign: 'center', fontSize: FONTS.sizes.sm },
  climbName: { fontSize: FONTS.sizes.md, flexShrink: 1 },
  addBtn: { borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', padding: SPACING.md, alignItems: 'center', marginTop: SPACING.sm },
  addBtnTxt: { fontSize: FONTS.sizes.sm },
});
