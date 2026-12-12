import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Dimensions, AppState } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { Ionicons } from '@expo/vector-icons';
import { FONTS } from '../utils/theme';
import { useAutoplayVideos, videoAspect, videoTileWidth } from '../utils/media';

// A video in a feed / session photo strip. Plays muted and looping once it's
// mostly on screen (if "Autoplay videos" is on) and pauses when scrolled away or
// the app is backgrounded. Every video that's on screen previews at once, so a
// post with several clips shows them all moving. Tapping opens the full-screen
// viewer with sound.

const VISIBLE_TO_PLAY = 0.6;   // fraction of the tile that must be on screen
const CHECK_MS = 300;

// Each clip's shape once known, so a tile scrolled back into view (or shown on
// another card) starts at the right shape instead of jumping from portrait
const aspectCache = new Map<string, number>();

function formatDuration(sec: number): string {
  if (!sec || !isFinite(sec)) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function FeedVideo({ uri, height, onPress, viewRef, suspended = false }: {
  uri: string;
  height: number;
  onPress: () => void;
  viewRef?: (el: View | null) => void;
  // e.g. while the full-screen viewer is open over the feed
  suspended?: boolean;
}) {
  const autoplay = useAutoplayVideos();
  const boxRef = useRef<View | null>(null);
  // Portrait 9:16 until the real shape is known
  const [aspect, setAspect] = useState<number | null>(() => aspectCache.get(uri) ?? null);
  const width = videoTileWidth(height, aspect);
  useEffect(() => { setAspect(aspectCache.get(uri) ?? null); }, [uri]);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  const [failed, setFailed] = useState(false);

  const player = useVideoPlayer(uri, p => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers'; // muted feed clips never stop the user's music
  });

  useEventListener(player, 'sourceLoad', ({ duration: d, availableVideoTracks }) => {
    setDuration(d);
    const track = availableVideoTracks?.[0]?.size ?? player.videoTrack?.size;
    const known = aspectCache.get(uri);
    if (known) { setAspect(known); return; }
    const apply = (a: number | null) => {
      if (!a) return;
      aspectCache.set(uri, a);
      setAspect(a);
    };
    // The track size ignores the clip's rotation, so take the shape from a small
    // frame grab (it comes out turned the way the clip was filmed)
    player.generateThumbnailsAsync(0, { maxWidth: 96, maxHeight: 96 })
      .then(frames => apply(videoAspect(frames?.[0], track)))
      .catch(() => apply(videoAspect(null, track)));
  });
  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') setFailed(true);
  });

  // Visibility: measure on a short interval (cheap with a handful of videos,
  // and works inside any scroll view without wiring up scroll events)
  useEffect(() => {
    let appActive = AppState.currentState === 'active';
    const sub = AppState.addEventListener('change', s => { appActive = s === 'active'; });

    const tick = () => {
      const el = boxRef.current;
      if (!el) return;
      el.measureInWindow((x, y, w, h) => {
        const win = Dimensions.get('window');
        let frac = 0;
        if (w > 0 && h > 0 && appActive) {
          const visW = Math.max(0, Math.min(x + w, win.width) - Math.max(x, 0));
          const visH = Math.max(0, Math.min(y + h, win.height) - Math.max(y, 0));
          frac = (visW * visH) / (w * h);
        }
        const shouldPlay = autoplay && !suspended && frac >= VISIBLE_TO_PLAY;
        if (playingRef.current !== shouldPlay) {
          playingRef.current = shouldPlay;
          try { shouldPlay ? player.play() : player.pause(); } catch {}
          setPlaying(shouldPlay);
        }
      });
    };
    tick();
    const timer = setInterval(tick, CHECK_MS);
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [autoplay, suspended, player]);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    player.muted = next;
  }

  if (failed) return null;

  return (
    <TouchableOpacity activeOpacity={0.9} onPress={() => { try { player.pause(); } catch {} playingRef.current = false; setPlaying(false); onPress(); }}>
      <View
        ref={el => { boxRef.current = el; viewRef?.(el); }}
        collapsable={false}
        style={[styles.box, { width, height }]}
      >
        <VideoView
          player={player}
          style={{ width, height }}
          contentFit="cover"
          nativeControls={false}
          pointerEvents="none"
        />
        {!playing && (
          <View style={styles.playOverlay} pointerEvents="none">
            <View style={styles.playCircle}>
              <Ionicons name="play" size={22} color="#fff" style={{ marginLeft: 3 }} />
            </View>
          </View>
        )}
        {!uri.startsWith('http') && (
          // Only on this phone so far: friends see it once the upload lands
          <View style={styles.pendingBadge} pointerEvents="none">
            <Ionicons name="cloud-upload-outline" size={11} color="#fff" />
            <Text style={styles.durationText}>Uploading…</Text>
          </View>
        )}
        {duration > 0 && (
          <View style={styles.durationBadge} pointerEvents="none">
            <Text style={styles.durationText}>{formatDuration(duration)}</Text>
          </View>
        )}
        {playing && (
          <TouchableOpacity style={styles.muteBtn} onPress={toggleMute} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={14} color="#fff" />
          </TouchableOpacity>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(128,128,128,0.15)',
  },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  pendingBadge: {
    position: 'absolute',
    left: 8,
    top: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  durationText: {
    color: '#fff',
    fontSize: 11,
    fontFamily: FONTS.family.semibold,
  },
  muteBtn: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
