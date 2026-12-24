// Turns timetables and routes into what the browser loads:
//   src/data/tracks.json                  lines, where they run and where they stop, station names
//   src/data/transit/{metro,trains,bus,metrobus}.json    who leaves when, for every day the operator published
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { REGION, project } from './region-config.mjs';
import { openZip } from './lib/zip.mjs';
import { railGraph } from './lib/rails.mjs';
import { endsOf, linesOf } from '../src/domain/lines.ts';

const CACHE = '.cache/transit';
const MARGIN = 1_500;
const [minX, maxZ] = project(REGION.west, REGION.south);
const [maxX, minZ] = project(REGION.east, REGION.north);
const inside = ([x, z]) => x > minX - MARGIN && x < maxX + MARGIN && z > minZ - MARGIN && z < maxZ + MARGIN;

const tracks = {};
const lines = {};
const stations = {};

function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [[ax, az], [bx, bz]] = [points[0], points.at(-1)];
  const length = Math.hypot(bx - ax, bz - az);
  let [worst, index] = [0, 0];
  points.forEach(([x, z], i) => {
    const d = length ? Math.abs((bx - ax) * (az - z) - (ax - x) * (bz - az)) / length : Math.hypot(x - ax, z - az);
    if (d > worst) [worst, index] = [d, i];
  });
  if (worst <= tolerance) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

/** Rounds off the zigzag of hopping between parallel tracks. */
const smooth = (points) =>
  points.map((point, i) => {
    if (i === 0 || i === points.length - 1) return point;
    const near = points.slice(Math.max(0, i - 3), i + 4);
    return [near.reduce((s, p) => s + p[0], 0) / near.length, near.reduce((s, p) => s + p[1], 0) / near.length];
  });

/** Distance along a line of the point nearest to (x, z), looking only beyond `after`. */
function along(points, [x, z], after = 0) {
  let best = { distance: Infinity, at: after };
  let run = 0;
  for (let i = 1; i < points.length; i++) {
    const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];
    const length = Math.hypot(bx - ax, bz - az);
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (length * length || 1)));
    const distance = Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t);
    const at = run + length * t;
    if (at >= after - 1 && distance < best.distance - 0.5) best = { distance, at };
    run += length;
  }
  return best;
}

/**
 * Distances along a line of stops that come in order. A bus passes some streets twice, so the nearest
 * point is not always the right one: of all orders that fit, this takes the one closest to the stops,
 * with the published distances as a hint.
 */
function inOrder(points, stops, hints) {
  const passes = stops.map(({ at: [x, z] }) => {
    const found = [];
    let run = 0;
    let open = null;
    for (let i = 1; i < points.length; i++) {
      const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];
      const length = Math.hypot(bx - ax, bz - az);
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (length * length || 1)));
      const off = Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t);
      if (off > 150) open = null;
      else if (!open) found.push((open = { off, at: run + length * t }));
      else if (off < open.off) Object.assign(open, { off, at: run + length * t });
      run += length;
    }
    return found.length ? found : [{ ...along(points, [x, z]), off: 150 }];
  });
  let row = passes[0].map((pass) => ({ ...pass, cost: pass.off + Math.abs(pass.at - hints[0]) * 0.03, back: null }));
  for (let i = 1; i < passes.length; i++) {
    row = passes[i].map((pass) => {
      let best = { cost: Infinity, back: null };
      for (const before of row) {
        const step = pass.at - before.at;
        const cost = before.cost + pass.off + Math.abs(step - (hints[i] - hints[i - 1])) * 0.05 + (step < 0 ? 5_000 : 0);
        if (cost < best.cost) best = { cost, back: before };
      }
      return { ...pass, ...best };
    });
  }
  const places = [];
  for (let pass = row.reduce((a, b) => (b.cost < a.cost ? b : a)); pass; pass = pass.back) places.unshift(pass.at);
  return places.map((at, i) => Math.max(at, ...places.slice(0, i)));
}

const flat = (points) => points.flat().map((n) => Math.round(n * 2) / 2);

