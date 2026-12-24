// Compares the timetables that transit:build just wrote with the ones in the last commit, and fails
// if one of them must not be published. Run it before committing them.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { serviceDay, type Network, type Timetable } from '../src/domain/timetable.ts';
import { problemsWith, sizeOf } from './lib/renewal.ts';

const written = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const committed = (path: string) => JSON.parse(execFileSync('git', ['show', `HEAD:${path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

const TRACKS = 'src/data/tracks.json';
const [network, networkBefore]: Network[] = [written(TRACKS), committed(TRACKS)];
const today = serviceDay(Date.now(), 0).key;
let failed = false;
for (const name of ['bus', 'metrobus', 'metro', 'trains']) {
  const path = `src/data/transit/${name}.json`;
  const [next, last]: Timetable[] = [written(path), committed(path)];
  const [size, before] = [sizeOf(next!, network!), sizeOf(last!, networkBefore!)];
  console.log(`${name}: ${next!.from} to ${next!.to} (was ${last!.from} to ${last!.to}), ${size.lines.length} lines (${before.lines.length}), ${size.trips} trips on the busiest day (${before.trips})`);
  for (const problem of problemsWith(next!, size, before, today)) {
    failed = true;
    // GitHub shows a line that begins like this on the page of the run.
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}The ${name} timetable is not fit to publish: ${problem}`);
  }
}
if (failed) process.exitCode = 1;
