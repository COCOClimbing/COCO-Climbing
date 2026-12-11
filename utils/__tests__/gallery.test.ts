jest.mock('../supabase', () => ({ supabase: {} }));
jest.mock('../storage', () => ({}));
jest.mock('../cloudSync', () => ({ isDeadMediaUrl: () => false }));
jest.mock('../friendsApi', () => ({}));
jest.mock('expo-file-system/legacy', () => ({}));

import { projectPhotoUris } from '../gallery';

const climb = (p: any) => ({ id: p.date, sessionId: 's', projectId: 'p1', ...p });

describe('projectPhotoUris', () => {
  it("lists the project's own photos, then every linked climb's, newest climb first", () => {
    const uris = projectPhotoUris({ id: 'p1', mediaUris: ['own'], mediaTypes: ['photo'] }, [
      climb({ date: '2026-11-01T10:00:00Z', mediaUris: ['first'] }),
      climb({ date: '2026-11-20T10:00:00Z', mediaUris: ['send-a', 'send-b'], outcome: 'send' }),
      climb({ date: '2026-11-10T10:00:00Z', mediaUri: 'legacy', mediaType: 'photo' }),
    ] as any, []);
    expect(uris).toEqual(['own', 'send-a', 'send-b', 'legacy', 'first']);
  });

  it('leaves out other climbs and repeats, and keeps videos in place', () => {
    const uris = projectPhotoUris({ id: 'p1', mediaUris: ['a'] }, [
      climb({ date: '2026-11-03T10:00:00Z', mediaUris: ['a', 'clip', 'b'], mediaTypes: ['photo', 'video', 'photo'] }),
      climb({ date: '2026-11-02T10:00:00Z', projectId: 'p2', mediaUris: ['other'] }),
      climb({ date: '2026-11-01T10:00:00Z', projectId: undefined, mediaUris: ['unlinked'] }),
      climb({ date: '2026-10-31T10:00:00Z' }),
    ] as any, []);
    expect(uris).toEqual(['a', 'clip', 'b']);
  });

  it('includes media from sessions the project was worked in, once each', () => {
    const uris = projectPhotoUris({ id: 'p1' }, [
      climb({ date: '2026-11-01T10:00:00Z', sessionId: 's1' }),
      climb({ date: '2026-11-20T10:00:00Z', sessionId: 's2', mediaUris: ['climb'] }),
      climb({ date: '2026-11-20T11:00:00Z', sessionId: 's2' }),
      climb({ date: '2026-11-25T10:00:00Z', sessionId: 's3', projectId: 'p2' }),
    ] as any, [
      { id: 's1', mediaUri: 'legacy-session', mediaType: 'photo' },
      { id: 's2', mediaUris: ['session', 'clip'], mediaTypes: ['photo', 'video'] },
      { id: 's3', mediaUris: ['other-session'] },
    ] as any);
    expect(uris).toEqual(['session', 'clip', 'climb', 'legacy-session']);
  });
});
