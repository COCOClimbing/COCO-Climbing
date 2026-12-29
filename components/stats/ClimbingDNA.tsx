import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle, Line, Polygon } from 'react-native-svg';
import { FONTS, SPACING } from '../../utils/theme';
import { useGrow } from './motion';

export type StyleStat = { id: string; label: string; count: number; hardest?: string };

const R = 88;
const HEIGHT = 278;
const LABEL_W = 84;
const LABEL_H = 38;
const BOX = R * 2 + 12; // the radar's square, with room for the corner dots

// Styles that fill the empty corners until enough have been logged
const FILLERS: StyleStat[] = [['crimp', 'Crimp'], ['jug', 'Jug'], ['sloper', 'Sloper'], ['overhang', 'Overhang'], ['technical', 'Technical'], ['balance', 'Balance']]
  .map(([id, label]) => ({ id, label, count: 0 }));

// Radar of the most-logged climb styles. `stats` comes most-climbed first.
export default function ClimbingDNA({ stats, axisOrder, run, width, colors, onPress }: {
  stats: StyleStat[]; axisOrder: string[]; run: boolean; width: number; colors: any; onPress: (id: string) => void;
}) {
  const v = useGrow(run, { duration: 800, delay: 150 });
  const max = stats[0]?.count ?? 1;
  // A fixed order round the web, so the shape doesn't reshuffle as counts change
  const fillers = FILLERS.filter(f => !stats.some(s => s.id === f.id)).slice(0, Math.max(0, 6 - stats.length));
  const axes = [...stats, ...fillers].sort((a, b) => axisOrder.indexOf(a.id) - axisOrder.indexOf(b.id));
  const at = (i: number, r: number, c: number) => {
    const a = -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
    return { x: c + Math.cos(a) * r, y: c + Math.sin(a) * r };
  };
  const ring = (r: number) => axes.map((_, i) => { const p = at(i, r, BOX / 2); return `${p.x},${p.y}`; }).join(' ');
  const pts = axes.map((s, i) => at(i, Math.max(0.07, s.count / max) * R, BOX / 2));
  const boxPos = { position: 'absolute' as const, left: (width - BOX) / 2, top: (HEIGHT - BOX) / 2 };

  return (
    <View>
      <View style={{ height: HEIGHT, width }}>
        <Svg width={BOX} height={BOX} style={boxPos}>
          {[0.25, 0.5, 0.75, 1].map(t => (
            <Polygon key={t} points={ring(R * t)} fill="none" stroke={t === 1 ? colors.textMuted : colors.border} strokeWidth={1} />
          ))}
          {axes.map((s, i) => { const p = at(i, R, BOX / 2); return <Line key={s.id} x1={BOX / 2} y1={BOX / 2} x2={p.x} y2={p.y} stroke={colors.border} strokeWidth={1} />; })}
        </Svg>
        <Animated.View pointerEvents="none" style={[boxPos, { opacity: v, transform: [{ scale: v }] }]}>
          <Svg width={BOX} height={BOX}>
            <Polygon points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill={colors.accent} fillOpacity={0.35} stroke={colors.accent} strokeWidth={2.5} strokeLinejoin="round" />
            {pts.map((p, i) => axes[i].count > 0 && <Circle key={i} cx={p.x} cy={p.y} r={4.5} fill={colors.accent} />)}
          </Svg>
        </Animated.View>
        {axes.map((s, i) => {
          const a = -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
          const x = width / 2 + Math.cos(a) * (R + LABEL_W / 2 - 8);
          const y = HEIGHT / 2 + Math.sin(a) * (R + LABEL_H / 2 + 6);
          return (
            <TouchableOpacity
              key={s.id} onPress={() => onPress(s.id)} disabled={s.count === 0} activeOpacity={0.6}
              style={[styles.label, { left: x - LABEL_W / 2, top: y - LABEL_H / 2 }]}
              accessibilityRole="button" accessibilityLabel={`${s.label}, ${s.count} logged`}
            >
              <Text style={[styles.labelName, { color: colors.textSecondary }]} numberOfLines={1}>{s.label}</Text>
              <Text style={[styles.labelNum, { color: s.count > 0 ? colors.textPrimary : colors.textMuted }]}>{s.count}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <View style={styles.tiles}>
        {stats.slice(0, 3).map((s, i) => (
          <TouchableOpacity
            key={s.id} onPress={() => onPress(s.id)} activeOpacity={0.7}
            style={[styles.tile, { backgroundColor: i === 0 ? colors.accentSoft : colors.bgElevated }]}
            accessibilityRole="button"
          >
            <Text style={[styles.tileTop, { color: i === 0 ? colors.accent : colors.textSecondary }]}>{i === 0 ? 'Most climbed' : `#${i + 1}`}</Text>
            <Text style={[styles.tileName, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>{s.label}</Text>
            <Text style={[styles.tileSub, { color: colors.textSecondary }]} numberOfLines={1}>
              {s.hardest ? `Up to ${s.hardest}` : `${s.count} ${s.count === 1 ? 'climb' : 'climbs'}`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {stats.length < 3 && (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>Tag styles when you log a climb to fill in your shape</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { position: 'absolute', width: LABEL_W, height: LABEL_H, alignItems: 'center', justifyContent: 'center' },
  labelName: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium },
  labelNum: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.heavy, lineHeight: 22 },
  hint: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, textAlign: 'center', marginTop: SPACING.md },
  tiles: { flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.sm },
  tile: { flex: 1, borderRadius: 12, padding: SPACING.md, gap: 2 },
  tileTop: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.semibold },
  tileName: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.bold },
  tileSub: { fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular },
});
