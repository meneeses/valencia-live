import { describe, expect, it } from 'vitest';
import { around } from '../../src/domain/around.ts';
import { fromHash, toHash } from '../../src/domain/link.ts';
import { project, unproject } from '../../src/domain/projection.ts';

const station = (id: string, x: number, bikes: number, freeDocks: number) => ({ id, name: id, ...unproject(x, 0), bikes, freeDocks });

describe('around', () => {
  const bikes = [station('far', 900, 9, 9), station('empty', 50, 0, 20), station('full', 120, 20, 0), station('away', 5_000, 5, 5)];

  it('names stations that can help, nearest first', () => {
    const here = around({ bikes }, { x: 0, z: 0 });
    expect(here.bikes.map(({ what, metres }) => [what.id, Math.round(metres)])).toEqual([['full', 120], ['far', 900]]);
    expect(here.docks[0]!.what.id).toBe('empty');
  });

  it('says nothing about what it does not know', () => {
    expect(around({}, { x: 0, z: 0 })).toEqual({ bikes: [], docks: [], parking: [], air: [] });
  });
});

describe('shared links', () => {
  const view = { x: 1000, z: -500, distance: 640, from: 215, pitch: 26 };

  it('open a line, and nothing that is not the name of one', () => {
    expect(fromHash(toHash({ view, line: 'bus-C2' }))!.line).toBe('bus-C2');
    const [from, to] = [{ x: 100, z: -200 }, { x: 900, z: 40 }];
    expect(fromHash(toHash({ view, trip: { from, to } }))!.trip!.to.x).toBeCloseTo(900, -1);
    // Where the visitor is stays out: the link starts from wherever it is opened.
    expect(toHash({ view, trip: { from: null, to } })).toMatch(/&trip=~[\d.]+,-?[\d.]+$/);
    expect(fromHash(toHash({ view, trip: { from: null, to } }))!.trip!.from).toBeNull();
    expect(fromHash(`${toHash({ view })}&trip=~91,900`)!.trip).toBeUndefined();
    expect(fromHash(`${toHash({ view })}&line=<script>`)!.line).toBeUndefined();
  });

  it('open what was shared', () => {
    const back = fromHash(toHash({ view, pin: { x: 10, z: 20 }, open: { layer: 'bikes', id: '12' } }))!;
    expect(back.view.x).toBeCloseTo(1000, -1);
    expect(back.view).toMatchObject({ distance: 640, from: 215, pitch: 26 });
    expect(back.pin!.z).toBeCloseTo(20, -1);
    expect(back.open).toEqual({ layer: 'bikes', id: '12' });
    expect(fromHash(toHash({ view: { ...view, from: -30 } }))!.view.from).toBe(330);
  });

  it('ignore what makes no sense', () => {
    for (const hash of ['', '#', '#@', '#@1,2', '#@0,0,500m,10,20', '#@..,..,1m,1,1', '#about']) expect(fromHash(hash)).toBeNull();
    const odd = fromHash(`${toHash({ view: { ...view, distance: 1, pitch: 89 } })}&pin=0,0&open=buses:1`)!;
    expect(odd).toEqual({ view: { ...odd.view, distance: 45, pitch: 80 } });
    expect(fromHash(`${toHash({ view })}&open=bikes:%E0%A4%A`)!.open).toBeUndefined();
  });
});

describe('unproject', () => {
  it('undoes project', () => {
    const { lon, lat } = unproject(...project(-0.37, 39.47));
    expect([lon, lat]).toEqual([expect.closeTo(-0.37, 9), expect.closeTo(39.47, 9)]);
  });
});
