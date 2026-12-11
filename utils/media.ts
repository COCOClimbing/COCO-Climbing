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
