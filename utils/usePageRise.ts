import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { motionReduced } from '../components/stats/motion';

// A page's content fades in while easing up a little each time the page opens,
// the same move the Stats sections make (Reveal in components/stats/motion).
// Pass whether the content is on screen and loaded; put the returned style on
// an Animated.View around it, leaving out bars that should stay put.
export function usePageRise(showing: boolean) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // Back to the start while hidden, ready for the next time
    if (!showing) { v.setValue(0); return; }
    if (motionReduced()) { v.setValue(1); return; }
    v.setValue(0);
    // Wait for the page to mount, along with the cover over it (app/_layout.tsx)
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      });
    });
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
  }, [showing, v]);
  return useRef({
    flex: 1,
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
  }).current;
}
