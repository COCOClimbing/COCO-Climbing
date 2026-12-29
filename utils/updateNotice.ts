// When the "new version of COCO" banner shows. It ships over the air to the
// App Store builds before 1.1.7, which can't get 1.1.7's native features any other way.

export const NOTICE_VERSION = '1.1.7';
export const NOTICE_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

function isOlder(version: string, than: string): boolean {
  const a = version.split('.').map(Number);
  const b = than.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

// installed: the App Store version on the phone. dismissedAt: when the banner
// was last closed (ms), null if never.
export function shouldShowUpdateNotice(installed: string | null, dismissedAt: number | null, now: number): boolean {
  if (!installed || !isOlder(installed, NOTICE_VERSION)) return false;
  if (!dismissedAt) return true;
  // A dismissal in the future means the phone's clock was changed; ignore it
  return now < dismissedAt || now - dismissedAt >= NOTICE_SNOOZE_MS;
}