function addTrack(id, line, points, stops, loop = false) {
  const path = simplify(points, 1.5);
  let after = 0;
  tracks[id] = {
    line,
    ...(loop && { loop: true }),
    points: flat(path),
    stops: stops.map(({ id: stop, name, at }) => {
      after = along(path, at, after).at;
      return [stop, name, Math.round(after)];
    }),
  };
  return tracks[id];
}

const seconds = (text) => {
  const [h, m, s] = text.split(':').map(Number);
  return h * 3600 + m * 60 + s;
};

/** Runs of a line that share stops and times differ only in when they start. */
function pack(trips, days) {
  const patterns = [];
  const known = new Map();
  const services = new Map();
  for (const { service, number, track, headsign, times } of trips) {
    const start = times[0][1];
    const pattern = { track, headsign, stops: times.map(([stop]) => stop), times: times.flatMap(([, arrive, leave]) => [arrive - start, leave - start]) };
    const key = JSON.stringify(pattern);
    if (!known.has(key)) known.set(key, patterns.push(pattern) - 1);
    if (!services.has(service)) services.set(service, []);
    services.get(service).push([known.get(key), start, ...(number ? [number] : [])]);
  }
  // Many services are the same list of trains under another name.
  const lists = [];
  const names = new Map();
  const listOf = (service) => {
    const list = (services.get(service) ?? []).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const key = JSON.stringify(list);
    if (!names.has(key)) names.set(key, lists.push(list) - 1);
    return names.get(key);
  };
  const calendar = Object.fromEntries([...days].sort().map(([day, active]) => [day, active.filter((s) => services.has(s)).map(listOf)]));
  return { patterns, services: lists, days: calendar };
}

function daysOf(calendar, exceptions) {
  const days = new Map();
  const add = (day, service) => days.set(day, [...(days.get(day) ?? []), service]);
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (const row of calendar) {
    const date = (text) => Date.UTC(+text.slice(0, 4), +text.slice(4, 6) - 1, +text.slice(6, 8));
    for (let t = date(row.start_date); t <= date(row.end_date); t += 86_400_000) {
      const day = new Date(t);
      if (row[names[day.getUTCDay()]] === '1') add(day.toISOString().slice(0, 10).replaceAll('-', ''), row.service_id);
    }
  }
  for (const { service_id: service, date, exception_type: type } of exceptions) {
    if (type === '1') add(date, service);
    else days.set(date, (days.get(date) ?? []).filter((s) => s !== service));
  }
  return days;
}

const collect = async (rows) => {
  const list = [];
  for await (const row of rows) list.push(row);
  return list;
};

