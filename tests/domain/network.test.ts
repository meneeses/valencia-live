import { describe, expect, it } from 'vitest';
import { counters, countOnStretch } from '../../src/domain/network.ts';

describe('countOnStretch', () => {
  const byStretch = Object.entries(counters).filter(([, [, state]]) => state !== null);
  const [first, [, stretch]] = byStretch[0]!;

  it('averages the counters that sit on the stretch and ignores the rest', () => {
    const neighbours = byStretch.filter(([, [, state]]) => state === stretch).map(([id]) => id);
    const counts = neighbours.map((id, i) => ({ id, vehiclesPerHour: 100 + i * 100 }));
    const mean = counts.reduce((sum, count) => sum + count.vehiclesPerHour, 0) / counts.length;
    expect(countOnStretch(stretch!, [...counts, { id: 'elsewhere', vehiclesPerHour: 9_999 }])).toBeCloseTo(mean);
    expect(neighbours).toContain(first);
  });

  it('says nothing when no counter answered, instead of zero', () => {
    expect(countOnStretch(stretch!, [])).toBeNull();
  });
});
