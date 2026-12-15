import { Image as CompressorImage, Video as CompressorVideo } from 'react-native-compressor';
import * as ImagePicker from 'expo-image-picker';
import { Alert, AppState, Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { withTimeout, VIDEO_UPLOAD_TIMEOUT_MS, PHOTO_UPLOAD_TIMEOUT_MS } from './mediaRetry';
import { videoFileForUpload, finishedUploadAccepted, CompressionFailure } from './videoUploadPlan';
import * as Sentry from '@sentry/react-native';

// ─── Picking photos and videos ───────────────────────────────────────────────

export const MAX_VIDEO_SECONDS = 60;

// Options for every photo/video picker: photos and videos, and the camera
// stops recording at the cap.
export const PICKER_OPTIONS = {
  mediaTypes: ['images', 'videos'] as ImagePicker.MediaType[],
  quality: 0.85,
  videoMaxDuration: MAX_VIDEO_SECONDS,
};

// Photo library picker (several at once). On iOS, picked videos come back
// already converted to 720p H.264 .mp4 by Apple's own exporter, in the picker.
// Our compressor failed on 4K/60fps/HDR/HEVC originals (350-500 MB: memory,
// time, HDR colour), so those clips never uploaded; now it only ever shrinks
// a small 720p file. Photos are unaffected; Android ignores the option. The
// camera keeps its default: it records at most 1080p, which compresses fine,
// and its only 720p setting (iFrame) makes files several times bigger.
export async function pickFromLibrary(): Promise<ImagePicker.ImagePickerResult> {
  try {
    return await ImagePicker.launchImageLibraryAsync({
      ...PICKER_OPTIONS,
      allowsMultipleSelection: true,
      videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
    });
  } catch (e) {
    // The conversion failed (or the picker did): the whole pick throws
    Sentry.captureException(e, { tags: { area: 'media_pick' } });
    Alert.alert("Couldn't add that", 'It couldn\'t be prepared for upload. Try trimming the video in Photos, or choose another.');
    return { canceled: true, assets: null };
  }
}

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

async function fileSize(uri: string): Promise<number | null> {
  try {
    const info: any = await FileSystem.getInfoAsync(uri);
    return info.exists && typeof info.size === 'number' ? info.size : null;
  } catch {
    return null;
  }
}

// Sends a video compression failure to Sentry, once per clip and stage per
// app run (the retry timer and foreground retries try the same clip again
// and again). Size, file type and preset show which clips still fail.
const reportedFailures = new Set<string>();
function reportCompressionFailure(uri: string, f: CompressionFailure): void {
  const key = `${uri}|${f.stage}|${f.preset?.maxSize ?? ''}`;
  if (reportedFailures.has(key)) return;
  reportedFailures.add(key);
  const mb = (b: number | null | undefined) => (b == null ? null : Math.round((b / 1048576) * 10) / 10);
  const ext = uri.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? 'unknown';
  const context = {
    level: (f.stage === 'too_large' ? 'error' : 'warning') as 'error' | 'warning',
    tags: { area: 'video_compression', stage: f.stage, source_ext: ext },
    extra: {
      sourceMB: mb(f.sourceBytes),
      outputMB: mb(f.outputBytes),
      preset: f.preset ? `${f.preset.maxSize ?? 'auto'}px @ ${f.preset.bitrate ?? 'auto'}bps` : null,
      error: f.error instanceof Error ? f.error.message : f.error == null ? null : String(f.error),
    },
  };
  Sentry.captureMessage(`Video compression: ${f.stage}`, context);
}

// Shrinks a photo to the same size the log-climb and session screens upload
// (1080px, 60% quality), and a video to about 720p — a 30s clip comes out
// around 5-10 MB instead of 30+. Full-size media is several MB and loads
// seconds behind the rest of a post. A photo that fails to compress goes up
// unchanged; a video that fails is retried smaller and never sent over the
// upload limit (see utils/videoUploadPlan — 4K originals got a 413 forever).
export async function shrinkPhotoForUpload(uri: string, type: 'photo' | 'video'): Promise<string> {
  if (type === 'video') {
    return videoFileForUpload(uri, {
      compress: (u, o) => CompressorVideo.compress(u, o),
      fileSize,
      report: f => reportCompressionFailure(uri, f),
    });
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
  accessToken: string,
  // The clip as stored on the phone, when `uri` is a compressed copy of it
  sourceUri: string = uri,
): Promise<string> {
  if (/\.mp4$/i.test(path)) return uploadVideoFile(uri, path, accessToken, sourceUri);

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
//
// While the app is open the upload runs in a foreground session (a background
// session started with the app open could sit for minutes before sending).
// If the app goes to the background mid-upload — the phone is locked, or the
// user switches apps right after posting — the foreground upload would be cut
// off, so it is cancelled and handed to iOS's background uploader, which keeps
// sending while the app is suspended. A clip whose upload starts while the
// app is already in the background goes straight to the background uploader.
export async function uploadVideoFile(uri: string, path: string, accessToken: string, sourceUri: string = uri): Promise<string> {
  const target = `${WORKER_URL}/upload?path=${encodeURIComponent(path)}`;
  const options = (sessionType: FileSystem.FileSystemSessionType): FileSystem.FileSystemUploadOptions => ({
    httpMethod: 'POST',
    sessionType,
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName: 'file',
    mimeType: 'video/mp4',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (AppState.currentState !== 'active') return backgroundUpload(target, uri, path, sourceUri, options(FileSystem.FileSystemSessionType.BACKGROUND));

  const task = FileSystem.createUploadTask(target, uri, options(FileSystem.FileSystemSessionType.FOREGROUND));
  let handedOff: Promise<string> | null = null;
  const sub = AppState.addEventListener('change', state => {
    if (state !== 'background' || handedOff) return;
    handedOff = backgroundUpload(target, uri, path, sourceUri, options(FileSystem.FileSystemSessionType.BACKGROUND));
    handedOff.catch(() => {}); // awaited below; this only stops an unhandled warning
    task.cancelAsync().catch(() => {});
  });
  try {
    const res = await task.uploadAsync();
    if (res) return parseUploadResult(res);
  } catch (e) {
    if (!handedOff) throw e;
  } finally {
    sub.remove();
  }
  if (handedOff) return handedOff;
  throw new Error('Upload cancelled');
}

function parseUploadResult(res: FileSystem.FileSystemUploadResult): string {
  if (res.status < 200 || res.status >= 300) throw new Error(`Upload failed: ${res.status}`);
  const { url } = JSON.parse(res.body);
  return url as string;
}

// { [path]: { at: started, ms; src: the clip on the phone } }
const BG_UPLOADS_KEY = 'coco_bg_video_uploads';
type BgNote = { at: number; src: string };
const BG_NOTE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function readBgUploads(): Promise<Record<string, BgNote>> {
  try { return JSON.parse((await AsyncStorage.getItem(BG_UPLOADS_KEY)) ?? '{}') ?? {}; } catch { return {}; }
}

async function setBgUpload(path: string, note: BgNote | null): Promise<void> {
  try {
    const all = await readBgUploads();
    if (note == null) delete all[path]; else all[path] = note;
    // Old notes are never needed again
    for (const [k, n] of Object.entries(all)) if (!(Date.now() - n?.at <= BG_NOTE_MAX_AGE_MS)) delete all[k];
    await AsyncStorage.setItem(BG_UPLOADS_KEY, JSON.stringify(all));
  } catch {}
}

async function backgroundUpload(target: string, uri: string, path: string, sourceUri: string, options: FileSystem.FileSystemUploadOptions): Promise<string> {
  // The note stays after success: the app may be suspended again before the
  // link is saved, and the next retry finds the file through it
  await setBgUpload(path, { at: Date.now(), src: sourceUri });
  return parseUploadResult(await FileSystem.uploadAsync(target, uri, options));
}

// Public link of an uploaded file (the worker answers with the same address)
const MEDIA_BASE_URL = 'https://media.cococlimbing.com';

// If a background upload of this clip to this path finished while the app
// wasn't there to hear about it, its link; otherwise null. A note for another
// clip at the same path (a reused slot) doesn't count.
export async function finishedBackgroundUpload(path: string, sourceUri: string): Promise<string | null> {
  const note = (await readBgUploads())[path];
  if (!note || note.src !== sourceUri) return null;
  const startedAt = note.at;
  const url = `${MEDIA_BASE_URL}/${path}`;
  try {
    // Unique query so a cached 404 from before the upload can't answer
    const res = await fetch(`${url}?check=${Date.now()}`, { method: 'HEAD' });
    if (!finishedUploadAccepted(startedAt, res.status, res.headers.get('last-modified'))) return null;
  } catch {
    return null;
  }
  await setBgUpload(path, null);
  return url;
}

// Uploads in flight, by destination path. The session screen and the background
// re-upload both send a session's media to the same path, and used to compress
// and upload the same clip several times at once; a second caller now waits on
// the first one's result instead.
const inFlight = new Map<string, Promise<string>>();

// While a video compresses and uploads, ask iOS for background time, so
// locking the phone or switching apps right after posting doesn't cut the
// upload off at once (it gets about 30s more; anything longer is retried when
// the app comes back). One iOS task covers every video job running.
let backgroundHolders = 0;
async function withBackgroundTime<T>(type: 'photo' | 'video', fn: () => Promise<T>): Promise<T> {
  if (type !== 'video') return fn();
  if (backgroundHolders++ === 0) CompressorVideo.activateBackgroundTask().catch(() => {});
  try {
    return await fn();
  } finally {
    if (--backgroundHolders === 0) CompressorVideo.deactivateBackgroundTask().catch(() => {});
  }
}

export function compressAndUpload(
  uri: string,
  type: 'photo' | 'video',
  path: string,
  accessToken: string
): Promise<string> {
  const running = inFlight.get(path);
  if (running) return running;
  // Time-limited so a stalled compress/upload frees its slot: otherwise every
  // later retry of this file waited on it forever (see utils/mediaRetry)
  const job = withTimeout(
    withBackgroundTime(type, async () => {
      // A background upload from an earlier try may have landed already
      if (type === 'video') {
        const done = await finishedBackgroundUpload(path, uri);
        if (done) return done;
      }
      return uploadMedia(await shrinkPhotoForUpload(uri, type), path, accessToken, uri);
    }),
    type === 'video' ? VIDEO_UPLOAD_TIMEOUT_MS : PHOTO_UPLOAD_TIMEOUT_MS,
    'media upload',
  ).finally(() => inFlight.delete(path));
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

