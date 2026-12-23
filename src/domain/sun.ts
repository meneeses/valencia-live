/** Where the sun is, after the low-precision formulas of the Astronomical Almanac (~0.01°). */
export interface SunPosition {
  /** Degrees above the horizon, refraction not included. Negative at night. */
  altitude: number;
  /** Degrees clockwise from north. */
  azimuth: number;
}

export const VALENCIA = { lat: 39.4699, lon: -0.3763 };

const RAD = Math.PI / 180;
const J2000_MS = Date.UTC(2000, 0, 1, 12);
const DAY_MS = 86_400_000;

export function sunPosition(timeMs: number, place: { lat: number; lon: number } = VALENCIA): SunPosition {
  const days = (timeMs - J2000_MS) / DAY_MS;

  const meanLongitude = 280.46 + 0.9856474 * days;
  const meanAnomaly = (357.528 + 0.9856003 * days) * RAD;
  const eclipticLongitude =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.0000004 * days) * RAD;

  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude));
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude));

  const siderealDegrees = 280.46062 + 360.98564737 * days + place.lon;
  const hourAngle = siderealDegrees * RAD - rightAscension;
  const latitude = place.lat * RAD;

  const altitude = Math.asin(
    Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle),
  );
  const azimuth = Math.atan2(
    -Math.cos(declination) * Math.sin(hourAngle),
    Math.sin(declination) * Math.cos(latitude) - Math.cos(declination) * Math.sin(latitude) * Math.cos(hourAngle),
  );

  return { altitude: altitude / RAD, azimuth: (azimuth / RAD + 360) % 360 };
}
