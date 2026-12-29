import React from 'react';
import { View, Image, StyleSheet, StyleProp, ImageStyle, ViewStyle } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { isVideoUri } from '../utils/media';

// A photo or video thumbnail. Videos show their first frame (paused, muted)
// with a small play badge; tapping is up to the parent, which opens the viewer.
export default function MediaThumb({ uri, type, style, viewRef }: {
  uri: string;
  // Known type wins (local files); otherwise go by the URL
  type?: 'photo' | 'video';
  style: StyleProp<ImageStyle>;
  viewRef?: (el: any) => void;
}) {
  const isVideo = type ? type === 'video' : isVideoUri(uri);
  if (!isVideo) {
    return <Image ref={viewRef} source={{ uri }} style={style} resizeMode="cover" />;
  }
  return <VideoThumb uri={uri} style={style as StyleProp<ViewStyle>} viewRef={viewRef} />;
}

function VideoThumb({ uri, style, viewRef }: { uri: string; style: StyleProp<ViewStyle>; viewRef?: (el: any) => void }) {
  const player = useVideoPlayer(uri, p => { p.muted = true; });
  return (
    <View ref={viewRef} collapsable={false} style={[style, styles.clip]}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} pointerEvents="none" />
      <View style={styles.badge} pointerEvents="none">
        <Ionicons name="play" size={12} color="#fff" style={{ marginLeft: 1 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
    backgroundColor: 'rgba(128,128,128,0.15)',
  },
  badge: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
