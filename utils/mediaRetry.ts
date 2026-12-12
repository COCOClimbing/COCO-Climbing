// Keeping un-uploaded media moving until it reaches R2.
//
// A clip that fails to upload (the app was backgrounded mid-upload — uploads
// run in a foreground session — or the network dropped) stays as a local
// file:// path. The poster still sees it, from the phone, but friends' feeds
// only show uploaded https:// links, so to them the video never appears. The
// retry used to run only at a cold launch, and iOS keeps the app suspended for
// days, so a failed clip could sit on the phone that long. These helpers let
// the app retry when it comes back to the foreground and a little while after
// a failed upload.

type WithMedia = { mediaUri?: string; mediaUris?: string[] };

// True if any item still holds a local (not yet uploaded) media path
export function hasPendingLocalMedia(items: WithMedia[]): boolean {
  return items.some(x => {
    const uris = x.mediaUris ?? (x.mediaUri ? [x.mediaUri] : []);
    return uris.some(u => !!u && !u.startsWith('http'));
  });
}

// Only the uploaded links, each with its own type. Filtering the links and
// then reading types by the new index gave a photo the type of the video
// before it whenever an earlier item was still local.
export function uploadedMedia(
  uris: string[],
  types: ('photo' | 'video')[] | undefined,
  fallbackType: 'photo' | 'video' = 'photo',
): { uris: string[]; types: ('photo' | 'video')[] } {
  const out = { uris: [] as string[], types: [] as ('photo' | 'video')[] };
  uris.forEach((u, i) => {
    if (!u?.startsWith('http')) return;
    out.uris.push(u);
    out.types.push(types?.[i] ?? fallbackType);
  });
  return out;
}

// Rejects if the promise hasn't settled in time. A stalled native upload or
// compression otherwise held its slot in the in-flight map (and the shared
// re-upload run) forever, so every later retry waited on it and nothing
// uploaded again until the app was killed.
export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer); });
}

// Upload time limits: compressing and sending a 60s clip takes well under
// this on a normal connection
export const VIDEO_UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
export const PHOTO_UPLOAD_TIMEOUT_MS = 90 * 1000;

// Wait before retry number `attempt` (0-based): 30s, 1m, 2m, 5m, then 10m
const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
export function retryDelayMs(attempt: number): number {
  return RETRY_DELAYS_MS[Math.min(Math.max(0, attempt), RETRY_DELAYS_MS.length - 1)];
}

// One timer at a time. schedule() after a failed upload; each run that still
// leaves local media behind schedules the next one, further out. Retries only
// run while the app is in the foreground (a background run would just fail
// again); coming back to the foreground retries straight away (see
// AuthContext) and resets the back-off.
export function createMediaRetryScheduler(deps: {
  run: () => Promise<void>;
  hasPending: () => Promise<boolean>;
  isActive: () => boolean;
  maxAttempts?: number;
}) {
  const maxAttempts = deps.maxAttempts ?? 8;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  async function fire() {
    timer = null;
    if (!deps.isActive()) return; // the next foreground retries instead
    try { await deps.run(); } catch { /* still pending: tried again below */ }
    let pending = false;
    try { pending = await deps.hasPending(); } catch {}
    if (pending) schedule();
    else attempt = 0;
  }

  function schedule() {
    if (timer || attempt >= maxAttempts) return;
    timer = setTimeout(fire, retryDelayMs(attempt));
    attempt += 1;
  }

  return {
    schedule,
    reset() {
      if (timer) clearTimeout(timer);
      timer = null;
      attempt = 0;
    },
    get pendingTimer() { return timer !== null; },
  };
}