async function timetable(file, { mode, isOurs, trackOf, stationNames }) {
  const zip = openZip(`${CACHE}/${file}`);
  const stops = new Map();
  for await (const s of zip.rows('stops.txt')) stops.set(s.stop_id, { id: s.stop_id, name: s.stop_name, at: project(Number(s.stop_lon), Number(s.stop_lat)) });
  if (stationNames) for (const { id, name } of stops.values()) stationNames.set(id, name);
  const routes = new Map((await collect(zip.rows('routes.txt'))).filter(isOurs).map((r) => [r.route_id, r]));
  const trips = new Map();
  for await (const t of zip.rows('trips.txt')) if (routes.has(t.route_id)) trips.set(t.trip_id, { ...t, times: [] });
  for await (const row of zip.rows('stop_times.txt')) {
    trips.get(row.trip_id)?.times.push([Number(row.stop_sequence), row.stop_id, seconds(row.arrival_time), seconds(row.departure_time)]);
  }
  const shapes = new Map();
  for await (const p of zip.rows('shapes.txt')) {
    if (!shapes.has(p.shape_id)) shapes.set(p.shape_id, []);
    shapes.get(p.shape_id).push([Number(p.shape_pt_sequence), ...project(Number(p.shape_pt_lon), Number(p.shape_pt_lat))]);
  }
  for (const shape of shapes.values()) shape.sort((a, b) => a[0] - b[0]);

  const runs = [];
  for (const trip of trips.values()) {
    const route = routes.get(trip.route_id);
    trip.times.sort((a, b) => a[0] - b[0]);
    const all = trip.times.map(([, stop, arrive, leave]) => ({ stop: stops.get(stop), arrive, leave }));
    const first = all.findIndex(({ stop }) => inside(stop.at));
    const last = all.findLastIndex(({ stop }) => inside(stop.at));
    if (first < 0 || last - first < 1) continue;
    const kept = all.slice(first, last + 1);
    const line = `${mode(route)}-${route.route_short_name}`;
    const track = trackOf({ line, trip, kept, shapes });
    if (!track) continue;
    const destination = trip.trip_headsign || all.at(-1).stop.name;
    const places = kept.map(({ stop }) => tracks[track].stops.findIndex(([id]) => id === stop.id));
    // A stop off the line would send the train backwards.
    if (places.some((p, i) => p < 0 || (i && p <= places[i - 1]))) continue;
    runs.push({
      service: trip.service_id,
      number: trip.block_id ? Number(trip.block_id.slice(5)) : 0,
      track,
      headsign: destination.replace(/\s+/g, ' ').trim(),
      times: kept.map(({ arrive, leave }, i) => [places[i], arrive, leave]),
    });
    const usual = lines[line] ?? { name: route.route_short_name, mode: mode(route), colors: {} };
    usual.colors[route.route_color] = (usual.colors[route.route_color] ?? 0) + 1;
    lines[line] = usual;
  }
  return pack(runs, daysOf(await collect(zip.rows('calendar.txt')), await collect(zip.rows('calendar_dates.txt'))));
}

function write(name, data, source) {
  const days = Object.keys(data.days);
  const text = JSON.stringify({ source, from: days[0], to: days.at(-1), ...data });
  mkdirSync('src/data/transit', { recursive: true });
  writeFileSync(`src/data/transit/${name}.json`, text);
  console.log(name, `${Math.round(text.length / 1024)} KB`, days[0], days.at(-1), `${data.patterns.length} patterns, ${data.services.length} services`, data.services.map((s) => s.length).join(' '));
}

// ---- metro and tram -----------------------------------------------------------------------

const transit = railGraph('transit');
const hops = new Map();
const hop = (from, to) => {
  const key = `${from.id}>${to.id}`;
  if (!hops.has(key)) {
    const path = transit.route(from.at, to.at);
    hops.set(key, path ? smooth(path) : [from.at, to.at]);
    if (!path) console.log('no rails on the map between', from.name, 'and', to.name);
  }
  return hops.get(key);
};
const trackIds = new Map();
/** One track per line and list of stops. A short run gets its own: there are few of them. */
function trackByStops({ line, kept }) {
  const key = `${line}:${kept.map(({ stop }) => stop.id).join()}`;
  if (!trackIds.has(key)) {
    const id = `${line}.${[...trackIds.values()].filter((t) => t.startsWith(`${line}.`)).length}`;
    trackIds.set(key, id);
    const points = kept.slice(1).flatMap(({ stop }, i) => hop(kept[i].stop, stop));
    addTrack(id, line, points, kept.map(({ stop }) => stop));
  }
  return trackIds.get(key);
}
const metro = await timetable('metro.zip', {
  mode: (route) => (route.route_type === '0' || ['4', '6', '8', '10'].includes(route.route_short_name) ? 'tram' : 'metro'),
  isOurs: () => true,
  trackOf: trackByStops,
});
write('metro', metro, 'Ferrocarrils de la Generalitat Valenciana');

// ---- Cercanias ----------------------------------------------------------------------------

