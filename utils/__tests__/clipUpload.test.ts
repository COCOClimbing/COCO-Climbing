import { clipUploadPath, applyUploadedMedia, mergeCloudMedia } from '../mediaRetry';

describe('clipUploadPath', () => {
  const a = 'file:///var/mobile/Containers/Data/Application/X/Documents/coco_media/session_s1_1_1700000000000.mov';
  const b = 'file:///var/mobile/Containers/Data/Application/X/Documents/coco_media/session_s1_1_1700000099999.mov';

  it('gives a new clip in a reused slot its own path', () => {
    expect(clipUploadPath('u', 'session_s1', a, 'mp4')).not.toBe(clipUploadPath('u', 'session_s1', b, 'mp4'));
  });

  it('is stable for the same file, even after the app container moves', () => {
    const moved = a.replace('/Application/X/', '/Application/Y/');
    expect(clipUploadPath('u', 'session_s1', a, 'mp4')).toBe(clipUploadPath('u', 'session_s1', moved, 'mp4'));
  });

  it('stays in the user folder with the prefix and extension', () => {
    expect(clipUploadPath('u1', 'session_s1', a, 'mp4')).toMatch(/^u1\/session_s1_[0-9a-z]+\.mp4$/);
  });
});

describe('applyUploadedMedia', () => {
  it('does not bring back a clip removed while it uploaded', () => {
    // Stored now: photo + new clip B (A was removed mid-upload)
    const stored = { uris: ['https://m/p.jpg', 'file:///B.mov'], types: ['photo', 'video'] as const };
    const uploaded = new Map([['file:///A.mov', 'https://m/A.mp4'], ['file:///B.mov', 'https://m/B.mp4']]);
    const r = applyUploadedMedia({ uris: [...stored.uris], types: [...stored.types] }, uploaded);
    expect(r.uris).toEqual(['https://m/p.jpg', 'https://m/B.mp4']);
    expect(r.types).toEqual(['photo', 'video']);
    expect(r.removed).toEqual(['https://m/A.mp4']);
  });

  it('adds uploaded media that was never stored at the end', () => {
    const r = applyUploadedMedia(
      { uris: ['https://m/p.jpg'], types: ['photo'] },
      new Map([['tmp://C.jpg', 'https://m/C.jpg']]),
      [{ uri: 'tmp://C.jpg', type: 'photo' }],
    );
    expect(r.uris).toEqual(['https://m/p.jpg', 'https://m/C.jpg']);
    expect(r.removed).toEqual([]);
  });

  it('defaults missing types to photo', () => {
    const r = applyUploadedMedia({ uris: ['https://m/p.jpg'], types: [undefined] }, new Map());
    expect(r.types).toEqual(['photo']);
  });
});

describe('mergeCloudMedia', () => {
  const live = () => true;
  const B = 'file:///docs/coco_media/session_s1_0_1700000099999.mov';

  it('skips a removed link and keeps the clip still uploading', () => {
    // Only uploaded clip A was removed; new clip B is still uploading; DB still lists A
    const r = mergeCloudMedia(
      { uris: [B], types: ['video'] },
      { uris: ['https://m/A.mp4'], types: ['video'] },
      { removed: new Set(['https://m/A.mp4']), isLive: live, localExists: () => true },
    );
    expect(r).toBeNull(); // nothing to take from the DB: local stays [B]
  });

  it('keeps clips still uploading after the DB links', () => {
    const r = mergeCloudMedia(
      { uris: [B], types: ['video'] },
      { uris: ['https://m/p.jpg', 'https://m/A.mp4'], types: ['photo', 'video'] },
      { removed: new Set(['https://m/A.mp4']), isLive: live, localExists: () => true },
    );
    expect(r).toEqual({ uris: ['https://m/p.jpg', B], types: ['photo', 'video'] });
  });

  it('drops local paths whose file is gone (backfill from the DB)', () => {
    const r = mergeCloudMedia(
      { uris: ['file:///gone.jpg'], types: ['photo'] },
      { uris: ['https://m/p.jpg'], types: ['photo'] },
      { removed: new Set(), isLive: live, localExists: () => false },
    );
    expect(r).toEqual({ uris: ['https://m/p.jpg'], types: ['photo'] });
  });

  it('does not list a clip twice when the DB already has its upload', () => {
    const uploaded = `https://m/${clipUploadPath('u', 'session_s1', B, 'mp4')}`;
    const r = mergeCloudMedia(
      { uris: [B], types: ['video'] },
      { uris: [uploaded], types: ['video'] },
      { removed: new Set(), isLive: live, localExists: () => true },
    );
    expect(r).toEqual({ uris: [uploaded], types: ['video'] });
  });

  it('leaves records that already have uploads alone', () => {
    const r = mergeCloudMedia(
      { uris: ['https://m/x.jpg'], types: ['photo'] },
      { uris: ['https://m/y.jpg'], types: ['photo'] },
      { removed: new Set(), isLive: live, localExists: () => true },
    );
    expect(r).toBeNull();
  });

  it('skips dead links', () => {
    const r = mergeCloudMedia(
      { uris: [], types: [] },
      { uris: ['https://dead/p.jpg'], types: ['photo'] },
      { removed: new Set(), isLive: u => !u.includes('dead'), localExists: () => true },
    );
    expect(r).toBeNull();
  });
});
