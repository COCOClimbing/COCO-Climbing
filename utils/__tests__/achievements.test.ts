import { computeAchievements, sessionBadges, AchClimb, AchSession, achClimbFromRow, awardIdsBySession, awardsFromIds, trophyFromId } from '../achievements';

let n = 0;
// Ids sort in logging order, like generateId()'s timestamp prefix
function climb(p: Partial<AchClimb> & { date: string }): AchClimb {
  n++;
  return {
    id: `id${String(n).padStart(6, '0')}`,
    sessionId: `s-${p.date}`,
    type: 'boulder',
    outcome: 'send',
    grade: 'V3',
    gradeSystem: 'v-scale',
    ...p,
  };
}
const sessionsFor = (climbs: AchClimb[]): AchSession[] =>
  [...new Set(climbs.map(c => c.sessionId!))].map(id => ({ id, date: id.slice(2), startedAt: `${id.slice(2)}T10:00:00Z` }));
const run = (climbs: AchClimb[], today = new Date('2026-11-28T12:00:00')) =>
  computeAchievements(climbs, sessionsFor(climbs), today);
const trophy = (a: ReturnType<typeof run>, id: string) => a.trophies.find(t => t.id === id)!;

beforeEach(() => { n = 0; });

describe('climb count trophies', () => {
  it('unlocks on the date of the Nth climb, ignoring hangboard and lift', () => {
    const climbs = [
      ...Array.from({ length: 9 }, () => climb({ date: '2026-01-05', outcome: 'attempt' })),
      climb({ date: '2026-01-06', type: 'hangboard' }),
      climb({ date: '2026-01-06', type: 'lift' }),
      climb({ date: '2026-01-07', outcome: 'attempt' }), // 10th real climb
    ];
    const a = run(climbs);
    expect(trophy(a, 'climbs:1')).toMatchObject({ earned: true, earnedAt: '2026-01-05' });
    expect(trophy(a, 'climbs:10')).toMatchObject({ earned: true, earnedAt: '2026-01-07' });
    expect(trophy(a, 'climbs:25')).toMatchObject({ earned: false, progress: { current: 10, target: 25 } });
  });
});

describe('first send trophies', () => {
  it('needs a send of that type, not an attempt', () => {
    const a = run([
      climb({ date: '2026-02-01', type: 'trad', outcome: 'attempt', grade: '5.8', gradeSystem: 'yds' }),
      climb({ date: '2026-02-08', type: 'trad', outcome: 'flash', grade: '5.8', gradeSystem: 'yds' }),
    ]);
    expect(trophy(a, 'first:trad')).toMatchObject({ earned: true, earnedAt: '2026-02-08' });
    expect(trophy(a, 'first:sport').earned).toBe(false);
    expect(trophy(a, 'first:boulder').earned).toBe(false);
  });
});

describe('project completed', () => {
  it('counts each project once', () => {
    const a = run([
      climb({ date: '2026-03-01', projectId: 'p1' }),
      climb({ date: '2026-03-02', projectId: 'p1' }),
      climb({ date: '2026-03-03', projectId: 'p2', outcome: 'attempt' }),
      climb({ date: '2026-03-04', projectId: 'p2' }),
    ]);
    expect(trophy(a, 'project')).toMatchObject({ earned: true, count: 2, earnedAt: '2026-03-04' });
    expect(a.unlockIds).toEqual(expect.arrayContaining(['project:1', 'project:2']));
  });
});

describe('grade chaser', () => {
  it('needs a baseline and counts each new hardest, per discipline', () => {
    const a = run([
      climb({ date: '2026-04-01', grade: 'V3' }),                                   // baseline boulder
      climb({ date: '2026-04-02', grade: '5.10a', gradeSystem: 'yds', type: 'sport' }), // baseline rope
      climb({ date: '2026-04-03', grade: 'V3' }),                                   // equal: no
      climb({ date: '2026-04-04', grade: 'V4' }),                                   // new hardest
      climb({ date: '2026-04-05', grade: 'V5', outcome: 'attempt' }),               // not a send
      climb({ date: '2026-04-06', grade: '5.11a', gradeSystem: 'yds', type: 'sport' }), // new hardest rope
    ]);
    expect(trophy(a, 'grade-chaser')).toMatchObject({ earned: true, count: 2, earnedAt: '2026-04-06' });
  });

  it('a first ever send is not a new hardest', () => {
    expect(trophy(run([climb({ date: '2026-04-01', grade: 'V8' })]), 'grade-chaser').earned).toBe(false);
  });
});

