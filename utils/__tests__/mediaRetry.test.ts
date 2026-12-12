import {
  hasPendingLocalMedia, uploadedMedia, withTimeout, retryDelayMs, createMediaRetryScheduler,
} from '../mediaRetry';

const R2 = 'https://media.cococlimbing.com/u';
const LOCAL = 'file:///var/mobile/Documents/coco_media';

describe('hasPendingLocalMedia', () => {
  it('spots a clip still on the phone, in the list or the legacy single field', () => {
    expect(hasPendingLocalMedia([{ mediaUris: [`${R2}/a.jpg`, `${LOCAL}/b.mov`] }])).toBe(true);
    expect(hasPendingLocalMedia([{ mediaUri: `${LOCAL}/b.mov` }])).toBe(true);
  });

  it('is false when everything is uploaded or there is no media', () => {
    expect(hasPendingLocalMedia([{ mediaUris: [`${R2}/a.jpg`, `${R2}/b.mp4`] }, {}, { mediaUris: [] }])).toBe(false);
  });
});

describe('uploadedMedia', () => {
  it('keeps each uploaded link with its own type when an earlier clip is still local', () => {
    // Old code paired the photo with types[0] ('video') here
    expect(uploadedMedia([`${LOCAL}/clip.mov`, `${R2}/pic.jpg`], ['video', 'photo']))
      .toEqual({ uris: [`${R2}/pic.jpg`], types: ['photo'] });
  });

  it('falls back to the given type when types are missing', () => {
    expect(uploadedMedia([`${R2}/a.mp4`], undefined, 'video')).toEqual({ uris: [`${R2}/a.mp4`], types: ['video'] });
  });
});

describe('withTimeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('rejects a stalled upload so its slot is freed', async () => {
    const stalled = new Promise<string>(() => {});
    const p = withTimeout(stalled, 1000, 'media upload');
    jest.advanceTimersByTime(1000);
    await expect(p).rejects.toThrow('media upload timed out');
  });

  it('passes through a result that arrives in time', async () => {
    await expect(withTimeout(Promise.resolve('url'), 1000)).resolves.toBe('url');
  });
});

describe('retryDelayMs', () => {
  it('backs off and then holds at 10 minutes', () => {
    expect([0, 1, 2, 3, 4, 9].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 300_000, 600_000, 600_000]);
  });
});

describe('createMediaRetryScheduler', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  it('retries after a failure, again while media is still local, and stops once it is uploaded', async () => {
    let pending = true;
    const run = jest.fn(async () => {});
    const s = createMediaRetryScheduler({ run, hasPending: async () => pending, isActive: () => true });

    s.schedule();
    s.schedule(); // one timer at a time
    jest.advanceTimersByTime(30_000);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(s.pendingTimer).toBe(true); // still local: next try queued

    pending = false;
    jest.advanceTimersByTime(60_000);
    await flush();
    expect(run).toHaveBeenCalledTimes(2);
    expect(s.pendingTimer).toBe(false);
  });

  it('does not run while the app is in the background', async () => {
    const run = jest.fn(async () => {});
    const s = createMediaRetryScheduler({ run, hasPending: async () => true, isActive: () => false });
    s.schedule();
    jest.advanceTimersByTime(30_000);
    await flush();
    expect(run).not.toHaveBeenCalled();
    expect(s.pendingTimer).toBe(false);
  });

  it('gives up after maxAttempts until reset (the next foreground)', async () => {
    const run = jest.fn(async () => { throw new Error('offline'); });
    const s = createMediaRetryScheduler({ run, hasPending: async () => true, isActive: () => true, maxAttempts: 2 });
    s.schedule();
    jest.advanceTimersByTime(30_000); await flush();
    jest.advanceTimersByTime(60_000); await flush();
    expect(run).toHaveBeenCalledTimes(2);
    expect(s.pendingTimer).toBe(false);
    s.reset();
    s.schedule();
    expect(s.pendingTimer).toBe(true);
  });
});
