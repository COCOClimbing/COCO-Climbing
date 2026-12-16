jest.mock('../storage', () => ({ getTodayISO: () => '2026-12-15' }));
import { orderClimbs, climbOrderFromDisplayed } from '../sessionHelpers';

const c = (id: string, extra: object = {}) => ({ id, ...extra }) as any;

describe('orderClimbs', () => {
  it('keeps the logged order when nothing was rearranged', () => {
    const list = [c('a'), c('b'), c('c')];
    expect(orderClimbs(list, undefined)).toBe(list);
  });
  it('follows the saved order', () => {
    expect(orderClimbs([c('a'), c('b'), c('c')], ['c', 'a', 'b']).map(x => x.id)).toEqual(['c', 'a', 'b']);
  });
  it('puts climbs logged after the rearrange at the top', () => {
    expect(orderClimbs([c('new'), c('a'), c('b')], ['b', 'a']).map(x => x.id)).toEqual(['new', 'b', 'a']);
  });
  it('ignores ids of deleted climbs', () => {
    expect(orderClimbs([c('a'), c('b')], ['gone', 'b', 'a']).map(x => x.id)).toEqual(['b', 'a']);
  });
});

describe('climbOrderFromDisplayed', () => {
  it("keeps a merged project row's attempts together", () => {
    const p1 = c('p1', { projectId: 'P', outcome: 'attempt' });
    const p2 = c('p2', { projectId: 'P', outcome: 'attempt' });
    const all = [c('a'), p1, c('b'), p2];
    // On screen: p1 stands for p1 + p2, dragged to the bottom
    const order = climbOrderFromDisplayed([c('a'), c('b'), p1], all);
    expect(order).toEqual(['a', 'b', 'p1', 'p2']);
    expect(orderClimbs(all, order).map(x => x.id)).toEqual(['a', 'b', 'p1', 'p2']);
  });
});
