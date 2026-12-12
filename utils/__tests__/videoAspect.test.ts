jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));

import { videoAspect, videoTileWidth } from '../media';

describe('videoAspect', () => {
  it('uses the turned frame over the raw track size (portrait iPhone clip stored 1920x1080 + 90°)', () => {
    expect(videoAspect({ width: 54, height: 96 }, { width: 1920, height: 1080 })).toBeCloseTo(9 / 16);
  });

  it('keeps landscape clips landscape', () => {
    expect(videoAspect({ width: 96, height: 54 }, { width: 1920, height: 1080 })).toBeCloseTo(16 / 9);
  });

  it('falls back to the track size when no frame could be grabbed', () => {
    expect(videoAspect(null, { width: 720, height: 1280 })).toBeCloseTo(720 / 1280);
    expect(videoAspect({ width: 0, height: 0 }, { width: 1280, height: 720 })).toBeCloseTo(1280 / 720);
  });

  it('is unknown with no usable size', () => {
    expect(videoAspect(undefined, undefined)).toBeNull();
    expect(videoAspect({ width: NaN, height: 10 }, { width: 0, height: 720 })).toBeNull();
  });
});

describe('videoTileWidth', () => {
  it('is portrait 9:16 until the shape is known', () => {
    expect(videoTileWidth(320, null)).toBe(180);
  });

  it('is portrait for a portrait clip', () => {
    const w = videoTileWidth(320, videoAspect({ width: 54, height: 96 }, { width: 1920, height: 1080 }));
    expect(w).toBe(180);
    expect(w).toBeLessThan(320);
  });

  it('is landscape for a landscape clip, capped at 3:2', () => {
    expect(videoTileWidth(320, 16 / 9)).toBe(480);
    expect(videoTileWidth(320, 4 / 3)).toBe(427);
  });
});
