import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Rect, Text as SvgText, G } from 'react-native-svg';
import { BadgeId, TrophyIcon, BADGE_INFO, Trophy } from '../utils/achievements';
import { FONTS, SPACING } from '../utils/theme';
import { CARD_BANNER_HEIGHT } from './StreakBadge';

// Drawn to match the trophy case artwork: a gold cup with a white number or
// glyph, and hexagon medals with ribbons in bronze, silver and gold.

export const TROPHY_GOLD = '#D9A537';
const TROPHY_DARK = '#A97C1F';
const TROPHY_SHINE = '#F6D57A';
const LOCKED = '#8C8C86';

const GLYPH = { stroke: '#FFFFFF', strokeWidth: 2.6, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function Glyph({ icon }: { icon: TrophyIcon }) {
  switch (icon.kind) {
    case 'number': {
      const digits = String(icon.value).length;
      const size = digits <= 2 ? 24 : digits === 3 ? 19 : 15;
      return (
        <SvgText x={50} y={34 + size * 0.36} fontSize={size} fontWeight="900" fill="#FFFFFF" textAnchor="middle">
          {icon.value}
        </SvgText>
      );
    }
    case 'chalk':
      return (
        <G {...GLYPH}>
          <Path d="M41 27 H59 L57 44 Q56.5 47 53.5 47 H46.5 Q43.5 47 43 44 Z" />
          <Path d="M40.5 27 Q50 23.5 59.5 27" />
          <Path d="M50 15 V19 M42 17 L44 20.5 M58 17 L56 20.5" />
        </G>
      );
    case 'carabiner':
      return (
        <G {...GLYPH}>
          <Rect x={42} y={16} width={16} height={32} rx={8} transform="rotate(32 50 32)" />
          <Path d="M53 37 L47 43" strokeWidth={4} />
        </G>
      );
    case 'check':
      return (
        <G {...GLYPH}>
          <Rect x={39} y={21} width={22} height={22} rx={3} />
          <Path d="M43.5 31 L49 37 L62 19" />
        </G>
      );
    case 'chaser':
      return (
        <G {...GLYPH}>
          {/* Staircase low in the cup, arrow climbing parallel above it */}
          <Path d="M40 51 V45 H47 V39 H54 V33 H61" />
          <Path d="M39 38 L58 19 M51 19 H58 V26" />
        </G>
      );
    case 'streak':
      return (
        <G {...GLYPH}>
          <Path d="M55 14 L40 35 H50 L45 51 L61 29 H51 Z" />
        </G>
      );
  }
}

// `cropped`: the box hugs the artwork and `size` is its height, so a trophy
// and a medal at the same size line up top and bottom.
const TROPHY_CROP = { x: 10, y: 6, w: 80, h: 80 };
const MEDAL_CROP = { x: 18, y: 6, w: 64, h: 92 };

export function TrophyIconView({ icon, size = 64, locked = false, cropped = false }: { icon: TrophyIcon; size?: number; locked?: boolean; cropped?: boolean }) {
  const fill = locked ? LOCKED : TROPHY_GOLD;
  return (
    <Svg
      width={cropped ? size * TROPHY_CROP.w / TROPHY_CROP.h : size} height={size}
      viewBox={cropped ? `${TROPHY_CROP.x} ${TROPHY_CROP.y} ${TROPHY_CROP.w} ${TROPHY_CROP.h}` : '0 0 100 100'}
      opacity={locked ? 0.4 : 1}
    >
      {/* Handles */}
      <Path d="M27 17 H14 V27 Q14 43 31 45" stroke={fill} strokeWidth={7} fill="none" strokeLinejoin="round" />
      <Path d="M73 17 H86 V27 Q86 43 69 45" stroke={fill} strokeWidth={7} fill="none" strokeLinejoin="round" />
      {/* Cup, stem, base */}
      <Path d="M24 10 Q37 6.5 50 8.5 Q63 6.5 76 10 L72 40 Q68 61 50 64 Q32 61 28 40 Z" fill={fill} />
      {!locked && <Path d="M71.5 14 L68.5 40 Q65 57 52 62 Q63 55 65 40 L67.5 14 Z" fill={TROPHY_DARK} opacity={0.55} />}
      {!locked && <Path d="M30 12.5 Q50 9.5 70 12.5" stroke={TROPHY_SHINE} strokeWidth={2} fill="none" strokeLinecap="round" />}
      <Rect x={45} y={62} width={10} height={14} fill={fill} />
      <Rect x={31} y={75} width={38} height={10} rx={3} fill={fill} />
      {icon.kind === 'streak' && (
        <SvgText x={50} y={83.5} fontSize={8.5} fontWeight="900" fill={locked ? '#FFFFFF' : TROPHY_DARK} textAnchor="middle">
          {`${icon.weeks} WK`}
        </SvgText>
      )}
      <Glyph icon={icon} />
    </Svg>
  );
}

const MEDAL: Record<BadgeId, { fill: string; edge: string; inner: string; ribbon: string; ribbonLight: string }> = {
  bronze: { fill: '#B97A49', edge: '#74452A', inner: '#F0C08F', ribbon: '#6E3F24', ribbonLight: '#C47F4E' },
  silver: { fill: '#A4B5C4', edge: '#6A7E90', inner: '#EEF3F8', ribbon: '#5F7289', ribbonLight: '#A4B5C4' },
  gold:   { fill: '#D9A537', edge: '#97721E', inner: '#FBE29A', ribbon: '#8F6C1B', ribbonLight: '#D9A537' },
};

export const MEDAL_COLOR: Record<BadgeId, string> = { bronze: MEDAL.bronze.fill, silver: MEDAL.silver.fill, gold: MEDAL.gold.fill };

export function MedalIcon({ badge, size = 40, dim = false, cropped = false }: { badge: BadgeId; size?: number; dim?: boolean; cropped?: boolean }) {
  const c = MEDAL[badge];
  return (
    <Svg
      width={cropped ? size * MEDAL_CROP.w / MEDAL_CROP.h : size} height={size}
      viewBox={cropped ? `${MEDAL_CROP.x} ${MEDAL_CROP.y} ${MEDAL_CROP.w} ${MEDAL_CROP.h}` : '0 0 100 100'}
      opacity={dim ? 0.35 : 1}
    >
      {/* Ribbon tails */}
      <Path d="M31 62 L24 93 L33 91 L39 97 L46 75 Z" fill={c.ribbon} />
      <Path d="M34 70 L31 87 L35 86 L39 75 Z" fill={c.ribbonLight} />
      <Path d="M69 62 L76 93 L67 91 L61 97 L54 75 Z" fill={c.ribbon} />
      <Path d="M66 70 L69 87 L65 86 L61 75 Z" fill={c.ribbonLight} />
      {/* Hexagon */}
      <Path d="M50 7 L81 25 V61 L50 79 L19 61 V25 Z" fill={c.fill} stroke={c.edge} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M50 14.5 L74.5 28.5 V57.5 L50 71.5 L25.5 57.5 V28.5 Z" fill="none" stroke={c.inner} strokeWidth={3} strokeLinejoin="round" />
    </Svg>
  );
}

// Headline wording for a trophy won in a session
function trophyLine(t: Trophy): string {
  if (t.id === 'grade-chaser') return 'New hardest send';
  if (t.id === 'project') return 'Sent a project';
  if (t.id.startsWith('first:')) return `First ${t.title.replace(/^1st | Send$/g, '').toLowerCase()} send`;
  if (t.id.startsWith('climbs:')) return t.id === 'climbs:1' ? 'Logged the first climb' : `Logged climb #${t.id.split(':')[1]}`;
  return t.description;
}

// Best first: new hardest send, project, first sends, climb counts, streaks
const TROPHY_RANK = (t: Trophy) =>
  t.id === 'grade-chaser' ? 0 : t.id === 'project' ? 1 : t.id.startsWith('first:') ? 2 : t.id.startsWith('climbs:') ? 3 : 4;
const BADGE_ORDER: BadgeId[] = ['gold', 'silver', 'bronze'];

type Item = { key: string; trophy?: Trophy; badge?: BadgeId };

// Everything a session earned, best first: trophies, then gold → bronze
export function sessionItems(badges?: BadgeId[], trophies?: Trophy[]): Item[] {
  return [
    ...[...(trophies ?? [])].sort((a, b) => TROPHY_RANK(a) - TROPHY_RANK(b)).map(t => ({ key: t.id, trophy: t })),
    ...[...(badges ?? [])].sort((a, b) => BADGE_ORDER.indexOf(a) - BADGE_ORDER.indexOf(b)).map(b => ({ key: b, badge: b })),
  ];
}

const itemIcon = (it: Item, size: number) =>
  it.trophy ? <TrophyIconView icon={it.trophy.icon} size={size} /> : <MedalIcon badge={it.badge!} size={size} />;

// Stat icons are cropped to their artwork and share one height, so a trophy
// and a medal sit level and the gap between them is exact.
const STAT_ICON = 19;
const STAT_GAP = 3;
// The medal is narrow and its ribbons take up height, so at equal height it
// reads small next to a trophy; a touch bigger looks the same size.
const MEDAL_SCALE = 1.15;

// Stat-row column, Strava-style: "Awards" with the top two icons side by side
// and the total. Takes the card's own stat styles so it lines up.
export function AchievementsStat({ badges, trophies, colors, styles: st }: {
  badges?: BadgeId[]; trophies?: Trophy[]; colors: any;
  styles: { cardStat: any; cardStatNum: any; cardStatLbl: any };
}) {
  const items = sessionItems(badges, trophies);
  if (items.length === 0) return null;
  return (
    <View style={[st.cardStat, { paddingHorizontal: 2 }]}>
      <View style={medalStyles.statRow}>
        <View style={medalStyles.stack}>
          {items.slice(0, 2).map((it, i) => (
            <View key={it.key} style={i > 0 ? { marginLeft: STAT_GAP } : undefined}>
              {it.trophy
                ? <TrophyIconView icon={it.trophy.icon} size={STAT_ICON} cropped />
                : <MedalIcon badge={it.badge!} size={STAT_ICON * MEDAL_SCALE} cropped />}
            </View>
          ))}
        </View>
        <Text style={[st.cardStatNum, { color: colors.textPrimary, marginBottom: 0 }]}>{items.length}</Text>
      </View>
      <Text style={[st.cardStatLbl, { color: colors.textSecondary }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>Awards</Text>
    </View>
  );
}

// One award as a banner row (same height as the streak banner)
function AwardRow({ item, colors, style }: { item: Item; colors: any; style?: any }) {
  const title = item.trophy ? `${item.trophy.title}!` : `${BADGE_INFO[item.badge!].title}!`;
  const sub = item.trophy ? trophyLine(item.trophy) : BADGE_INFO[item.badge!].description;
  return (
    <View style={[medalStyles.strip, { backgroundColor: colors.bgElevated }, style]}>
      {itemIcon(item, 44)}
      <View style={{ flex: 1 }}>
        <Text style={[medalStyles.title, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{title}</Text>
        <Text style={[medalStyles.sub, { color: colors.textSecondary }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{sub}</Text>
      </View>
    </View>
  );
}

// Session detail: every award the session earned, best first. Cards in the
// feed and lists only show the count (AchievementsStat) and the streak banner.
export function SessionAwards({ badges, trophies, colors, style }: {
  badges?: BadgeId[]; trophies?: Trophy[]; colors: any; style?: any;
}) {
  const items = sessionItems(badges, trophies);
  if (items.length === 0) return null;
  return (
    <View style={[{ gap: SPACING.sm }, style]}>
      <Text style={[medalStyles.heading, { color: colors.textMuted }]}>AWARDS</Text>
      {items.map(it => <AwardRow key={it.key} item={it} colors={colors} />)}
    </View>
  );
}

const medalStyles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, borderRadius: 12, height: CARD_BANNER_HEIGHT, paddingHorizontal: SPACING.md },
  title: { fontSize: 14, fontFamily: FONTS.family.bold },
  sub: { fontSize: 13, fontFamily: FONTS.family.regular, marginTop: 1 },
  stack: { flexDirection: 'row', alignItems: 'center' },
  heading: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.semibold, letterSpacing: 0.8 },
  statRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 },
});
