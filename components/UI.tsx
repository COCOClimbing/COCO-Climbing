import React from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ActivityIndicator
} from 'react-native';
import { FONTS, SPACING, COLORS, HOLD_COLORS, HoldColorId } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';

// ─── Pill / Chip ─────────────────────────────────────────────────────────────

interface PillProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  color?: string;
  small?: boolean;
  icon?: string;
  // Stats page look: a grey block, filled with its colour when picked
  solid?: boolean;
}

// Text that reads on a solid colour: white, or near-black on light ones (Flash, Board, Lift)
export function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1A1A18' : '#fff';
}

export function Pill({ label, selected, onPress, color, small, icon, solid }: PillProps) {
  const { colors } = useTheme();
  const accentColor = color || colors.accent;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={[
        styles.pill,
        small && styles.pillSmall,
        selected && { backgroundColor: accentColor + '25', borderColor: accentColor },
        !selected && { borderColor: colors.border },
        solid && { borderColor: 'transparent', backgroundColor: selected ? accentColor : colors.bgElevated },
      ]}
    >
      {icon && <Text style={[styles.pillIcon, small && { fontSize: 12 }]}>{icon}</Text>}
      <Text style={[
        styles.pillText,
        small && styles.pillTextSmall,
        selected && { color: accentColor },
        !selected && { color: colors.textSecondary },
        solid && { fontFamily: FONTS.family.semibold, color: selected ? onColor(accentColor) : colors.textPrimary },
      ]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

// ─── Section Header ──────────────────────────────────────────────────────────

export function SectionHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>{title}</Text>
      {right}
    </View>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────

export function Card({ children, style }: { children: React.ReactNode; style?: any }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.bgCard, borderColor: colors.border }, style]}>
      {children}
    </View>
  );
}

// ─── Grade Badge ─────────────────────────────────────────────────────────────

// colorOverride: use a fixed color instead of the outcome's (e.g. the grey Lift badge)
// solid: filled with its color, to match the Stats page
export function GradeBadge({ grade, outcome, colorOverride, solid }: { grade: string; outcome: string; colorOverride?: string; solid?: boolean }) {
  const { colors } = useTheme();
  const color = colorOverride ??
    (outcome === 'flash' ? colors.accentGold :
    outcome === 'send' ? colors.accentGreen :
    outcome === 'hang' ? '#9B5DE5' :
    outcome === 'project' ? colors.accent :
    colors.accentBlue);

  return (
    <View style={[styles.gradeBadge, { backgroundColor: solid ? color : color + '20', borderColor: color }]}>
      {/* Custom grades can be long (24 chars): one line, shrink then truncate */}
      <Text style={[styles.gradeText, { color: solid ? onColor(color) : color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{grade}</Text>
    </View>
  );
}

// ─── Hold Color Dot ──────────────────────────────────────────────────────────

export function HoldColorDot({ colorId, size = 14 }: { colorId: HoldColorId; size?: number }) {
  const hex = HOLD_COLORS.find(c => c.id === colorId)?.hex;
  if (!hex) return null;
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: hex,
        // Neutral ring so white/black stay visible on both light and dark themes.
        borderWidth: 1, borderColor: 'rgba(128,128,128,0.55)',
      }}
    />
  );
}

// ─── Outcome Badge ───────────────────────────────────────────────────────────

export function OutcomeBadge({ outcome, solid }: { outcome: string; solid?: boolean }) {
  const { colors } = useTheme();
  const map: Record<string, { label: string; color: string; icon: string }> = {
    send:    { label: 'Send',    color: colors.accentGreen, icon: '' },
    flash:   { label: 'Flash',   color: colors.accentGold,  icon: '' },
    attempt: { label: 'Attempt', color: colors.accentBlue,  icon: '↻' },
    hang:    { label: 'Hang',    color: '#9B5DE5',          icon: '' },
    project: { label: 'Project', color: colors.accent,      icon: '' },
  };
  const info = map[outcome] || map.attempt;
  return (
    <View style={[styles.outcomeBadge, { backgroundColor: solid ? info.color : info.color + '20' }]}>
      <Text style={[styles.outcomeText, { color: solid ? onColor(info.color) : info.color }]}>{info.icon ? `${info.icon} ${info.label}` : info.label}</Text>
    </View>
  );
}

// ─── Empty State ─────────────────────────────────────────────────────────────

export function EmptyState({ icon, title, subtitle }: { icon: string; title: string; subtitle?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyIcon}>{icon}</Text>
      <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>{title}</Text>
      {subtitle && <Text style={[styles.emptySubtitle, { color: colors.textMuted }]}>{subtitle}</Text>}
    </View>
  );
}

// ─── Button ──────────────────────────────────────────────────────────────────

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  full?: boolean;
}

export function Button({ label, onPress, variant = 'primary', loading, disabled, full }: ButtonProps) {
  const { colors } = useTheme();
  const isPrimary = variant === 'primary';
  const isDanger = variant === 'danger';
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.8}
      style={[
        styles.button,
        { borderColor: colors.border },
        isPrimary && { backgroundColor: colors.accent, borderColor: colors.accent },
        isDanger && { borderColor: colors.danger, backgroundColor: colors.danger + '15' },
        full && { width: '100%' },
        (disabled || loading) && { opacity: 0.5 },
      ]}
    >
      {loading
        ? <ActivityIndicator color={isPrimary ? '#000' : colors.textPrimary} size="small" />
        : <Text style={[
            styles.buttonText,
            { color: colors.textPrimary },
            isPrimary && { color: '#000' },
            isDanger && { color: colors.danger },
          ]}>
            {label}
          </Text>
      }
    </TouchableOpacity>
  );
}

// ─── Divider ─────────────────────────────────────────────────────────────────

export function Divider() {
  const { colors } = useTheme();
  return <View style={[styles.divider, { backgroundColor: colors.border }]} />;
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    // Rounded square rather than a full pill, to match the app's buttons
    borderRadius: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    marginRight: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  // Smaller corner so the shorter pill keeps the same look
  pillSmall: { paddingHorizontal: SPACING.sm, paddingVertical: 4, borderRadius: 7 },
  pillIcon: { fontSize: 14, marginRight: 4 },
  pillText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.medium, letterSpacing: 0.3 },
  pillTextSmall: { fontSize: FONTS.sizes.xs },

  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  sectionTitle: {
    fontSize: FONTS.sizes.xs,
    fontFamily: FONTS.family.bold,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },

  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
  },

  gradeBadge: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    flexShrink: 1,
  },
  gradeText: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.heavy, letterSpacing: -0.5 },

  outcomeBadge: {
    borderRadius: 6,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  outcomeText: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.semibold, letterSpacing: 0.5 },

  empty: { alignItems: 'center', paddingTop: SPACING.sm, paddingBottom: SPACING.xl },
  emptyIcon: { fontSize: 48, marginBottom: SPACING.lg },
  emptyTitle: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.semibold, marginBottom: SPACING.sm },
  emptySubtitle: { fontSize: FONTS.sizes.sm, textAlign: 'center' },

  button: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  buttonText: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },

  divider: { height: 1, marginVertical: SPACING.lg },
});
