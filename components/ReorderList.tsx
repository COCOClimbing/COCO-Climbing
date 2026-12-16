import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, View } from 'react-native';
import * as Haptics from 'expo-haptics';

// A list you rearrange by long-pressing a row and dragging it. Built on
// PanResponder + Animated (no Reanimated), so it ships as a JS update.
//
// How the gesture works: the row's own Touchable fires onLongPress, which calls
// startDrag. The finger is still down, so the next move is captured here (the
// capture phase runs before the row's Touchable or SwipeToDelete) and the row
// follows the finger. Lifting without moving ends the drag via endPress.
//
// Dropping without a flicker: the new order and the end of the drag go into
// one render (the list keeps its own copy of the order until the parent's
// catches up), and the offsets are JS-driven so they leave with that render
// instead of being reset natively a frame early.
//
// Auto-scroll: holding the row near the top or bottom of the screen scrolls the
// page (it's locked while dragging) a little each frame, faster the closer to
// the edge, and the row moves with it so it stays under the finger.

export interface AutoScroll {
  scrollTo: (y: number) => void;
  // Current offset, content height and visible height of the scroll view
  metrics: () => { offset: number; contentH: number; viewH: number };
  topInset?: number;     // screen space covered at the top (header)
  bottomInset?: number;  // and at the bottom (tab bar)
}

const EDGE = 90;        // how close to an edge (px) before it scrolls
const MAX_SPEED = 14;   // px per frame right at the edge

export interface DragControls {
  startDrag: () => void;   // pass as the row's onLongPress
  endPress: () => void;    // pass as the row's onPressOut
  dragging: boolean;       // this row is the one being dragged
  active: boolean;         // some row is being dragged (e.g. to disable swipes)
}

interface Props<T> {
  items: T[];
  keyOf: (item: T) => string;
  renderItem: (item: T, controls: DragControls) => React.ReactNode;
  onReorder: (items: T[]) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  autoScroll?: AutoScroll;
}

interface Row { y: number; h: number }

