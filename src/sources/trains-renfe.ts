import * as v from 'valibot';
import { placeTrain, speedTowards } from '../domain/fleet.ts';
import { fromMadridClock, type Network } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { project } from '../domain/projection.ts';
import { keepRecent } from './arcgis.ts';

const MAX_AGE_MS = 5 * 60_000;
/** 140 km/h on the commuter lines, 300 on the high-speed one. */
const COMMUTER_TOP_SPEED = 39;
const LONG_DISTANCE_TOP_SPEED = 83;

const text = v.nullable(v.string());
const Clock = v.pipe(v.string(), v.regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/));

const Commuter = v.object({
  at: Clock,
  trains: v.array(
    v.object({
      codTren: v.string(),
      codLinea: v.string(),
      retrasoMin: text,
      codEstAct: text,
      codEstSig: text,
      horaLlegadaSigEst: text,
      codEstDest: text,
      latitud: v.number(),
      longitud: v.number(),
    }),
  ),
});

const clockOrNull = (value: string | null) => (value && /^\d{4}-/.test(value) ? fromMadridClock(value) : null);
const minutesOrNull = (value: string | null) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
const bothWays = (lineId: string) => [`${lineId}.out`, `${lineId}.in`];

interface Report {
  id: string;
  lineId: string;
  line: string;
  lon: number;
  lat: number;
  at: number;
  next: string | null;
  arrivesAt: number | null;
  destination: string | null;
  delayMin: number | null;
}

function toVehicle(network: Network, mode: 'commuter' | 'longDistance', tracks: readonly string[], report: Report, topSpeed: number): Vehicle {
  const [x, z] = project(report.lon, report.lat);
  const place = placeTrain(network, tracks, { x, z }, report.next);
  return {
    id: report.id,
    mode,
    basis: 'live',
    lineId: network.lines[report.lineId] ? report.lineId : null,
    line: report.line,
    destination: report.destination ? (network.stations[report.destination] ?? null) : null,
    nextStop: report.next ? (network.stations[report.next] ?? null) : null,
    nextStopAt: report.arrivesAt,
    delayMin: report.delayMin,
    motion: {
      kind: 'fix',
      lon: report.lon,
      lat: report.lat,
      at: report.at,
      track: place && { id: place.id, distance: place.distance },
      speed: place && speedTowards(place.distance, place.nextAt, report.at, report.arrivesAt, topSpeed),
      until: place?.nextAt ?? null,
    },
  };
}

/** What Renfe's own live map shows: positions, delays and the next station. */
export const trainsFromRenfe = (api: string, loadNetwork: () => Promise<Network>): SourceAdapter<Vehicle[]> => ({
  id: 'trains-renfe',
  async load(http) {
    const [{ at: clock, trains }, network] = await Promise.all([http(`${api}?feed=cercanias`, Commuter), loadNetwork()]);
    const at = fromMadridClock(clock);
    keepRecent([at], (time) => time, MAX_AGE_MS);
    return {
      observedAt: at,
      data: trains.map((t) =>
        toVehicle(
          network,
          'commuter',
          bothWays(`commuter-${t.codLinea}`),
          {
            id: `${t.codLinea}-${t.codTren}`,
            lineId: `commuter-${t.codLinea}`,
            line: t.codLinea,
            lon: t.longitud,
            lat: t.latitud,
            at,
            next: t.codEstSig,
            arrivesAt: clockOrNull(t.horaLlegadaSigEst),
            destination: t.codEstDest,
            delayMin: minutesOrNull(t.retrasoMin),
          },
          COMMUTER_TOP_SPEED,
        ),
      ),
    };
  },
});

const Gtfs = v.object({
  at: v.nullable(v.string()),
  trains: v.array(v.object({ tripId: text, stopId: text, latitude: v.number(), longitude: v.number(), timestamp: v.string() })),
});

/** The official open feed. It knows where the trains are and nothing about delays. */
export const trainsFromGtfs = (api: string, loadNetwork: () => Promise<Network>): SourceAdapter<Vehicle[]> => ({
  id: 'trains-gtfs',
  async load(http) {
    const [{ trains }, network] = await Promise.all([http(`${api}?feed=cercanias-gtfs`, Gtfs), loadNetwork()]);
    const seenAt = (train: (typeof trains)[number]) => Number(train.timestamp) * 1000;
    const recent = trains.length ? keepRecent(trains, seenAt, MAX_AGE_MS) : [];
    return {
      observedAt: recent.length ? Math.max(...recent.map(seenAt)) : null,
      data: recent.flatMap((t) => {
        // "4056X24351C6": service, train number and line.
        const [, number, line] = t.tripId?.match(/(\d{5})(C\d)$/) ?? [];
        if (!number || !line) return [];
        const report = { id: `${line}-${number}`, lineId: `commuter-${line}`, line, lon: t.longitude, lat: t.latitude, at: seenAt(t), next: t.stopId, arrivesAt: null, destination: null, delayMin: null };
        return [toVehicle(network, 'commuter', bothWays(`commuter-${line}`), report, COMMUTER_TOP_SPEED)];
      }),
    };
  },
});

const LongDistance = v.object({
  trains: v.array(
    v.object({
      codComercial: v.string(),
      codProduct: v.nullable(v.number()),
      codEstSig: text,
      horaLlegadaSigEst: text,
      codDestino: text,
      ultRetraso: text,
      latitud: v.number(),
      longitud: v.number(),
      time: v.number(),
    }),
  ),
});


export const longDistanceFromRenfe = (api: string, loadNetwork: () => Promise<Network>): SourceAdapter<Vehicle[]> => ({
  id: 'longDistance-renfe',
  async load(http) {
    const [{ trains }, network] = await Promise.all([http(`${api}?feed=long-distance`, LongDistance), loadNetwork()]);
    // Most of the time there are two or three in the area, and at night none at all.
    const recent = trains.filter((train) => Date.now() - train.time * 1000 < MAX_AGE_MS);
    const tracks = ['longDistance-AVE.out', ...['C6', 'C2', 'C1', 'C3', 'C5'].flatMap((line) => bothWays(`commuter-${line}`))];
    return {
      observedAt: recent.length ? Math.max(...recent.map((train) => train.time * 1000)) : null,
      data: recent.map((t) =>
        toVehicle(
          network,
          'longDistance',
          tracks,
          {
            id: `LD-${t.codComercial}`,
            lineId: 'longDistance-AVE',
            line: t.codComercial.replace(/^0+/, ''),
            lon: t.longitud,
            lat: t.latitud,
            at: t.time * 1000,
            next: t.codEstSig,
            arrivesAt: clockOrNull(t.horaLlegadaSigEst),
            destination: t.codDestino,
            delayMin: minutesOrNull(t.ultRetraso),
          },
          LONG_DISTANCE_TOP_SPEED,
        ),
      ),
    };
  },
});
