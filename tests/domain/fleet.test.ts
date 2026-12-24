import { describe, expect, it } from 'vitest';
import { BusFleet, placeTrain, speedTowards, type BusReport } from '../../src/domain/fleet.ts';
import type { Network } from '../../src/domain/timetable.ts';
import { distanceAt, FORGET_MS, type Fix } from '../../src/domain/transit.ts';
import { network } from '../helpers.ts';

const street: Network = {
  lines: { 'bus-1': { name: '1', mode: 'bus', color: '#c8102e' } },
  tracks: { 'bus-1.0': { line: 'bus-1', loop: true, points: [0, 0, 1000, 0, 1000, 12, 0, 12, 0, 0], stops: [['a', 'Plaza', 300], ['b', 'Hospital', 1700]] } },
  stations: {},
};
const report = (x: number, z: number, at: number, journey = 'A - B', line = '1'): BusReport => ({ line, journey, lon: 0, lat: 0, x, z, at: at * 1000 });
const fixOf = (vehicle: { motion: unknown }) => vehicle.motion as Fix;

describe('BusFleet', () => {
  it('recognises the same bus in the next answer, which has other ids and another order', () => {
    const fleet = new BusFleet(street);
    const [first, second] = fleet.update([report(100, 2, 0), report(700, 2, 0)]);
    const [b, a] = fleet.update([report(780, 2, 20), report(190, 2, 20)]);
    expect([a!.id, b!.id]).toEqual([first!.id, second!.id]);
    expect(fixOf(a!).speed).toBeCloseTo(4.5);
  });

  it('finds out the side of the street from the direction of travel', () => {
    const fleet = new BusFleet(street);
    // Closer to the outbound side, but moving west: it is coming back.
    fleet.update([report(600, 5, 0)]);
    const [bus] = fleet.update([report(500, 5, 20)]);
    expect(fixOf(bus!).track!.distance).toBeCloseTo(1512);
    expect(bus!.nextStop).toBe('Hospital');
  });

  it('does not guess a speed or a next stop from a single position', () => {
    const [bus] = new BusFleet(street).update([report(600, 5, 0)]);
    expect(fixOf(bus!)).toMatchObject({ speed: null });
    expect(bus).toMatchObject({ nextStop: null, basis: 'live', destination: 'B' });
  });

  it('treats a jump that no bus could make as another bus', () => {
    const fleet = new BusFleet(street);
    const [before] = fleet.update([report(100, 2, 0)]);
    const [after] = fleet.update([report(900, 2, 10)]);
    expect(after!.id).not.toBe(before!.id);
  });

  it('keeps buses that are off their line, or on a line without a route, as bare positions', () => {
    const buses = new BusFleet(street).update([report(500, 400, 0), report(5, 5, 0, 'C - D', 'N9')]);
    expect(buses.map((bus) => fixOf(bus).track)).toEqual([null, null]);
    expect(buses[1]).toMatchObject({ lineId: null, line: 'N9' });
  });
});

describe('carrying a fix on', () => {
  const fix = (extra: Partial<Fix> = {}): Fix => ({ kind: 'fix', lon: 0, lat: 0, at: 0, track: { id: 't', distance: 100 }, speed: 10, until: null, ...extra });

  it('goes on at the last speed for a moment, then slows down and waits', () => {
    expect(distanceAt(fix(), 10_000)).toBe(200);
    const [soon, later, muchLater] = [20_000, 60_000, 180_000].map((at) => distanceAt(fix(), at)!);
    expect(soon! - 250).toBeGreaterThan(30);
    expect(soon! - 250).toBeLessThan(50);
    expect(later).toBeGreaterThan(soon!);
    expect(muchLater).toBeCloseTo(400, 0);
  });

  it('never runs past the next stop', () => {
    expect(distanceAt(fix({ until: 150 }), 20_000)).toBe(150);
  });

  it('gives up on a vehicle that has been silent for too long', () => {
    expect(distanceAt(fix(), FORGET_MS + 1)).toBeNull();
  });
});

describe('placeTrain', () => {
  const tracks = ['commuter-C6.out', 'commuter-C6.in'];
  const spot = (id: string, stop: string) => {
    const track = network.tracks[id]!;
    return track.stops.find(([, name]) => name === stop)!;
  };

  it('chooses the direction in which the next station lies ahead', () => {
    // Between Puçol and Sagunt, on the coast line.
    const track = network.tracks['commuter-C6.out']!;
    const position = { x: 0, z: 0 };
    let run = 0;
    const goal = (spot('commuter-C6.out', 'Puçol')[2] + spot('commuter-C6.out', 'Sagunt')[2]) / 2;
    for (let i = 2; i < track.points.length && run < goal; i += 2) {
      run += Math.hypot(track.points[i]! - track.points[i - 2]!, track.points[i + 1]! - track.points[i - 1]!);
      Object.assign(position, { x: track.points[i]!, z: track.points[i + 1]! });
    }
    expect(placeTrain(network, tracks, position, spot('commuter-C6.out', 'Sagunt')[0])!.id).toBe('commuter-C6.out');
    expect(placeTrain(network, tracks, position, spot('commuter-C6.in', 'Puçol')[0])!.id).toBe('commuter-C6.in');
  });

  it('leaves a train alone when it is nowhere near the line', () => {
    expect(placeTrain(network, tracks, { x: -14_000, z: 9_000 }, null)).toBeNull();
  });
});

describe('speedTowards', () => {
  it('arrives when the service says it arrives', () => {
    expect(speedTowards(1_000, 2_000, 0, 100_000, 39)).toBe(10);
  });
  it('waits when the arrival is due or overdue, and knows its limits', () => {
    expect(speedTowards(1_000, 2_000, 0, -60_000, 39)).toBe(0);
    expect(speedTowards(0, 90_000, 0, 60_000, 39)).toBe(39);
    expect(speedTowards(0, null, 0, 60_000, 39)).toBeNull();
  });
});
