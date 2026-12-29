const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockStore[k] ?? null,
    setItem: async (k: string, v: string) => { mockStore[k] = v; },
  },
}));
import { getProjectOrder, saveProjectOrder } from '../storage';

describe('project order', () => {
  it('is empty until a project is moved', async () => {
    expect(await getProjectOrder()).toEqual([]);
  });
  it('remembers the order', async () => {
    await saveProjectOrder(['c', 'a', 'b']);
    expect(await getProjectOrder()).toEqual(['c', 'a', 'b']);
  });
  it('ignores unreadable data', async () => {
    mockStore.coco_project_order = '{oops';
    expect(await getProjectOrder()).toEqual([]);
    mockStore.coco_project_order = '{"a":1}';
    expect(await getProjectOrder()).toEqual([]);
  });
});
