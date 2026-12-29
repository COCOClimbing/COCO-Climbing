import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

// Uploaded videos are stored as .mp4 (see cloudSync), and local picks keep
// their .mov/.mp4/.m4v extension, so the URL alone says which tiles are video.
export function isVideoUri(uri: string): boolean {
  return /\.(mp4|mov|m4v)(\?|#|$)/i.test(uri);
}

// Title and message for the long-press "Remove" prompt, worded for photo or video
export function removeMediaPrompt(type: 'photo' | 'video', suffix = ''): [string, string] {
  const noun = type === 'video' ? 'video' : 'photo';
  return [`Remove ${noun === 'video' ? 'Video' : 'Photo'}`, `Remove this ${noun}${suffix}?`];
}

// ─── "Autoplay videos" setting (per device, on by default) ───────────────────

const AUTOPLAY_KEY = 'pref_autoplay_videos';
let autoplay = true;
let loaded = false;
const listeners = new Set<(v: boolean) => void>();

async function loadAutoplay(): Promise<boolean> {
  if (loaded) return autoplay;
  try {
    const raw = await AsyncStorage.getItem(AUTOPLAY_KEY);
    autoplay = raw === null ? true : raw === 'true';
  } catch {}
  loaded = true;
  return autoplay;
}

export async function setAutoplayVideos(value: boolean): Promise<void> {
  autoplay = value;
  loaded = true;
  listeners.forEach(l => l(value));
  try { await AsyncStorage.setItem(AUTOPLAY_KEY, String(value)); } catch {}
}

export function useAutoplayVideos(): boolean {
  const [value, setValue] = useState(autoplay);
  useEffect(() => {
    let alive = true;
    loadAutoplay().then(v => { if (alive) setValue(v); });
    listeners.add(setValue);
    return () => { alive = false; listeners.delete(setValue); };
  }, []);
  return value;
}

// ─── Feed video tile shape ───────────────────────────────────────────────────

type Size = { width: number; height: number } | null | undefined;

function validSize(s: Size): s is { width: number; height: number } {
  return !!s && s.width > 0 && s.height > 0 && isFinite(s.width) && isFinite(s.height);
}

// The shape a clip shows in, as width / height. A track's size is the raw
// pixel size, before the rotation iPhones store on portrait clips (a portrait
// clip is often 1920x1080 turned 90°), so it would make portrait clips look
// landscape. A frame grabbed from the video comes out already turned, so its
// size wins; the track size is only a fallback.
export function videoAspect(frame: Size, track: Size): number | null {
  if (validSize(frame)) return frame.width / frame.height;
  if (validSize(track)) return track.width / track.height;
  return null;
}

// Tile width for a fixed-height feed tile: portrait 9:16 until the shape is
// known, and very wide clips capped at 3:2.
export function videoTileWidth(height: number, aspect: number | null | undefined): number {
  const a = aspect && aspect > 0 && isFinite(aspect) ? aspect : 9 / 16;
  return Math.round(Math.min(height * a, height * 1.5));
}