describe('badges', () => {
  it('gold: at or above earlier hardest, needs a baseline from an earlier session', () => {
    expect(sessionBadges([climb({ date: 'x', grade: 'V4' })], {})).not.toContain('gold');
    const a = run([
      climb({ date: '2026-05-01', grade: 'V4' }),
      climb({ date: '2026-05-08', grade: 'V4' }),
      climb({ date: '2026-05-15', grade: 'V2' }),
    ]);
    expect(a.badgesBySession['s-2026-05-01'] ?? []).not.toContain('gold');
    expect(a.badgesBySession['s-2026-05-08']).toContain('gold');
    expect(a.badgesBySession['s-2026-05-15'] ?? []).not.toContain('gold');
  });

  it('silver: 75%+ send rate with at least 4 climbs', () => {
    const three = [1, 2, 3].map(() => climb({ date: 'x' }));
    expect(sessionBadges(three, {})).not.toContain('silver');
    const four = [climb({ date: 'x' }), climb({ date: 'x' }), climb({ date: 'x' }), climb({ date: 'x', outcome: 'attempt' })];
    expect(sessionBadges(four, {})).toContain('silver');
    const low = [climb({ date: 'x' }), climb({ date: 'x' }), climb({ date: 'x', outcome: 'attempt' }), climb({ date: 'x', outcome: 'attempt' })];
    expect(sessionBadges(low, {})).not.toContain('silver');
  });

  it('bronze: 20+ climbs, training not counted', () => {
    const nineteen = Array.from({ length: 19 }, () => climb({ date: 'x', outcome: 'attempt' }));
    expect(sessionBadges([...nineteen, climb({ date: 'x', type: 'hangboard' })], {})).not.toContain('bronze');
    expect(sessionBadges([...nineteen, climb({ date: 'x', outcome: 'attempt' })], {})).toContain('bronze');
  });

  it('totals add up across sessions', () => {
    const day1 = Array.from({ length: 20 }, () => climb({ date: '2026-06-01' }));
    const day2 = Array.from({ length: 20 }, () => climb({ date: '2026-06-08', outcome: 'attempt' }));
    const a = run([...day1, ...day2]);
    expect(a.badgeTotals).toEqual({ gold: 0, silver: 1, bronze: 2 });
  });
});

describe('streak trophies', () => {
  it('use the longest streak, so an ended streak stays earned', () => {
    // 12 weeks in a row starting Mon 2026-01-05, then nothing
    const climbs = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(2026, 0, 5 + i * 7);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return climb({ date: iso });
    });
    const a = run(climbs);
    expect(trophy(a, 'streak:10').earned).toBe(true);
    expect(trophy(a, 'streak:20')).toMatchObject({ earned: false, progress: { current: 12, target: 20 } });
    expect(trophy(a, 'streak:50')).toBeDefined();
    expect(a.trophies.find(t => t.id === 'streak:60')).toBeUndefined();
  });
});

describe('trophies by session', () => {
  it('puts each trophy in the session that earned it', () => {
    const a = run([
      climb({ date: '2026-07-01', grade: 'V3' }),
      ...Array.from({ length: 9 }, () => climb({ date: '2026-07-08', grade: 'V2' })),
      climb({ date: '2026-07-15', grade: 'V5', type: 'board', projectId: 'p1' }),
    ]);
    const ids = (sid: string) => (a.trophiesBySession[sid] ?? []).map(t => t.id).sort();
    expect(ids('s-2026-07-01')).toEqual(['climbs:1', 'first:boulder']);
    expect(ids('s-2026-07-08')).toEqual(['climbs:10']);
    expect(ids('s-2026-07-15')).toEqual(['first:board', 'grade-chaser', 'project']);
  });

  it('puts a streak trophy on the session that reached it', () => {
    const climbs = Array.from({ length: 11 }, (_, i) => {
      const d = new Date(2026, 0, 5 + i * 7);
      return climb({ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` });
    });
    const a = run(climbs);
    const where = Object.entries(a.trophiesBySession).filter(([, ts]) => ts.some(t => t.id === 'streak:10')).map(([sid]) => sid);
    expect(where).toEqual(['s-2026-03-09']); // the 10th weekly session
  });
});

describe('stored session awards', () => {
  it('round-trips each session through ids', () => {
    const a = run([
      climb({ date: '2026-07-01', grade: 'V3' }),
      climb({ date: '2026-07-08', grade: 'V5', type: 'board' }),
    ]);
    const ids = awardIdsBySession(a);
    expect(ids['s-2026-07-08']).toEqual(['first:board', 'grade-chaser', 'gold']);
    const back = awardsFromIds(ids['s-2026-07-08']);
    expect(back.badges).toEqual(['gold']);
    expect(back.trophies.map(t => t.id)).toEqual(['first:board', 'grade-chaser']);
    // same titles and icons as the computed trophies
    for (const t of a.trophiesBySession['s-2026-07-08']) {
      expect(trophyFromId(t.id)).toMatchObject({ title: t.title, icon: t.icon, description: t.description });
    }
  });

  it('skips unknown or malformed ids', () => {
    expect(awardsFromIds(['gold', 'future-thing', 42, 'streak:30'])).toMatchObject({ badges: ['gold'], trophies: [{ id: 'streak:30', title: '30 Week Streak' }] });
    expect(awardsFromIds(null)).toEqual({ badges: [], trophies: [] });
  });
});

describe('raw rows', () => {
  it('maps snake_case Supabase rows', () => {
    expect(achClimbFromRow({ id: 'a', date: '2026-01-01', session_id: 's', type: 'sport', outcome: 'send', grade: '5.9', grade_system: 'yds', project_id: 'p' }))
      .toEqual({ id: 'a', date: '2026-01-01', sessionId: 's', type: 'sport', outcome: 'send', grade: '5.9', gradeSystem: 'yds', projectId: 'p' });
  });
});