// Codes that live trains refer to: the stations around Valencia, and where long-distance trains go.
const names = new Map();
const AFAR = { '03216': 'València Joaquín Sorolla', 60000: 'Madrid Puerta de Atocha', 17000: 'Madrid Chamartín', 71801: 'Barcelona Sants', 60911: 'Alacant', 61200: 'Murcia', 65400: 'Vinaròs' };
const nord = project(-0.3775, 39.4662);
const trains = await timetable('renfe.zip', {
  mode: () => 'commuter',
  stationNames: names,
  // Type 3 are the replacement buses.
  isOurs: (route) => route.route_id.startsWith('40T') && route.route_type === '2' && /^C\d/.test(route.route_short_name),
  trackOf({ line, trip, kept, shapes }) {
    const shape = shapes.get(trip.shape_id);
    if (!shape) return null;
    const towards = shape.map(([, x, z]) => [x, z]);
    const at = kept.map(({ stop }) => along(towards, stop.at).at);
    const backwards = at[0] > at.at(-1);
    // Which way a shape was drawn says nothing about which way the train goes: the terminus does.
    const fromNord = ({ stop }) => Math.hypot(stop.at[0] - nord[0], stop.at[1] - nord[1]);
    const id = `${line}.${fromNord(kept[0]) < fromNord(kept.at(-1)) ? 'out' : 'in'}`;
    const points = (backwards ? towards.toReversed() : towards).filter(inside);
    const known = tracks[id];
    if (!known) addTrack(id, line, points, []);
    // The track of a line serves all its trains, so it collects every stop that any of them makes.
    for (const { stop } of kept) {
      const track = tracks[id];
      if (track.stops.some(([known]) => known === stop.id)) continue;
      const path = track.points.reduce((list, n, i) => (i % 2 ? list.at(-1).push(n) : list.push([n]), list), []);
      track.stops.push([stop.id, stop.name, Math.round(along(path, stop.at).at)]);
      track.stops.sort((a, b) => a[2] - b[2]);
    }
    return id;
  },
});
write('trains', trains, 'Renfe');
{
  const near = [...names].filter(([id]) => /^6[4-9]\d{3}$/.test(id));
  Object.assign(stations, Object.fromEntries(near), AFAR);
}

// ---- the high-speed line, which has no timetable here but does have trains ------------------

const rails = railGraph('rail');
const sorolla = project(-0.3817, 39.4589);
const west = rails.points.filter(([x]) => x < minX + 900);
console.log('rails that leave to the west', [...new Set(west.map(([, z]) => Math.round(z / 300) * 300))]);
{
  const exits = [...new Set(west.map(([, z]) => Math.round(z / 300) * 300))].map((z) => west.find((p) => Math.abs(p[1] - z) <= 300));
  let best = null;
  for (const exit of exits) {
    const path = exit && rails.route(sorolla, exit, 2.6);
    if (path) console.log('exit', exit.map(Math.round), path.length);
    if (path && (!best || exit[1] > best.exit[1])) best = { exit, path };
  }
  if (best) {
    lines['longDistance-AVE'] = { name: 'AVE', mode: 'longDistance', colors: { '7D2248': 1 } };
    addTrack('longDistance-AVE.out', 'longDistance-AVE', smooth(best.path), [{ id: '03216', name: 'València Joaquín Sorolla', at: sorolla }]);
  }
}

// ---- buses of the city and of the towns around it -----------------------------------------

