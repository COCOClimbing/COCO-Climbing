const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockStore[k] ?? null,
    setItem: async (k: string, v: string) => { mockStore[k] = v; },
  },
}));
jest.mock('../supabase', () => ({ supabase: {} }));
import { addPresetToSession, getPendingForSession, prefillFromPending, presetBadge, presetClimbFromClimb, presetCount, PresetClimb } from '../presets';

const climb: PresetClimb = { id: 'a', type: 'board', environment: 'indoor', grade: 'V3', gradeSystem: 'v-scale' };
const hang: PresetClimb = { id: 'b', type: 'hangboard', environment: 'indoor', grade: '', gradeSystem: 'v-scale', routine: '7s on, 3s off x 6\n20mm edge' };
const lift: PresetClimb = { ...hang, id: 'c', type: 'lift', routine: undefined };

describe('hangs and lifts in presets', () => {
  it('counts climbs, hangs and lifts apart', () => {
    expect(presetCount([climb, climb])).toBe('2 climbs');
    expect(presetCount([hang])).toBe('1 hang');
    expect(presetCount([climb, hang, hang, lift])).toBe('1 climb + 2 hangs + 1 lift');
    expect(presetCount([])).toBe('0 climbs');
  });
  it('labels them by type, climbs by grade', () => {
    expect([climb, hang, lift].map(presetBadge)).toEqual(['V3', 'Hangboard', 'Lift']);
  });
  it('carries the whole routine into the log form', async () => {
    await addPresetToSession('s1', { id: 'p', name: 'Warmup', climbs: [hang, climb], createdAt: '', updatedAt: '' });
    const pending = await getPendingForSession('s1');
    expect(pending.map(p => p.type)).toEqual(['hangboard', 'board']);
    expect(prefillFromPending(pending[0])).toMatchObject({ type: 'hangboard', routine: hang.routine });
  });
  it('keeps the routine, not the notes, when saved from a session', () => {
    const logged: any = { id: 'x', date: '', sessionId: 's', type: 'hangboard', outcome: 'send', styles: [], environment: 'indoor', grade: '', gradeSystem: 'v-scale', routine: 'max hangs', notes: 'felt good' };
    const saved = presetClimbFromClimb(logged);
    expect(saved.routine).toBe('max hangs');
    expect(saved).not.toHaveProperty('notes');
  });
});
