import { sessionGraphs, sessionMinutes } from '../sessionGraph';

const c = (o: Partial<{ type: string; grade: string; gradeSystem: string; outcome: string; date: string }>) => ({
  type: 'boulder', grade: 'V2', gradeSystem: 'v-scale', outcome: 'send', date: '2026-04-17T18:00:00.000Z', ...o,
});

describe('sessionGraphs', () => {
  it('orders climbs by time and marks sends vs attempts', () => {
    const [g] = sessionGraphs([
      c({ grade: 'V4', date: '2026-04-17T19:00:00.000Z' }),
      c({ grade: 'V0', date: '2026-04-17T18:00:00.000Z' }),
      c({ grade: 'V5', outcome: 'attempt', date: '2026-04-17T18:30:00.000Z' }),
    ]);
    expect(g.points.map(p => p.grade)).toEqual(['V0', 'V5', 'V4']);
    expect(g.points.map(p => p.sent)).toEqual([true, false, true]);
    expect(g.hardest?.grade).toBe('V4');
    expect(g.label).toBe('Boulder');
  });

  it('follows a rearranged list bottom to top instead of the clock', () => {
    // List as shown, top first: V0 was dragged to the top, so it's last on the graph
    const [g] = sessionGraphs([
      c({ grade: 'V0', date: '2026-04-17T18:00:00.000Z' }),
      c({ grade: 'V4', date: '2026-04-17T19:00:00.000Z' }),
      c({ grade: 'V5', date: '2026-04-17T18:30:00.000Z' }),
    ], { listOrder: true });
    expect(g.points.map(p => p.grade)).toEqual(['V5', 'V4', 'V0']);
  });

  it('skips training, counts custom grades as unplaced', () => {
    const [g] = sessionGraphs([
      c({}), c({ grade: 'Blue', gradeSystem: 'custom' }), c({ type: 'hangboard', grade: '', gradeSystem: 'custom' }),
    ]);
    expect(g.points).toHaveLength(1);
    expect(g.total).toBe(2);
    expect(g.unplaced).toBe(1);
  });

  it('splits boulder and rope, bigger group first', () => {
    const gs = sessionGraphs([
      c({}), c({ type: 'top_rope', grade: '5.10a', gradeSystem: 'yds' }), c({ type: 'sport', grade: '6a', gradeSystem: 'french' }),
    ]);
    expect(gs.map(g => g.label)).toEqual(['Rope', 'Boulder']);
  });

  it('returns nothing when no grade can be placed', () => {
    expect(sessionGraphs([c({ grade: 'Red', gradeSystem: 'custom' }), c({ type: 'lift' })])).toEqual([]);
    expect(sessionGraphs([])).toEqual([]);
  });

  it('has no hardest when nothing was sent', () => {
    expect(sessionGraphs([c({ outcome: 'attempt' })])[0].hardest).toBeUndefined();
  });
});

describe('sessionMinutes', () => {
  const climbs = [{ date: '2026-04-17T18:10:00.000Z' }, { date: '2026-04-17T19:00:00.000Z' }];
  it('runs from the start to the last climb', () => {
    expect(sessionMinutes('2026-04-17T18:00:00.000Z', climbs)).toBe(60);
  });
  it('starts at the first climb without a real start time', () => {
    expect(sessionMinutes('2026-04-17T00:00:00.000Z', climbs)).toBe(50);
    expect(sessionMinutes('', climbs)).toBe(50);
  });
  it('falls back to lastClimbAt when climbs have no times', () => {
    expect(sessionMinutes('2026-04-17T18:00:00.000Z', [{}], '2026-04-17T19:30:00.000Z')).toBe(90);
  });
  it('is null for single-moment or missing times', () => {
    expect(sessionMinutes(undefined, [{ date: '2026-04-17T18:10:00.000Z' }])).toBeNull();
    expect(sessionMinutes(undefined, [])).toBeNull();
  });
});
