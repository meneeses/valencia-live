import * as v from 'valibot';
import type { Notice } from '../domain/model.ts';
import type { Network } from '../domain/timetable.ts';
import type { SourceAdapter } from '../resilience/source.ts';

const Second = v.nullable(v.pipe(v.union([v.string(), v.number()]), v.transform(Number)));
const Answer = v.object({
  at: v.nullable(v.pipe(v.string(), v.transform(Number))),
  notices: v.array(v.object({ id: v.string(), lines: v.array(v.string()), stops: v.array(v.string()), es: v.string(), va: v.nullable(v.string()), start: Second, end: Second })),
});

/** Works, changed timetables and lifts out of service on the commuter lines, while they last. */
export const noticesFromRenfe = (api: string, loadNetwork: () => Promise<Network>): SourceAdapter<Notice[]> => ({
  id: 'notices-renfe',
  async load(http) {
    const [{ at, notices }, { stations }] = await Promise.all([http(`${api}?feed=notices`, Answer), loadNetwork()]);
    const now = Date.now() / 1000;
    return {
      observedAt: at ? at * 1000 : null,
      data: notices
        .filter(({ start, end }) => (start ?? 0) <= now && (end ?? Infinity) > now)
        .map(({ id, lines, stops, es, va }) => ({ id, lines, stops: stops.flatMap((code) => stations[code] ?? []), es, va }))
        .filter(({ lines, stops }) => lines.length > 0 || stops.length > 0),
    };
  },
});
