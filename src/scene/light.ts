import { Color, MathUtils, Vector3 } from 'three';
import type { SunPosition } from '../domain/sun.ts';

/** Everything in the scene that depends on where the sun is. */
export interface Light {
  /** Towards the sun, or towards a stand-in moon once the sun is well down. */
  direction: Vector3;
  sunDirection: Vector3;
  key: Color;
  keyIntensity: number;
  skyFill: Color;
  groundFill: Color;
  fillIntensity: number;
  zenith: Color;
  horizon: Color;
  glow: Color;
  /** 0 by day, 1 at night: windows, street lamps, headlights, stars. */
  night: number;
  /** Like a photographer's: opened up when the light is low. */
  exposure: number;
}

interface Stop {
  altitude: number;
  exposure: number;
  key: string;
  keyIntensity: number;
  skyFill: string;
  groundFill: string;
  fillIntensity: number;
  zenith: string;
  horizon: string;
  glow: string;
  night: number;
}

/** Mediterranean light at seven heights of the sun, blended in between. */
const STOPS: readonly Stop[] = [
  { altitude: -14, exposure: 1.15, key: '#8fa6e8', keyIntensity: 0.85, skyFill: '#3d4f94', groundFill: '#3d3757', fillIntensity: 1.05, zenith: '#0a1235', horizon: '#2b3b77', glow: '#34467f', night: 1 },
  { altitude: -7, exposure: 1.2, key: '#8c9be0', keyIntensity: 0.45, skyFill: '#5a68b0', groundFill: '#54405e', fillIntensity: 1.1, zenith: '#1d2d6b', horizon: '#8d6f9f', glow: '#e07f86', night: 0.95 },
  // Just after sunset the west still glows: walls that face it stay warm, the others turn blue.
  { altitude: -4, exposure: 1.3, key: '#c794b4', keyIntensity: 1.15, skyFill: '#6473c0', groundFill: '#5c4466', fillIntensity: 1.05, zenith: '#2c4289', horizon: '#c98a9c', glow: '#ff8468', night: 0.86 },
  { altitude: -1, exposure: 1.32, key: '#ffa679', keyIntensity: 2.3, skyFill: '#8a93d2', groundFill: '#7d5866', fillIntensity: 1.15, zenith: '#4663ad', horizon: '#f0a98c', glow: '#ff9259', night: 0.6 },
  { altitude: 4, exposure: 1.32, key: '#ffb067', keyIntensity: 4.6, skyFill: '#b9bfe6', groundFill: '#c98f6c', fillIntensity: 1.5, zenith: '#5e8fd0', horizon: '#f8d3aa', glow: '#ffb469', night: 0.12 },
  { altitude: 14, exposure: 1.08, key: '#ffd9a6', keyIntensity: 4.6, skyFill: '#98bcf4', groundFill: '#cfa87f', fillIntensity: 1.22, zenith: '#4a93dc', horizon: '#c9e0ef', glow: '#ffe2b3', night: 0 },
  { altitude: 45, exposure: 0.99, key: '#fff0d4', keyIntensity: 4.6, skyFill: '#a0c8fa', groundFill: '#d6b78c', fillIntensity: 1.25, zenith: '#3487dc', horizon: '#bfdff2', glow: '#fff3da', night: 0 },
];

export function directionOf({ altitude, azimuth }: SunPosition, target = new Vector3()): Vector3 {
  const alt = MathUtils.degToRad(altitude);
  const az = MathUtils.degToRad(azimuth);
  return target.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
}

/** The sun's height at which the moon takes over the shadows. The key light dips to nothing there. */
const HANDOVER = -6;
const MOON: SunPosition = { altitude: 42, azimuth: 215 };

export function lightFor(sun: SunPosition): Light {
  const next = STOPS.findIndex((stop) => stop.altitude >= sun.altitude);
  const upper = STOPS[next === -1 ? STOPS.length - 1 : next]!;
  const lower = STOPS[next === -1 ? STOPS.length - 1 : Math.max(0, next - 1)]!;
  const span = upper.altitude - lower.altitude;
  const t = span ? MathUtils.clamp((sun.altitude - lower.altitude) / span, 0, 1) : 0;
  const color = (pick: (stop: Stop) => string) => new Color(pick(lower)).lerp(new Color(pick(upper)), t);
  const number = (pick: (stop: Stop) => number) => MathUtils.lerp(pick(lower), pick(upper), t);

  const sunDirection = directionOf(sun);
  const moonlit = sun.altitude < HANDOVER;
  // A shadow from a sun on the horizon would be endless, so the lowest rays are lifted a bit.
  const direction = moonlit ? directionOf(MOON) : directionOf({ ...sun, altitude: Math.max(sun.altitude, 7) });
  const handover = MathUtils.smoothstep(Math.abs(sun.altitude - HANDOVER), 0, 1.6);

  return {
    direction,
    sunDirection,
    key: color((s) => s.key),
    keyIntensity: number((s) => s.keyIntensity) * handover,
    skyFill: color((s) => s.skyFill),
    groundFill: color((s) => s.groundFill),
    fillIntensity: number((s) => s.fillIntensity),
    zenith: color((s) => s.zenith),
    horizon: color((s) => s.horizon),
    glow: color((s) => s.glow),
    night: number((s) => s.night),
    exposure: number((s) => s.exposure),
  };
}
