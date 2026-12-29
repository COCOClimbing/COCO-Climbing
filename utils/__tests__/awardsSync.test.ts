// Runs the real upload code against a pretend server, including writes that
// reach the server but look failed on the phone (reply lost, app closed).
const mockStore: Record<string, string> = {};
const mockServer: Record<string, string[]> = {};
let mockClimbs: any[] = [];
let mockLoseReply = false;
let mockReadFails = false;
let mockWrites = 0;

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (k: string) => mockStore[k] ?? null,
  setItem: async (k: string, v: string) => { mockStore[k] = v; },
}));
jest.mock('../storage', () => ({
  getAllClimbs: async () => [...mockClimbs],
  getAllSessions: async () => [{ id: 's1', date: '2026-12-29', startedAt: '2026-12-29T13:36:00' }],
  getCloudUserId: () => 'u1',
  isInitialSyncSettled: () => true,
}));
jest.mock('../cloudSync', () => ({ isDeadMediaUrl: () => false }));
jest.mock('../supabase', () => {
  const reply = () => ({ error: mockLoseReply ? { message: 'network' } : null });
  const rows = (ids?: string[]) => (mockReadFails
    ? { data: null, error: { message: 'network' } }
    : { data: Object.entries(mockServer).filter(([id]) => !ids || ids.includes(id)).map(([session_id, awards]) => ({ session_id, awards })), error: null });
  return {
    supabase: {
      from: () => ({
        select: () => ({ eq: async () => rows(), in: async (_: string, ids: string[]) => rows(ids) }),
        upsert: async (list: any[]) => { mockWrites++; list.forEach(r => { mockServer[r.session_id] = r.awards; }); return reply(); },
        delete: () => ({ eq: () => ({ in: async (_: string, ids: string[]) => { mockWrites++; ids.forEach(id => { delete mockServer[id]; }); return reply(); } }) }),
      }),
    },
  };
});

import { syncMyAwards } from '../awardsSync';
import { getSessionAwards } from '../friendsApi';

const log = (...outcomes: string[]) => outcomes.forEach(outcome => mockClimbs.push({
  id: `c${mockClimbs.length}`, date: '2026-12-29', sessionId: 's1', type: 'boulder', outcome, grade: 'V1', gradeSystem: 'v-scale',
}));
const sync = async () => { syncMyAwards(); await jest.advanceTimersByTimeAsync(1600); };

beforeEach(() => {
  jest.useFakeTimers();
  for (const o of [mockStore, mockServer]) for (const k of Object.keys(o)) delete o[k];
  mockClimbs = [];
  mockLoseReply = false;
  mockReadFails = false;
  mockWrites = 0;
});
afterEach(() => jest.useRealTimers());

describe('syncMyAwards', () => {
  it('takes back Send Rate when the rate drops below 75%', async () => {
    log('send', 'flash', 'flash', 'attempt');
    await sync();
    expect(mockServer.s1).toContain('silver');
    log('attempt');
    await sync();
    expect(mockServer.s1).not.toContain('silver');
  });

  it('takes it back even when the reply to the upload was lost', async () => {
    log('send', 'flash', 'flash');
    await sync();
    log('attempt');
    mockLoseReply = true;
    await sync();
    expect(mockServer.s1).toContain('silver');
    mockLoseReply = false;
    log('attempt');
    await sync();
    expect(mockServer.s1).not.toContain('silver');
  });

  it('deletes a row whose upload reply was lost once nothing is earned', async () => {
    await sync();
    log('send');
    mockLoseReply = true;
    await sync();
    expect(mockServer.s1).toBeDefined();
    mockLoseReply = false;
    mockClimbs = [];
    await sync();
    expect(mockServer.s1).toBeUndefined();
  });

  it('rechecks stored awards once after the update, clearing stuck ones', async () => {
    log('send', 'flash', 'flash', 'attempt', 'attempt', 'send', 'attempt');
    mockServer.s1 = ['climbs:1', 'first:boulder', 'silver'];
    mockStore['@coco_awards_synced_v2_u1'] = JSON.stringify({ s1: ['climbs:1', 'first:boulder'] });
    await sync();
    expect(mockServer.s1).toEqual(['climbs:1', 'first:boulder']);
  });

  it('uploads nothing when nothing changed', async () => {
    log('send');
    await sync();
    const before = mockWrites;
    await sync();
    expect(mockWrites).toBe(before);
  });
});

describe('getSessionAwards', () => {
  it('returns empty awards for a session with none, so an open feed clears them', async () => {
    mockServer.s1 = ['silver'];
    const out = await getSessionAwards(['s1', 's2']);
    expect(out.s1.badges).toEqual(['silver']);
    expect(out.s2).toEqual({ badges: [], trophies: [] });
  });

  it('returns nothing when the load fails, so the feed keeps what it had', async () => {
    mockReadFails = true;
    expect(await getSessionAwards(['s1'])).toEqual({});
  });
});
