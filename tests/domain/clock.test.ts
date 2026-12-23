import { describe, expect, it } from 'vitest';
import { formatMinutes, minutesInValencia, todayAt } from '../../src/domain/clock.ts';

describe('Valencia clock', () => {
  it.each([
    ['2026-12-23T16:42:00Z', 17 * 60 + 42],
    ['2026-07-01T16:42:00Z', 18 * 60 + 42],
    ['2026-12-23T23:30:00Z', 30],
  ])('reads %s in local time, winter and summer', (iso, minutes) => {
    expect(minutesInValencia(Date.parse(iso))).toBe(minutes);
  });

  it('turns a minute of the day back into a moment', () => {
    const now = Date.parse('2026-12-23T16:42:31Z');
    expect(new Date(todayAt(12 * 60, now)).toISOString()).toBe('2026-12-23T11:00:00.000Z');
    expect(minutesInValencia(todayAt(5, now))).toBe(5);
  });

  it('formats minutes', () => expect(formatMinutes(65)).toBe('01:05'));
});
