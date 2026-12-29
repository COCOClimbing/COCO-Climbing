jest.mock('../storage', () => ({ getTodayISO: () => '2026-12-29' }));

import { sessionTypeLabel, sessionTypeSummary } from '../../components/share/shareStats';

const session = (...types: string[]) => types.map(type => ({
  type, grade: 'V2', gradeSystem: 'v-scale', outcome: 'send', attempts: 1,
})) as any;

describe('sessionTypeLabel', () => {
  it('names a single type in full', () => {
    expect(sessionTypeLabel(session('boulder', 'boulder'))).toBe('Boulder');
    expect(sessionTypeLabel(session('top_rope'))).toBe('Top Rope');
  });

  it('lists boulder and rope together, whichever was logged first', () => {
    expect(sessionTypeLabel(session('boulder', 'boulder', 'top_rope'))).toBe('Boulder\n+ TR');
    expect(sessionTypeLabel(session('sport', 'boulder'))).toBe('Boulder\n+ Sport');
  });

  it('counts types that were tried but not sent', () => {
    const climbs = session('boulder', 'sport');
    climbs[1].outcome = 'hang';
    expect(sessionTypeLabel(climbs)).toBe('Boulder\n+ Sport');
  });

  it('groups mixed ropes, and lists boulder with board', () => {
    expect(sessionTypeLabel(session('sport', 'top_rope'))).toBe('Ropes');
    expect(sessionTypeLabel(session('boulder', 'board'))).toBe('Boulder\n+ Board');
  });

  it('leaves training out of a climbing session, and names a training-only one', () => {
    expect(sessionTypeLabel(session('boulder', 'lift'))).toBe('Boulder');
    expect(sessionTypeLabel(session('lift', 'hangboard'))).toBe('Lift + Hang');
  });

  it('shows a dash before any climbs are logged', () => {
    expect(sessionTypeLabel([])).toBe('—');
  });
});

describe('sessionTypeSummary hardest', () => {
  const climb = (type: string, grade: string, outcome: string) =>
    ({ type, grade, gradeSystem: type === 'boulder' ? 'v-scale' : 'yds', outcome, attempts: 1 }) as any;
  const hardest = (...climbs: any[]) => sessionTypeSummary(climbs)?.hardest.map(h => h.grade);

  it('gives the hardest send on each side, boulder first', () => {
    expect(hardest(
      climb('sport', '5.10a', 'send'), climb('top_rope', '5.11a', 'flash'),
      climb('boulder', 'V4', 'send'), climb('boulder', 'V2', 'send'),
    )).toEqual(['V4', '5.11a']);
  });

  it('leaves out a side with nothing sent', () => {
    expect(hardest(climb('boulder', 'V4', 'send'), climb('sport', '5.12a', 'attempt'))).toEqual(['V4']);
    expect(hardest(climb('boulder', 'V4', 'attempt'))).toEqual([]);
  });
});
