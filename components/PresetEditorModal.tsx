import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View, Text, StyleSheet, Modal, TextInput, TouchableOpacity,
  KeyboardAvoidingView, Platform, ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import PressGrow from './PressGrow';
import BoldIcon from './BoldIcon';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING, CLIMB_TYPES } from '../utils/theme';
import { generateId } from '../utils/storage';
import { ClimbPreset, PresetClimb, savePreset } from '../utils/presets';
import { boardLabel } from '../utils/sessionHelpers';
import { HoldColorDot, GradeBadge, Divider } from './UI';
import ReorderList from './ReorderList';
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

  // Hold a climb to drag it into place (see ReorderList)
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const wrapRef = useRef<View>(null);
  const scrollTop = useRef(0);
  const scrollY = useRef(0);
  const contentH = useRef(0);
  const viewH = useRef(0);
  const autoScroll = {
    scrollTo: (y: number) => scrollRef.current?.scrollTo({ y, animated: false }),
    metrics: () => ({ offset: scrollY.current, contentH: contentH.current, viewH: viewH.current }),
    get topInset() { return scrollTop.current; },
  };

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
    // Full screen, not a sheet: a sheet's pull-down gesture takes the touch from a
    // climb being dragged down, and closes the editor with the edits unsaved
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={[ss.container, { backgroundColor: colors.bg }]}>
          <View style={[ss.header, { borderBottomColor: colors.border, paddingTop: Platform.OS === 'ios' ? (initialWindowMetrics?.insets.top ?? 0) + SPACING.sm : SPACING.lg }]}>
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

          <View ref={wrapRef} style={{ flex: 1 }}>
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={ss.content}
            keyboardShouldPersistTaps="handled"
            scrollEnabled={!dragging}
            onScroll={e => { scrollY.current = e.nativeEvent.contentOffset.y; }}
            scrollEventThrottle={16}
            onContentSizeChange={(_, h) => { contentH.current = h; }}
            onLayout={e => { viewH.current = e.nativeEvent.layout.height; }}
          >
            <Text style={[ss.label, { color: colors.textPrimary }]}>Name</Text>
            <TextInput
              style={[ss.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
              placeholder="e.g. Kilter warmup"
              placeholderTextColor={colors.textMuted}
              value={name}
              onChangeText={setName}
            />
            <Divider />

            <Text style={[ss.label, { color: colors.textPrimary }]}>Climbs{climbs.length ? ` (${climbs.length})` : ''}</Text>
            {climbs.length === 0 && (
              <Text style={[ss.empty, { color: colors.textSecondary }]}>No climbs yet. Add them in the order you climb them.</Text>
            )}
            <ReorderList
              items={climbs}
              keyOf={c => c.id}
              onReorder={setClimbs}
              onDragStart={() => {
                wrapRef.current?.measureInWindow((_x, y) => { scrollTop.current = y; });
                setDragging(true);
              }}
              onDragEnd={() => setDragging(false)}
              autoScroll={autoScroll}
              renderItem={(c, drag) => (
                <TouchableOpacity
                  style={[ss.climbCard, { backgroundColor: colors.bgCard }]}
                  onPress={() => setClimbScreen({ climb: c })}
                  onLongPress={drag.startDrag}
                  onPressOut={drag.endPress}
                  delayLongPress={300}
                  activeOpacity={0.75}
                  accessibilityLabel={`Edit climb ${climbs.indexOf(c) + 1}, ${c.grade} ${presetClimbTitle(c)}`}
                >
                  <GradeBadge solid grade={c.grade} outcome="" colorOverride={CLIMB_TYPES.find(t => t.id === c.type)?.color ?? colors.accent} />
                  <View style={ss.climbNameRow}>
                    {c.holdColor ? <HoldColorDot colorId={c.holdColor} /> : null}
                    <Text style={[ss.climbName, { color: colors.textPrimary }]} numberOfLines={2}>{presetClimbTitle(c)}</Text>
                  </View>
                  <TouchableOpacity onPress={() => removeClimb(c.id)} hitSlop={10} accessibilityLabel="Remove climb">
                    <Ionicons name="close" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                </TouchableOpacity>
              )}
            />

            <TouchableOpacity style={[ss.addBtn, { backgroundColor: colors.bgElevated }]} onPress={() => setClimbScreen({})}>
              <Text style={[ss.addBtnTxt, { color: colors.textPrimary }]}>+ Add climb</Text>
            </TouchableOpacity>
          </ScrollView>
          </View>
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
    paddingHorizontal: SPACING.lg, paddingBottom: SPACING.md, borderBottomWidth: 1,
  },
  roundBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  title: { fontSize: FONTS.sizes.lg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl * 3 },
  label: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold, letterSpacing: -0.3, marginBottom: SPACING.md },
  input: { borderRadius: 10, fontSize: FONTS.sizes.md, padding: SPACING.md },
  empty: { fontSize: FONTS.sizes.sm, marginBottom: SPACING.md },
  // Same card as climbs in a session and on the Projects page
  climbCard: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    borderRadius: 16, padding: SPACING.lg, marginBottom: SPACING.md,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  climbNameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  climbName: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.bold, flexShrink: 1 },
  addBtn: { borderRadius: 10, padding: SPACING.md, alignItems: 'center' },
  addBtnTxt: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },
});
