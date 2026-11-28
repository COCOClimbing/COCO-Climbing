import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, Pressable, ActivityIndicator } from 'react-native';
import { format, parseISO } from 'date-fns';
import { useTheme } from '../utils/ThemeContext';
import { FONTS, SPACING } from '../utils/theme';
import { Achievements, Trophy, BadgeId, BADGE_IDS, BADGE_INFO } from '../utils/achievements';
import { TrophyIconView, MedalIcon } from './AchievementIcons';

const COLUMNS = 4;

function prettyDate(d?: string) {
  if (!d) return '';
  try { return format(parseISO(d), 'MMM d, yyyy'); } catch { return d; }
}

function lockedHint(t: Trophy): string {
  if (t.progress) {
    const left = t.progress.target - t.progress.current;
    if (t.id.startsWith('climbs:')) return `${left} more climb${left === 1 ? '' : 's'} to go`;
    if (t.id.startsWith('streak:')) return `Longest streak so far: ${t.progress.current} week${t.progress.current === 1 ? '' : 's'}`;
  }
  return t.description;
}

type Selected = { kind: 'trophy'; trophy: Trophy } | { kind: 'badge'; badge: BadgeId } | null;

// The profile's Trophies tab: badge medals with counts, then the trophy case
export default function TrophyCase({ achievements, isSelf }: { achievements: Achievements | null; isSelf: boolean }) {
  const { colors } = useTheme();
  const [selected, setSelected] = useState<Selected>(null);

  if (!achievements) {
    return <ActivityIndicator style={{ marginTop: SPACING.xl }} color={colors.textMuted} />;
  }

  const { trophies, badgeTotals } = achievements;
  const earned = trophies.filter(t => t.earned).length;
  const sections: { title: string; items: Trophy[] }[] = [
    { title: 'Climbs', items: trophies.filter(t => t.id.startsWith('climbs:')) },
    { title: 'Milestones', items: trophies.filter(t => t.id.startsWith('first:') || t.id === 'project' || t.id === 'grade-chaser') },
    { title: 'Streaks', items: trophies.filter(t => t.id.startsWith('streak:')) },
  ];

  return (
    <View style={styles.wrap}>
      <Text style={[styles.heading, { color: colors.textPrimary }]}>Badges</Text>
      <View style={styles.badgeRow}>
        {BADGE_IDS.map(b => (
          <TouchableOpacity key={b} style={styles.badgeCell} activeOpacity={0.7} onPress={() => setSelected({ kind: 'badge', badge: b })}>
            <MedalIcon badge={b} size={52} dim={badgeTotals[b] === 0} />
            <Text style={[styles.badgeCount, { color: colors.textPrimary }]}>×{badgeTotals[b]}</Text>
            <Text style={[styles.badgeLabel, { color: colors.textSecondary }]} numberOfLines={1}>{BADGE_INFO[b].title}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.caseHeader}>
        <Text style={[styles.heading, { color: colors.textPrimary }]}>Trophy Case</Text>
        <Text style={[styles.caseCount, { color: colors.textSecondary }]}>{earned} / {trophies.length}</Text>
      </View>

      {sections.map(s => (
        <View key={s.title} style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>{s.title.toUpperCase()}</Text>
          <View style={styles.grid}>
            {s.items.map(t => (
              <TouchableOpacity key={t.id} style={styles.cell} activeOpacity={0.7} onPress={() => setSelected({ kind: 'trophy', trophy: t })}>
                <TrophyIconView icon={t.icon} size={58} locked={!t.earned} />
                {t.count && t.count > 1 ? (
                  <View style={[styles.countPill, { backgroundColor: colors.accent }]}>
                    <Text style={styles.countPillText}>×{t.count}</Text>
                  </View>
                ) : null}
                <Text style={[styles.cellLabel, { color: t.earned ? colors.textPrimary : colors.textMuted }]} numberOfLines={2}>
                  {t.title}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ))}

      <Modal visible={selected !== null} transparent animationType="fade" onRequestClose={() => setSelected(null)}>
        <Pressable style={styles.overlay} onPress={() => setSelected(null)}>
          <View style={[styles.sheet, { backgroundColor: colors.bgCard }]}>
            {selected?.kind === 'trophy' && (
              <>
                <TrophyIconView icon={selected.trophy.icon} size={110} locked={!selected.trophy.earned} />
                <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>{selected.trophy.title}</Text>
                <Text style={[styles.sheetBody, { color: colors.textSecondary }]}>
                  {selected.trophy.earned
                    ? selected.trophy.count && selected.trophy.count > 1
                      ? `Earned ${selected.trophy.count} times · latest ${prettyDate(selected.trophy.earnedAt)}`
                      : selected.trophy.earnedAt ? `Earned ${prettyDate(selected.trophy.earnedAt)}` : 'Earned'
                    : isSelf ? lockedHint(selected.trophy) : selected.trophy.description}
                </Text>
              </>
            )}
            {selected?.kind === 'badge' && (
              <>
                <MedalIcon badge={selected.badge} size={110} dim={badgeTotals[selected.badge] === 0} />
                <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>{BADGE_INFO[selected.badge].title}</Text>
                <Text style={[styles.sheetBody, { color: colors.textSecondary }]}>{BADGE_INFO[selected.badge].description}</Text>
                <Text style={[styles.sheetBody, { color: colors.textPrimary, marginTop: SPACING.sm }]}>
                  Earned in {badgeTotals[selected.badge]} session{badgeTotals[selected.badge] === 1 ? '' : 's'}
                </Text>
              </>
            )}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.xl },
  heading: { fontFamily: FONTS.family.bold, fontSize: FONTS.sizes.lg },
  badgeRow: { flexDirection: 'row', justifyContent: 'space-around', marginTop: SPACING.md, marginBottom: SPACING.xl },
  badgeCell: { alignItems: 'center', flex: 1 },
  badgeCount: { fontFamily: FONTS.family.bold, fontSize: FONTS.sizes.md, marginTop: 2 },
  badgeLabel: { fontFamily: FONTS.family.medium, fontSize: FONTS.sizes.xs, marginTop: 1 },
  caseHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  caseCount: { fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.sm },
  section: { marginTop: SPACING.lg },
  sectionTitle: { fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.xs, letterSpacing: 0.8, marginBottom: SPACING.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / COLUMNS}%`, alignItems: 'center', marginBottom: SPACING.md },
  cellLabel: { fontFamily: FONTS.family.medium, fontSize: FONTS.sizes.xs, textAlign: 'center', marginTop: 2, paddingHorizontal: 2 },
  countPill: { position: 'absolute', top: 0, right: 10, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  countPillText: { color: '#FFFFFF', fontFamily: FONTS.family.bold, fontSize: 10 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: SPACING.xl },
  sheet: { width: '100%', maxWidth: 320, borderRadius: 20, alignItems: 'center', padding: SPACING.xl },
  sheetTitle: { fontFamily: FONTS.family.bold, fontSize: FONTS.sizes.xl, marginTop: SPACING.md, textAlign: 'center' },
  sheetBody: { fontFamily: FONTS.family.regular, fontSize: FONTS.sizes.md, marginTop: SPACING.xs, textAlign: 'center' },
});
