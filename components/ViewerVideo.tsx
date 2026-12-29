import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, PanResponder, StyleSheet } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { Ionicons } from '@expo/vector-icons';
import { FONTS } from '../utils/theme';

const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;
const VIDEO_HEIGHT_RATIO = 0.8; // same box a photo is fit into
const HIDE_CONTROLS_MS = 2500;

function formatTime(sec: number): string {
  if (!sec || !isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// One video page of the full-screen viewer, with sound, playing only while it's
// the page on screen. Pinch to zoom (native iOS ScrollView zoom, like photos),
// pan while zoomed, double-tap to zoom in on that spot / back out. The controls
// (play/pause, scrubber) sit outside the zooming area so they stay put; a tap
// shows or hides them.
export default function ViewerVideo({ uri, width, height, active }: { uri: string; width: number; height: number; active: boolean }) {
  const scrollRef = useRef<ScrollView>(null);
  const [zoomed, setZoomed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controls, setControls] = useState(true);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const player = useVideoPlayer(uri, p => {
    p.loop = true;
    p.muted = false;
    p.timeUpdateEventInterval = 0.25;
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => setPlaying(isPlaying));
  useEventListener(player, 'timeUpdate', ({ currentTime }) => setTime(currentTime));
  useEventListener(player, 'sourceLoad', ({ duration: d }) => setDuration(d));

  useEffect(() => {
    try { active ? player.play() : player.pause(); } catch {}
    if (!active) {
      // Back to un-zoomed when swiped away
      (scrollRef.current?.getScrollResponder() as any)?.scrollResponderZoomTo({ x: 0, y: 0, width, height, animated: false });
    }
  }, [active, player]);

  // Controls fade away while it plays; they stay while paused or scrubbing
  function showControls() {
    setControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControls(false), HIDE_CONTROLS_MS);
  }
  useEffect(() => {
    if (playing && scrubbing === null) showControls();
    else if (hideTimer.current) { clearTimeout(hideTimer.current); setControls(true); }
  }, [playing, scrubbing === null]);
  useEffect(() => () => { if (hideTimer.current) clearTimeout(hideTimer.current); }, []);

  function togglePlay() {
    try { playing ? player.pause() : player.play(); } catch {}
    showControls();
  }

  // Native recognizers: a JS tap timer misses the second tap once the ScrollView is
  // zoomed. The single tap waits for the double tap to fail.
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .runOnJS(true)
    .onEnd((e, success) => {
      if (!success) return;
      const responder = scrollRef.current?.getScrollResponder() as any;
      if (zoomed) {
        responder?.scrollResponderZoomTo({ x: 0, y: 0, width, height, animated: true });
      } else {
        const w = width / DOUBLE_TAP_ZOOM;
        const h = height / DOUBLE_TAP_ZOOM;
        responder?.scrollResponderZoomTo({ x: e.x - w / 2, y: e.y - h / 2, width: w, height: h, animated: true });
      }
    });
  const singleTap = Gesture.Tap()
    .runOnJS(true)
    .requireExternalGestureToFail(doubleTap)
    .onEnd((_e, success) => {
      if (!success) return;
      if (controls) setControls(false);
      else showControls();
    });

  // Scrubber: drag (or tap) anywhere along the bar to jump there
  const barWidth = width - 40 - 32 - 84 - 18; // side padding, play button, time labels, gaps
  const barLeft = useRef(0);
  const barRef = useRef<View>(null);
  const durationRef = useRef(0);
  durationRef.current = duration;
  const scrubAt = (pageX: number) => {
    const f = Math.max(0, Math.min(1, (pageX - barLeft.current) / barWidth));
    return f * durationRef.current;
  };
  const scrubber = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const x = e.nativeEvent.pageX;
      barRef.current?.measureInWindow(left => { barLeft.current = left; setScrubbing(scrubAt(x)); });
    },
    onPanResponderMove: e => setScrubbing(scrubAt(e.nativeEvent.pageX)),
    onPanResponderRelease: e => {
      const t = scrubAt(e.nativeEvent.pageX);
      try { player.currentTime = t; } catch {}
      setTime(t);
      setScrubbing(null);
    },
    onPanResponderTerminate: () => setScrubbing(null),
  })).current;

  const shownTime = scrubbing ?? time;
  const fraction = duration > 0 ? Math.min(1, shownTime / duration) : 0;

  return (
    <View style={{ width, height }}>
      <GestureHandlerRootView style={{ width, height }}>
        <ScrollView
          ref={scrollRef}
          style={{ width, height }}
          contentContainerStyle={{ width, height }}
          maximumZoomScale={MAX_ZOOM}
          minimumZoomScale={1}
          bouncesZoom
          centerContent
          alwaysBounceVertical={false}
          alwaysBounceHorizontal={false}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          onScroll={e => {
            const z = e.nativeEvent.zoomScale > 1.01;
            if (z !== zoomed) setZoomed(z);
          }}
          scrollEventThrottle={16}
        >
          <GestureDetector gesture={Gesture.Exclusive(doubleTap, singleTap)}>
            <View collapsable={false} style={{ width, height, justifyContent: 'center' }}>
              <VideoView
                player={player}
                style={{ width, height: height * VIDEO_HEIGHT_RATIO }}
                contentFit="contain"
                nativeControls={false}
                pointerEvents="none"
              />
            </View>
          </GestureDetector>
        </ScrollView>
      </GestureHandlerRootView>

      {controls && (
        <>
          <TouchableOpacity
            style={[styles.bigPlay, { left: width / 2 - 32, top: height / 2 - 32 }]}
            onPress={togglePlay}
            activeOpacity={0.8}
          >
            <Ionicons name={playing ? 'pause' : 'play'} size={30} color="#fff" style={{ marginLeft: playing ? 0 : 4 }} />
          </TouchableOpacity>
          <View style={styles.bar}>
            <TouchableOpacity onPress={togglePlay} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={styles.smallPlay}>
              <Ionicons name={playing ? 'pause' : 'play'} size={20} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.time}>{formatTime(shownTime)}</Text>
            <View ref={barRef} collapsable={false} style={[styles.track, { width: barWidth }]} {...scrubber.panHandlers}>
              <View style={styles.trackLine}>
                <View style={[styles.trackFill, { width: `${fraction * 100}%` }]} />
              </View>
              <View style={[styles.knob, { left: fraction * barWidth - 7 }, scrubbing !== null && styles.knobHeld]} />
            </View>
            <Text style={styles.time}>{formatTime(duration)}</Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bigPlay: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bar: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 76,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  smallPlay: {
    width: 32,
    alignItems: 'center',
  },
  time: {
    width: 42,
    color: 'rgba(255,255,255,0.9)',
    fontSize: 12,
    fontFamily: FONTS.family.medium,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  track: {
    height: 44,
    justifyContent: 'center',
  },
  trackLine: {
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  trackFill: {
    height: 3,
    backgroundColor: '#fff',
  },
  knob: {
    position: 'absolute',
    top: 15,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#fff',
  },
  knobHeld: {
    transform: [{ scale: 1.3 }],
  },
});