// A line has a way out and a way back, and sometimes variants of them. Live buses do not say which
// way they go, so both ways that make up most of the service become one track that closes on itself.
/** `stopPrefix` keeps the stops of one company apart from those of another with the same numbers. */
async function buses(file, { name: table, source, color, stopPrefix = '', tolerance = 1.5 }) {
  const zip = openZip(`${CACHE}/${file}`);
  // Even or odd side of the street: the map shows that better than the name.
  const tidy = (name) => name.replace(/ \((im)?parell\)/g, '').replace(/\s+/g, ' ').trim().replace(/(\([^)]*)$/, '$1)');
  const stops = new Map();
  for await (const s of zip.rows('stops.txt')) stops.set(s.stop_id, { id: stopPrefix + s.stop_id, name: tidy(s.stop_name), at: project(Number(s.stop_lon), Number(s.stop_lat)) });
  const routes = new Map((await collect(zip.rows('routes.txt'))).map((r) => [r.route_id, r]));
  const trips = new Map();
  for await (const t of zip.rows('trips.txt')) {
    const { route_short_name: line, route_long_name: whole } = routes.get(t.route_id);
    // A round trip is signed "clockwise"; the towns on its way say more.
    const headsign = tidy(/^sentit /i.test(t.trip_headsign) ? whole : t.trip_headsign);
    trips.set(t.trip_id, { service: t.service_id, shape: t.shape_id, headsign, line, times: [] });
  }
  for await (const row of zip.rows('stop_times.txt')) {
    trips.get(row.trip_id)?.times.push([Number(row.stop_sequence), row.stop_id, seconds(row.arrival_time), seconds(row.departure_time), Number(row.shape_dist_traveled)]);
  }

  /** The ways to drive a line: who shares the list of stops shares the way. */
  const ways = new Map();
  for (const trip of trips.values()) {
    trip.times.sort((a, b) => a[0] - b[0]);
    // Some lines go further than the map does.
    const within = trip.times.map(([, stop]) => inside(stops.get(stop).at));
    trip.times = trip.times.slice(Math.max(0, within.indexOf(true)), within.lastIndexOf(true) + 1);
    if (trip.times.length < 2) continue;
    const key = `${trip.line}:${trip.times.map(([, stop]) => stop).join()}`;
    if (!ways.has(key)) ways.set(key, { line: trip.line, shape: trip.shape, stops: trip.times.map(([, stop]) => stops.get(stop)), far: trip.times.map((time) => time[4]), trips: 0 });
    trip.way = ways.get(key);
    trip.way.trips++;
  }
  // Two ways may share a shape, when one of them skips a stop.
  const wanted = Map.groupBy(ways.values(), (way) => way.shape);
  for (const way of ways.values()) way.points = [];
  for await (const p of zip.rows('shapes.txt')) {
    const point = [Number(p.shape_pt_sequence), ...project(Number(p.shape_pt_lon), Number(p.shape_pt_lat))];
    for (const way of wanted.get(p.shape_id) ?? []) way.points.push(point);
  }

  const lengthOf = (path) => path.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - path[i][0], z - path[i][1]), 0);
  for (const way of ways.values()) {
    way.points = simplify(way.points.sort((a, b) => a[0] - b[0]).map(([, x, z]) => [x, z]).filter(inside), tolerance);
    way.length = lengthOf(way.points);
    const [begin, whole] = [way.far[0], way.far.at(-1) - way.far[0] || 1];
    way.at = inOrder(way.points, way.stops, way.far.map((metres) => ((metres - begin) / whole) * way.length));
  }

  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const byLine = Map.groupBy(ways.values(), (way) => way.line);
  for (const [name, all] of byLine) {
    lines[`${table}-${name}`] = { name, mode: 'bus', colors: { [color]: 1 } };
    const left = all.toSorted((a, b) => b.trips - a.trips);
    let serial = 0;
    while (left.length) {
      const chain = [left.shift()];
      // On to the way that starts where this one ends, until it is back where it began.
      while (near(chain.at(-1).points.at(-1), chain[0].points[0]) > 60 || chain.length < 2) {
        const end = chain.at(-1).points.at(-1);
        const next = left.filter((way) => near(way.points[0], end) < 500 && way.trips > chain[0].trips * 0.3).sort((a, b) => b.trips - a.trips)[0];
        if (!next || chain.length === 3) break;
        left.splice(left.indexOf(next), 1);
        chain.push(next);
      }
      const id = `${table}-${name}.${serial++}`;
      const points = [];
      const list = [];
      let done = 0;
      for (const way of chain) {
        if (points.length) done += near(points.at(-1), way.points[0]);
        way.track = id;
        way.first = list.length;
        way.stops.forEach((stop, i) => list.push([stop.id, stop.name, Math.round(done + way.at[i])]));
        points.push(...way.points);
        done += way.length;
      }
      const loops = near(points.at(-1), points[0]) < 500 && chain.length > 1;
      if (loops) points.push(points[0]);
      tracks[id] = { line: `${table}-${name}`, ...(loops && { loop: true }), points: flat(points), stops: list };
    }
  }

  const runs = [...trips.values()].filter(({ way }) => way).map(({ service, headsign, way, times }) => ({ service, number: 0, track: way.track, headsign, times: times.map(([, , arrive, leave], i) => [way.first + i, arrive, leave]) }));
  write(table, pack(runs, daysOf(await collect(zip.rows('calendar.txt')), await collect(zip.rows('calendar_dates.txt')))), source);
}
await buses('emt-gtfs.zip', { name: 'bus', source: 'EMT València', color: 'C8102E' });
await buses('metrobus.zip', { name: 'metrobus', source: 'Metrobús, Autoritat de Transport Metropolità de València', color: 'E09600', stopPrefix: 'm', tolerance: 3 });

