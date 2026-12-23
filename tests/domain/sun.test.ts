import { describe, expect, it } from 'vitest';
import { sunPosition, VALENCIA } from '../../src/domain/sun.ts';

const at = (iso: string, place = VALENCIA) => sunPosition(Date.parse(iso), place);

/** By convention the sun rises and sets when its centre is 0.833 degrees below the horizon. */
const HORIZON = -0.833;

describe('sunPosition', () => {
  // Sunrise and sunset in Valencia as published by Open-Meteo, rounded to the minute.
  it.each([
    ['2025-03-20T06:04Z', 'rises'],
    ['2025-03-20T18:13Z', 'sets'],
    ['2025-06-21T04:34Z', 'rises'],
    ['2025-06-21T19:32Z', 'sets'],
    ['2026-12-23T07:19Z', 'rises'],
    ['2026-12-23T16:42Z', 'sets'],
  ])('puts the sun on the horizon when it %2$s: %1$s', (iso) => {
    expect(Math.abs(at(iso).altitude - HORIZON)).toBeLessThan(0.35);
  });

  it.each([
    ['2026-06-21', 90 - VALENCIA.lat + 23.44],
    ['2026-12-21', 90 - VALENCIA.lat - 23.44],
  ])('reaches the height that geometry predicts at noon on the solstice of %s', (day, expected) => {
    const heights = Array.from({ length: 240 }, (_, minute) => sunPosition(Date.parse(`${day}T10:00Z`) + minute * 60_000));
    const noon = heights.reduce((best, position) => (position.altitude > best.altitude ? position : best));
    expect(noon.altitude).toBeCloseTo(expected, 1);
    expect(noon.azimuth).toBeGreaterThan(179);
    expect(noon.azimuth).toBeLessThan(181);
  });

  it('rises in the south-east in winter and in the north-east in summer', () => {
    expect(at('2026-12-23T07:19Z').azimuth).toBeCloseTo(120, -1);
    expect(at('2025-06-21T04:34Z').azimuth).toBeCloseTo(59, -1);
  });

  it('is close to overhead at the equator at noon on an equinox', () => {
    expect(at('2025-03-20T12:07Z', { lat: 0, lon: 0 }).altitude).toBeGreaterThan(89);
  });
});
