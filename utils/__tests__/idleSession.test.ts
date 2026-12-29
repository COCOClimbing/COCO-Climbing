// The 1.5-hour idle check on relaunch, after cloud rows replaced the local session

const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => mockStore[k] ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mockStore[k] = v; }),
  removeItem: jest.fn(async (k: string) => { delete mockStore[k]; }),
  multiGet: jest.fn(async (ks: string[]) => ks.map(k => [k, mockStore[k] ?? null])),
  multiSet: jest.fn(async (kvs: [string, string][]) => { kvs.forEach(([k, v]) => { mockStore[k] = v; }); }),
}));
const mockRows: Record<string, any[]> = {};
jest.mock('../supabase', () => ({
  supabase: { from: (t: string) => ({ select: () => ({ eq: async () => ({ data: mockRows[t] ?? [] }) }) }) },
}));
jest.mock('../mediaUpload', () => ({}));
jest.mock('../liveActivity', () => ({
  importPendingLockScreenClimbs: jest.fn(async () => 0),
  syncLiveActivity: jest.fn(async () => {}),
  startLiveActivity: jest.fn(),
  endLiveActivity: jest.fn(),
  refreshLiveActivity: jest.fn(),
}));
jest.mock('../achievementWatcher', () => ({ checkForNewAchievements: jest.fn() }));
jest.mock('../awardsSync', () => ({ syncMyAwards: jest.fn(async () => {}) }));

import { pullCloudData } from '../cloudSync';
import { bulkSaveSessions, getActiveSessionId, getAllSessions, restoreActiveSession, setActiveSessionId } from '../storage';

const NOW = Date.parse('2026-12-29T20:16:00.000Z');
const minsAgo = (m: number) => new Date(NOW - m * 60000).toISOString();

const sessionRow = (startedMinsAgo: number) => ({
  id: 's1', date: '2026-12-29', environment: 'indoor', started_at: minsAgo(startedMinsAgo), ended_at: null,
});
const climbRow = (id: string, date: string, session_id = 's1') => ({
  id, session_id, date, type: 'boulder', outcome: 'send', grade: 'V4', grade_system: 'v', environment: 'indoor',
});

async function relaunch() {
  setActiveSessionId(null); // a fresh process has nothing in memory...
  await new Promise(process.nextTick);
  mockStore.coco_active_session_id = 's1'; // ...only what was saved on the phone
  await restoreActiveSession();
  return (await getAllSessions()).find(s => s.id === 's1')!;
}

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  for (const k of Object.keys(mockRows)) delete mockRows[k];
});
afterEach(() => jest.restoreAllMocks());

describe('idle session check on relaunch', () => {
  it('keeps a session started over 1.5 hours ago with a recent climb after a cloud pull', async () => {
    mockStore.coco_sessions = JSON.stringify([
      { id: 's1', date: '2026-12-29', environment: 'indoor', startedAt: minsAgo(121), lastClimbAt: minsAgo(10) },
    ]);
    mockRows.sessions = [sessionRow(121)];
    mockRows.climbs = [climbRow('c1', minsAgo(10)), climbRow('c2', minsAgo(100))];
    await pullCloudData('u1');

    const session = await relaunch();
    expect(getActiveSessionId()).toBe('s1');
    expect(session.endedAt).toBeUndefined();
  });

  it("uses the climbs' times when lastClimbAt is already gone", async () => {
    mockRows.sessions = [sessionRow(121)];
    mockRows.climbs = [climbRow('c1', minsAgo(10))];
    await pullCloudData('u1');

    expect((await relaunch()).endedAt).toBeUndefined();
    expect(getActiveSessionId()).toBe('s1');
  });

  it('ends an idle session at its last climb, ignoring other sessions and unreadable dates', async () => {
    mockRows.sessions = [sessionRow(200)];
    mockRows.climbs = [
      climbRow('c1', minsAgo(180)), climbRow('c2', minsAgo(95)),
      climbRow('c3', 'not a date'), climbRow('other', minsAgo(5), 's2'),
    ];
    await pullCloudData('u1');

    const session = await relaunch();
    expect(getActiveSessionId()).toBeNull();
    expect(session.endedAt).toBe(minsAgo(95));
  });

  it('ends an idle session with no climbs at its start', async () => {
    mockRows.sessions = [sessionRow(121)];
    await pullCloudData('u1');
    expect((await relaunch()).endedAt).toBe(minsAgo(121));
  });
});

describe('bulkSaveSessions', () => {
  it('keeps the local lastClimbAt when a cloud row has none', async () => {
    const local = { id: 's1', date: '2026-12-29', environment: 'indoor' as const, startedAt: minsAgo(121), lastClimbAt: minsAgo(10) };
    mockStore.coco_sessions = JSON.stringify([local]);
    await bulkSaveSessions([{ ...local, title: 'From cloud', lastClimbAt: undefined }]);
    expect((await getAllSessions())[0]).toMatchObject({ title: 'From cloud', lastClimbAt: minsAgo(10) });
  });
});
