import { Image as CompressorImage, Video as CompressorVideo } from 'react-native-compressor';
import * as ImagePicker from 'expo-image-picker';
import { Alert, Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

// ─── Picking photos and videos ───────────────────────────────────────────────

export const MAX_VIDEO_SECONDS = 60;

// Options for every photo/video picker: photos and videos, and the camera
// stops recording at the cap.
export const PICKER_OPTIONS = {
  mediaTypes: ['images', 'videos'] as ImagePicker.MediaType[],
  quality: 0.85,
  videoMaxDuration: MAX_VIDEO_SECONDS,
};

export function assetType(asset: ImagePicker.ImagePickerAsset): 'photo' | 'video' {
  return asset.type === 'video' ? 'video' : 'photo';
}

// Library picks can be any length; drop clips over the cap and tell the user.
export function dropLongVideos(assets: ImagePicker.ImagePickerAsset[]): ImagePicker.ImagePickerAsset[] {
  const kept = assets.filter(a => a.type !== 'video' || !a.duration || a.duration <= MAX_VIDEO_SECONDS * 1000 + 500);
  if (kept.length < assets.length) {
    Alert.alert('Video too long', `Videos can be up to ${MAX_VIDEO_SECONDS} seconds. Trim it in Photos and try again.`);
  }
  return kept;
}

// File extension to store a picked file under (videos keep their own, e.g. .mov)
export function localExt(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.type !== 'video') return 'jpg';
  return asset.uri.match(/\.(mp4|mov|m4v)$/i)?.[1]?.toLowerCase() ?? 'mp4';
}

// Extension for the uploaded file — compressed videos are always mp4
export function uploadExt(type: 'photo' | 'video'): string {
  return type === 'video' ? 'mp4' : 'jpg';
}

// ─── Upload ──────────────────────────────────────────────────────────────────

// Our own domain, with HTTP/3 off: iOS uploads over HTTP/3 (workers.dev
// offers it) sent only the headers and failed after 15s.
const WORKER_URL = 'https://upload.cococlimbing.com';

// True if the file exists, isn't empty, and decodes as an image. The
// compressor raises a native exception (not a JS error, so try/catch can't
// stop it) on files it can't open, which closes the whole app — Sentry
// REACT-NATIVE-W. Checking first keeps those files away from it.
async function canOpenImage(uri: string): Promise<boolean> {
  try {
    if (uri.startsWith('file://') || uri.startsWith('/')) {
      const info: any = await FileSystem.getInfoAsync(uri);
      if (!info.exists || !info.size) return false;
    }
    return await new Promise<boolean>(resolve => {
      Image.getSize(uri, (w, h) => resolve(w > 0 && h > 0), () => resolve(false));
    });
  } catch {
    return false;
  }
}

// Shrinks a photo to the same size the log-climb and session screens upload
// (1080px, 60% quality), and a video to about 720p — a 30s clip comes out
// around 5-10 MB instead of 30+. Full-size media is several MB and loads
// seconds behind the rest of a post. Anything that fails to compress goes up
// unchanged.
export async function shrinkPhotoForUpload(uri: string, type: 'photo' | 'video'): Promise<string> {
  if (type === 'video') {
    try {
      return await CompressorVideo.compress(uri, { compressionMethod: 'manual', maxSize: 1280, bitrate: 2_500_000 });
    } catch {
      return uri;
    }
  }
  if (!(await canOpenImage(uri))) return uri;
  try {
    return await CompressorImage.compress(uri, { quality: 0.6, maxWidth: 1080, maxHeight: 1080 });
  } catch {
    return uri;
  }
}

export async function uploadMedia(
  uri: string,
  path: string,
  accessToken: string
): Promise<string> {
  if (/\.mp4$/i.test(path)) return uploadVideoFile(uri, path, accessToken);

  const formData = new FormData();
  formData.append('file', { uri, name: 'upload.jpg', type: 'image/jpeg' } as any);

  const res = await fetch(`${WORKER_URL}/upload?path=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: formData,
  });

  if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
  const { url } = await res.json();
  return url as string;
}

// Videos go up with the native uploader, which streams the file from disk —
// fetch + FormData stalled on video files and never reached the worker.
async function uploadVideoFile(uri: string, path: string, accessToken: string): Promise<string> {
  const res = await FileSystem.uploadAsync(`${WORKER_URL}/upload?path=${encodeURIComponent(path)}`, uri, {
    httpMethod: 'POST',
    // The default background session lets iOS defer the upload for minutes
    sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName: 'file',
    mimeType: 'video/mp4',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Upload failed: ${res.status}`);
  const { url } = JSON.parse(res.body);
  return url as string;
}

// Uploads in flight, by destination path. The session screen and the background
// re-upload both send a session's media to the same path, and used to compress
// and upload the same clip several times at once; a second caller now waits on
// the first one's result instead.
const inFlight = new Map<string, Promise<string>>();

export function compressAndUpload(
  uri: string,
  type: 'photo' | 'video',
  path: string,
  accessToken: string
): Promise<string> {
  const running = inFlight.get(path);
  if (running) return running;
  const job = (async () => uploadMedia(await shrinkPhotoForUpload(uri, type), path, accessToken))()
    .finally(() => inFlight.delete(path));
  inFlight.set(path, job);
  return job;
}

export async function deleteMedia(
  path: string,
  accessToken: string
): Promise<void> {
  await fetch(`${WORKER_URL}/delete?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function listMediaKeys(accessToken: string): Promise<string[]> {
  try {
    const res = await fetch(`${WORKER_URL}/list`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return [];
    const { keys } = await res.json();
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
}
