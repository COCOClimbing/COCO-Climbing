import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { FONTS } from '../../utils/theme';
import { Route } from '../../utils/statsView';
import { motionReduced, useGrow } from './motion';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const H = 300;

type P = { x: number; y: number };

// Smooth curve through the points (Catmull-Rom as béziers)
function curve(p: P[]): string {
  let d = `M${p[0].x} ${p[0].y}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c;
    d += `C${b.x + (c.x - a.x) / 6} ${b.y + (c.y - a.y) / 6} ${c.x - (e.x - b.x) / 6} ${c.y - (e.y - b.y) / 6} ${c.x} ${c.y}`;
  }
  return d;
}

// A mountain with a route up it: a bolt for each grade sent, the hardest at
// the summit, and a dashed line on to the next grade.
export default function SummitRoute({ route, run, width: W, dark, colors }: {
  route: Route; run: boolean; width: number; dark: boolean; colors: any;
}) {
  const line = useGrow(run, { duration: 1300, delay: 200, native: false });
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!run || motionReduced()) return;
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 2000, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [run]);

  const base: P = { x: W * 0.07, y: H - 8 };
  const peak: P = { x: W * 0.58, y: 104 };
  const next: P = { x: W * 0.8, y: 42 };
  const n = route.steps.length;
  const nodes: P[] = route.steps.map((_, i) => {
    const t = (i + 1) / n;
    const wobble = i === n - 1 ? 0 : (i % 2 ? 7 : -7);
    return { x: base.x + (peak.x - base.x) * t + wobble, y: base.y + (peak.y - base.y) * t };
  });
  const pts = [base, ...nodes];
  const length = 1.15 * pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);

  const rock = dark
    ? { sky: colors.bg, glow: colors.accent, far: '#2A2624', face1: '#4A433E', face2: '#211E1C', shade: '#000000', text: '#F0EDE8', sub: '#B5AFA6' }
    : { sky: colors.bg, glow: '#F2B482', far: '#E3D6CA', face1: '#A08C7C', face2: '#5E5048', shade: '#2E2520', text: '#1A1A18', sub: '#66665E' };
  const x = (f: number) => W * f;

  return (
    <View style={{ width: W, height: H }} accessible accessibilityLabel={
      `Hardest send ${route.steps[n - 1].grade}.` + (route.frontier ? ` Next up ${route.frontier.grade}.` : '')
    }>
      <Svg width={W} height={H}>
        <Defs>
          <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={rock.sky} />
            <Stop offset="0.75" stopColor={rock.glow} stopOpacity={dark ? 0.28 : 0.5} />
            <Stop offset="1" stopColor={rock.glow} stopOpacity={dark ? 0.4 : 0.7} />
          </LinearGradient>
          <LinearGradient id="face" x1="0.3" y1="0" x2="0.6" y2="1">
            <Stop offset="0" stopColor={rock.face1} />
            <Stop offset="1" stopColor={rock.face2} />
          </LinearGradient>
        </Defs>
        <Rect width={W} height={H} fill={rock.sky} />
        <Rect width={W} height={H} fill="url(#sky)" />
        {/* Higher peak behind, where the next grade waits */}
        <Path fill={rock.far} d={`M${x(0.42)} ${H}L${x(0.6)} 142L${x(0.67)} 112L${x(0.72)} 78L${next.x} ${next.y + 2}L${x(0.86)} 74L${x(0.91)} 86L${W} 132V${H}Z`} />
        {/* The face climbed so far */}
        <Path fill="url(#face)" d={`M0 ${H}L${x(0.05)} 276L${x(0.13)} 258L${x(0.2)} 226L${x(0.28)} 208L${x(0.34)} 174L${x(0.43)} 152L${x(0.49)} 120L${peak.x} ${peak.y - 2}L${x(0.66)} 128L${x(0.71)} 134L${x(0.8)} 176L${x(0.88)} 190L${W} 236V${H}Z`} />
        <G fill={rock.shade} fillOpacity={0.2}>
          <Path d={`M${peak.x} ${peak.y - 2}L${x(0.66)} 128L${x(0.71)} 134L${x(0.8)} 176L${x(0.88)} 190L${W} 236V${H}H${x(0.62)}L${x(0.69)} 236L${x(0.61)} 188L${x(0.64)} 150Z`} />
          <Path d={`M${x(0.43)} 152L${x(0.47)} 196L${x(0.41)} 238L${x(0.46)} ${H}H${x(0.36)}L${x(0.34)} 244L${x(0.4)} 200Z`} />
        </G>
        {route.frontier && (
          <Path d={curve([peak, { x: x(0.67), y: 92 }, { x: x(0.73), y: 62 }, next])} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeDasharray={[5, 5]} strokeLinecap="round" />
        )}
        <AnimatedPath
          d={curve(pts)} fill="none" stroke={colors.accent} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round"
          strokeDasharray={[length, length]}
          strokeDashoffset={line.interpolate({ inputRange: [0, 1], outputRange: [length, 0] }) as any}
        />
        {nodes.slice(0, -1).map((p, i) => (
          <G key={route.steps[i].grade}>
            <Circle cx={p.x} cy={p.y} r={5.5} fill="#FFF4EA" stroke={colors.accent} strokeWidth={2.5} />
            <SvgText x={p.x - 24} y={p.y - 6} textAnchor="end" fontSize={13} fontFamily={FONTS.family.bold} fill={rock.text}>{route.steps[i].grade}</SvgText>
          </G>
        ))}
        <SvgText x={peak.x - 20} y={peak.y - 16} textAnchor="end" fontSize={26} fontFamily={FONTS.family.heavy} fill={rock.text}>{route.steps[n - 1].grade}</SvgText>
        <SvgText x={peak.x - 20} y={peak.y} textAnchor="end" fontSize={11} fontFamily={FONTS.family.medium} fill={rock.sub}>Hardest send</SvgText>
        {route.frontier && (
          <>
            <Circle cx={next.x} cy={next.y} r={7} fill={rock.sky} stroke={colors.accent} strokeWidth={3} />
            <SvgText x={next.x - 16} y={next.y - 8} textAnchor="end" fontSize={17} fontFamily={FONTS.family.heavy} fill={rock.text}>{route.frontier.grade}</SvgText>
            <SvgText x={next.x - 16} y={next.y + 6} textAnchor="end" fontSize={11} fontFamily={FONTS.family.medium} fill={rock.sub}>
              {route.frontier.tries > 0 ? `Next up · ${route.frontier.tries} logged` : 'Next up'}
            </SvgText>
          </>
        )}
      </Svg>
      <Animated.View pointerEvents="none" style={[styles.dot, {
        left: peak.x - 10, top: peak.y - 10, backgroundColor: colors.accent,
        opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
        transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }],
      }]} />
      <View pointerEvents="none" style={[styles.dot, { left: peak.x - 10, top: peak.y - 10, backgroundColor: colors.accent, borderWidth: 3, borderColor: '#FFF4EA' }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', width: 20, height: 20, borderRadius: 10 },
});