export default function ReorderList<T>({ items: propItems, keyOf, renderItem, onReorder, onDragStart, onDragEnd, autoScroll }: Props<T>) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  // The order just dropped, shown until the parent's items arrive in that order
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const items = useMemo(() => {
    if (!localOrder) return propItems;
    const pos = new Map(localOrder.map((k, i) => [k, i]));
    if (propItems.length !== localOrder.length || propItems.some(it => !pos.has(keyOf(it)))) return propItems;
    return [...propItems].sort((a, b) => pos.get(keyOf(a))! - pos.get(keyOf(b))!);
  }, [propItems, localOrder]);
  useEffect(() => {
    if (localOrder && propItems.map(keyOf).join('|') === localOrder.join('|')) setLocalOrder(null);
  }, [propItems, localOrder]);
  const dragKeyRef = useRef<string | null>(null);
  const layout = useRef(new Map<string, Row>());
  const dragY = useRef(new Animated.Value(0)).current;
  const shifts = useRef(new Map<string, Animated.Value>());
  const targetRef = useRef(-1);
  const grantedRef = useRef(false);
  const settlingRef = useRef(false);

  // Latest props for the PanResponder, which is built once
  const itemsRef = useRef(items); itemsRef.current = items;
  const cbRef = useRef({ onReorder, onDragStart, onDragEnd, keyOf, autoScroll });
  cbRef.current = { onReorder, onDragStart, onDragEnd, keyOf, autoScroll };

  // Auto-scroll state: finger position, how far the page has scrolled since
  // the drag began (added to the row's offset), and the running frame loop
  const fingerY = useRef(0);
  const lastDy = useRef(0);
  const scrolled = useRef(0);
  const scrollBase = useRef(0);  // page offset when the drag began (onScroll lags a frame behind scrollTo)
  const frame = useRef<number | null>(null);

  const shiftOf = (key: string) => {
    let v = shifts.current.get(key);
    if (!v) { v = new Animated.Value(0); shifts.current.set(key, v); }
    return v;
  };

  const keys = () => itemsRef.current.map(cbRef.current.keyOf);

  function stopAutoScroll() {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }

  // How far the row has moved in the list: finger travel plus page scroll,
  // kept inside the list so it can't be pulled up over what sits above it
  // (the graph) or down past what follows it (Load preset)
  const moved = () => {
    const d = lastDy.current + scrolled.current;
    const ks = keys();
    const me = layout.current.get(dragKeyRef.current ?? '');
    const first = layout.current.get(ks[0]);
    const last = layout.current.get(ks[ks.length - 1]);
    if (!me || !first || !last) return d;
    return Math.max(first.y - me.y, Math.min(last.y + last.h - (me.y + me.h), d));
  };

  function track() {
    const t = targetFor(moved());
    if (t !== targetRef.current) {
      targetRef.current = t;
      applyShifts(keys().indexOf(dragKeyRef.current!), t);
      Haptics.selectionAsync().catch(() => {});
    }
  }

  function autoScrollTick() {
    frame.current = null;
    const as = cbRef.current.autoScroll;
    if (!as || !dragKeyRef.current || settlingRef.current) return;
    const screenH = Dimensions.get('window').height;
    const top = (as.topInset ?? 0) + EDGE;
    const bottom = screenH - (as.bottomInset ?? 0) - EDGE;
    const y = fingerY.current;
    let speed = 0;
    if (y < top) speed = -MAX_SPEED * Math.min(1, (top - y) / EDGE);
    else if (y > bottom) speed = MAX_SPEED * Math.min(1, (y - bottom) / EDGE);
    if (speed !== 0) {
      const { contentH, viewH } = as.metrics();
      const offset = scrollBase.current + scrolled.current;
      const next = Math.max(0, Math.min(Math.max(0, contentH - viewH), offset + speed));
      const step = next - offset;
      if (Math.abs(step) >= 0.5) {
        as.scrollTo(next);
        scrolled.current += step;
        dragY.setValue(moved());
        track();
      }
    }
    frame.current = requestAnimationFrame(autoScrollTick);
  }

  function finish(newOrder?: string[]) {
    stopAutoScroll();
    dragKeyRef.current = null;
    grantedRef.current = false;
    targetRef.current = -1;
    settlingRef.current = false;
    // Same render: rows take their new places and lose their offsets together
    if (newOrder) setLocalOrder(newOrder);
    setDragKey(null);
    cbRef.current.onDragEnd?.();
  }

  // Offsets go back to zero only after the rows have stopped using them
  useEffect(() => {
    if (dragKey !== null) return;
    dragY.setValue(0);
    shifts.current.forEach(v => v.setValue(0));
  }, [dragKey]);

  function startDrag(key: string) {
    if (dragKeyRef.current || settlingRef.current || itemsRef.current.length < 2) return;
    dragKeyRef.current = key;
    grantedRef.current = false;
    targetRef.current = keys().indexOf(key);
    lastDy.current = 0;
    scrolled.current = 0;
    dragY.setValue(0);
    setDragKey(key);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    cbRef.current.onDragStart?.();
  }

  // Released without dragging: the press ends before this list ever takes the
  // touch. A drag that did start also ends the row's press (when the touch moves
  // here), so wait a moment and only cancel if no drag began.
  function endPress(key: string) {
    setTimeout(() => {
      if (dragKeyRef.current === key && !grantedRef.current && !settlingRef.current) finish();
    }, 60);
  }

  // Where the dragged row would land, given how far it has moved. It passes a
  // neighbour once its leading edge (top going up, bottom going down) crosses
  // that row's middle, so the first and last spots are easy to reach: half a
  // card past the end row is enough, not a whole card.
  function targetFor(dy: number): number {
    const ks = keys();
    const from = ks.indexOf(dragKeyRef.current!);
    const me = layout.current.get(dragKeyRef.current!);
    if (from < 0 || !me) return from;
    const top = me.y + dy;
    const bottom = me.y + me.h + dy;
    const mid = (k: string) => { const r = layout.current.get(k); return r ? r.y + r.h / 2 : null; };
    let to = from;
    if (dy < 0) {
      for (let i = from - 1; i >= 0; i--) { const m = mid(ks[i]); if (m != null && top < m) to = i; else break; }
    } else if (dy > 0) {
      for (let i = from + 1; i < ks.length; i++) { const m = mid(ks[i]); if (m != null && bottom > m) to = i; else break; }
    }
    return to;
  }

  function applyShifts(from: number, to: number) {
    const ks = keys();
    const h = layout.current.get(ks[from])?.h ?? 0;
    ks.forEach((k, i) => {
      if (i === from) return;
      const toValue = from < to && i > from && i <= to ? -h : to < from && i >= to && i < from ? h : 0;
      Animated.timing(shiftOf(k), { toValue, duration: 140, useNativeDriver: false }).start();
    });
  }

  function drop() {
    stopAutoScroll();
    const ks = keys();
    const from = ks.indexOf(dragKeyRef.current ?? '');
    const to = targetRef.current;
    if (from < 0 || to < 0 || to === from) {
      settlingRef.current = true;
      Animated.timing(dragY, { toValue: 0, duration: 120, useNativeDriver: false }).start(() => finish());
      return;
    }
    // Slide into the gap, then commit the new order
    let offset = 0;
    if (to > from) for (let i = from + 1; i <= to; i++) offset += layout.current.get(ks[i])?.h ?? 0;
    else for (let i = to; i < from; i++) offset -= layout.current.get(ks[i])?.h ?? 0;
    settlingRef.current = true;
    Animated.timing(dragY, { toValue: offset, duration: 120, useNativeDriver: false }).start(() => {
      const next = [...itemsRef.current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      finish(next.map(cbRef.current.keyOf));
      cbRef.current.onReorder(next);
      Haptics.selectionAsync().catch(() => {});
    });
  }

  const responder = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: () => !!dragKeyRef.current && !settlingRef.current,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (_, g) => {
      grantedRef.current = true;
      fingerY.current = g.y0;
      scrollBase.current = cbRef.current.autoScroll?.metrics().offset ?? 0;
      if (frame.current == null) frame.current = requestAnimationFrame(autoScrollTick);
    },
    onPanResponderMove: (_, g) => {
      if (!dragKeyRef.current) return;
      lastDy.current = g.dy;
      fingerY.current = g.moveY;
      dragY.setValue(moved());
      track();
    },
    onPanResponderRelease: () => drop(),
    onPanResponderTerminate: () => drop(),
  })).current;

  useEffect(() => stopAutoScroll, []);

  // Rows removed while not dragging: forget their layout
  useEffect(() => {
    const live = new Set(items.map(keyOf));
    for (const k of [...layout.current.keys()]) if (!live.has(k)) { layout.current.delete(k); shifts.current.delete(k); }
  }, [items]);

  return (
    <View {...responder.panHandlers}>
      {items.map(item => {
        const key = keyOf(item);
        const dragging = key === dragKey;
        return (
          <Animated.View
            key={key}
            onLayout={e => { const { y, height } = e.nativeEvent.layout; layout.current.set(key, { y, h: height }); }}
            style={dragging ? {
              zIndex: 10,
              transform: [{ translateY: dragY }, { scale: 1.03 }],
              shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            } : dragKey !== null ? { transform: [{ translateY: shiftOf(key) }] } : null}
          >
            {renderItem(item, {
              startDrag: () => startDrag(key),
              endPress: () => endPress(key),
              dragging,
              active: dragKey !== null,
            })}
          </Animated.View>
        );
      })}
    </View>
  );
}
