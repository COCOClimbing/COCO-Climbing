// Getting a picked clip under the upload limit.
//
// The worker refuses files over 50 MB (worker/src/index.ts, MAX_UPLOAD_BYTES).
// A 60s clip compressed to ~720p is 5-20 MB, but a 4K/60/HDR original is
// 350-500 MB. When compression failed we used to upload the original anyway:
// the worker answered 413, the post kept the poster's local copy (so it looked
// fine on their phone), and friends never got the video, with every retry
// failing the same way. Now a failed compression is retried at a smaller size,
// and nothing over the limit is ever sent.

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // keep in step with the worker

export type CompressOptions = { compressionMethod: 'manual' | 'auto'; maxSize?: number; bitrate?: number };

// Tried in order: the normal ~720p preset, then a smaller, lighter one that
// needs less memory and time (4K/HDR sources are the ones that fail).
export const VIDEO_PRESETS: CompressOptions[] = [
  { compressionMethod: 'manual', maxSize: 1280, bitrate: 2_500_000 },
  { compressionMethod: 'manual', maxSize: 960, bitrate: 1_500_000 },
];

export class VideoTooLargeError extends Error {
  constructor(bytes: number | null) {
    super(`Video can't be made small enough to upload (${bytes == null ? 'unknown size' : `${Math.round(bytes / 1048576)} MB`})`);
    this.name = 'VideoTooLargeError';
  }
}

// What went wrong compressing a clip, for error reporting. `compress`: the
// compressor threw on a preset; `output`: it gave no usable file, or one still
// over the limit; `too_large`: no preset worked and the original is too big
// (or unreadable) to send, so the clip can't upload.
export type CompressionFailure = {
  stage: 'compress' | 'output' | 'too_large';
  preset?: CompressOptions;
  error?: unknown;
  sourceBytes: number | null;
  outputBytes?: number | null;
};

// The file to upload for a clip: the first preset that compresses to a file
// under the limit, else the original only if it is itself under the limit.
// Throws VideoTooLargeError otherwise (the clip stays local and is retried).
export async function videoFileForUpload(
  uri: string,
  deps: {
    compress: (uri: string, options: CompressOptions) => Promise<string>;
    fileSize: (uri: string) => Promise<number | null>;
    report?: (failure: CompressionFailure) => void;
  },
  presets: CompressOptions[] = VIDEO_PRESETS,
): Promise<string> {
  let source: number | null | undefined; // read once, only when needed
  const sourceBytes = async () => (source === undefined ? (source = await deps.fileSize(uri)) : source);
  const report = async (f: Omit<CompressionFailure, 'sourceBytes'>) => {
    if (!deps.report) return;
    try { deps.report({ ...f, sourceBytes: await sourceBytes() }); } catch { /* never block the upload */ }
  };

  for (const preset of presets) {
    let out: string;
    try {
      out = await deps.compress(uri, preset);
    } catch (error) {
      await report({ stage: 'compress', preset, error });
      continue; // try the next, lighter preset
    }
    const size = await deps.fileSize(out);
    if (size != null && size > 0 && size <= MAX_UPLOAD_BYTES) return out;
    // Unknown, empty or still too big: try the next preset
    await report({ stage: 'output', preset, outputBytes: size });
  }
  const original = await sourceBytes();
  if (original != null && original > 0 && original <= MAX_UPLOAD_BYTES) return uri;
  await report({ stage: 'too_large' });
  throw new VideoTooLargeError(original);
}

// ─── Uploads handed to iOS's background uploader ─────────────────────────────
// A background upload carries on after the app is suspended or even killed,
// but if the app is gone when it finishes, nothing is told the link. Each one
// is noted (path → when it started) so a later retry can check whether the
// file already reached R2 and use it, instead of compressing and sending it
// again. The note's start time guards against an older file at the same path.

const CLOCK_SKEW_MS = 2 * 60 * 1000;

// True if a HEAD of the file's public link shows an upload from this attempt
export function finishedUploadAccepted(
  startedAtMs: number,
  status: number,
  lastModified: string | null,
): boolean {
  if (status !== 200 || !lastModified) return false;
  const modified = Date.parse(lastModified);
  return isFinite(modified) && modified >= startedAtMs - CLOCK_SKEW_MS;
}