for (const file of readdirSync(CACHE).filter((name) => name.startsWith('emt-ruta-'))) {
  const name = decodeURIComponent(file.slice('emt-ruta-'.length, -'.json'.length));
  // The rest of that map is older than the timetable.
  if (!/^N/.test(name)) continue;
  const { features = [] } = JSON.parse(readFileSync(`${CACHE}/${file}`, 'utf8'));
  const { features: places = [] } = JSON.parse(readFileSync(`${CACHE}/emt-paradas-${encodeURIComponent(name)}.json`, 'utf8'));
  // Every piece runs from one node to the next and the last one closes the loop.
  const pieces = new Map();
  for (const { attributes, geometry } of features) {
    const from = attributes.id_tramo.slice(0, 9);
    if (geometry?.paths.length && !pieces.has(from)) pieces.set(from, { to: attributes.id_tramo.slice(9), points: geometry.paths.flat().map(([lon, lat]) => project(lon, lat)) });
  }
  if (pieces.size === 0) continue;
  const targets = new Set([...pieces.values()].map((p) => p.to));
  let node = [...pieces.keys()].find((k) => !targets.has(k)) ?? [...pieces.keys()].find((k) => k.startsWith('L')) ?? [...pieces.keys()][0];
  const first = node;
  const points = [];
  const order = [];
  const seen = new Set();
  while (pieces.has(node) && !seen.has(node)) {
    seen.add(node);
    if (node.startsWith('P')) order.push(String(Number(node.slice(1, 7))));
    points.push(...pieces.get(node).points);
    node = pieces.get(node).to;
  }
  const byId = new Map(places.map(({ attributes, geometry }) => [String(attributes.id_parada), { name: attributes.denominacion.replace(/\s*\(\d+\)\s*$/, '').trim(), at: project(geometry.x, geometry.y) }]));
  const stops = order.filter((id) => byId.has(id)).map((id) => ({ id, ...byId.get(id) }));
  lines[`bus-${name}`] = { name, mode: 'bus', colors: { '22345F': 1 } };
  addTrack(`bus-${name}.0`, `bus-${name}`, points, stops, node === first);
}

for (const line of Object.values(lines)) {
  const [[color]] = Object.entries(line.colors).sort((a, b) => b[1] - a[1]);
  line.color = `#${color.toLowerCase()}`;
  delete line.colors;
}
// Both ends of each line, so that it can be told from the others before anyone asks for its timetable.
const tables = ['bus', 'metrobus', 'metro', 'trains'].map((name) => JSON.parse(readFileSync(`src/data/transit/${name}.json`, 'utf8')));
for (const line of linesOf(tables, { lines, tracks, stations })) lines[line.id].ends = endsOf(line);

const text = JSON.stringify({ lines, tracks, stations });
writeFileSync('src/data/tracks.json', `${text}\n`);
console.log('tracks', Object.keys(tracks).length, `${Math.round(text.length / 1024)} KB`, Object.entries(lines).map(([id, l]) => `${id} ${l.color}`).join(', '));
