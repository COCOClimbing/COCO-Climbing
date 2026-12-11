jest.mock('react-native', () => ({ Alert: { alert: jest.fn() } }));
jest.mock('../storage', () => ({}));
jest.mock('../media', () => ({ isVideoUri: (u: string) => /\.(mp4|mov|m4v)$/i.test(u) }));
jest.mock('../mediaUpload', () => ({ PICKER_OPTIONS: { mediaTypes: ['images', 'videos'] } }));

import { Alert } from 'react-native';
import { videoCount, savedSessionVideos, keepVideosWithinLimit, pickerOptionsFor } from '../videoLimit';

describe('videoCount', () => {
  it('counts by type, falling back to the URL, and handles the legacy single field', () => {
    expect(videoCount({ mediaUris: ['a.jpg', 'b.mov', 'c'], mediaTypes: ['photo', 'video', 'video'] })).toBe(2);
    expect(videoCount({ mediaUris: ['a.jpg', 'https://x/b.mp4'] })).toBe(1);
    expect(videoCount({ mediaUri: 'clip.mov', mediaType: 'video' })).toBe(1);
    expect(videoCount({ mediaUri: 'pic.jpg' })).toBe(0);
    expect(videoCount({})).toBe(0);
  });
});

describe('savedSessionVideos', () => {
  const sessions = [{ id: 's1', mediaUris: ['v1.mp4', 'p.jpg'], mediaTypes: ['video', 'photo'] as const }] as any;
  const climbs = [
    { id: 'c1', sessionId: 's1', mediaUris: ['v2.mp4'], mediaTypes: ['video'] },
    { id: 'c2', sessionId: 's1', mediaUri: 'v3.mov', mediaType: 'video' },
    { id: 'c3', sessionId: 's2', mediaUris: ['other.mp4'], mediaTypes: ['video'] },
  ] as any;

  it("adds the session's own videos to those of its climbs only", () => {
    expect(savedSessionVideos('s1', sessions, climbs)).toBe(3);
  });

  it('leaves out what the screen already holds', () => {
    expect(savedSessionVideos('s1', sessions, climbs, { skipSessionMedia: true })).toBe(2);
    expect(savedSessionVideos('s1', sessions, climbs, { skipClimbId: 'c1' })).toBe(2);
  });
});

describe('keepVideosWithinLimit', () => {
  const v = (n: string) => ({ uri: n, type: 'video' }) as any;
  const p = (n: string) => ({ uri: n, type: 'image' }) as any;

  it('keeps every photo and the first videos that fit, and says so', () => {
    const kept = keepVideosWithinLimit([v('a'), p('b'), v('c'), v('d'), p('e')], 2);
    expect(kept.map(a => a.uri)).toEqual(['a', 'b', 'c', 'e']);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when everything fits', () => {
    (Alert.alert as jest.Mock).mockClear();
    expect(keepVideosWithinLimit([v('a'), p('b')], 3)).toHaveLength(2);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('pickerOptionsFor', () => {
  it('offers photos only once the session is full', () => {
    expect(pickerOptionsFor(0).mediaTypes).toEqual(['images']);
    expect(pickerOptionsFor(1).mediaTypes).toEqual(['images', 'videos']);
  });
});
