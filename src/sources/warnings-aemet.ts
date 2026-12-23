import * as v from 'valibot';
import type { Warning, WarningLevel } from '../domain/model.ts';
import { fromMadridClock } from '../domain/timetable.ts';
import type { SourceAdapter } from '../resilience/source.ts';

const Rss = v.object({ at: v.nullable(v.string()), warnings: v.array(v.object({ title: v.string(), description: v.string() })) });

const LEVELS: Record<string, WarningLevel> = { amarillo: 'yellow', naranja: 'orange', rojo: 'red' };

/** "de 18:00 22-12-2026 CET (UTC+1) a 23:59 22-12-2026 CET (UTC+1)", in local time both. */
const PERIOD = /de (\d\d:\d\d) (\d\d)-(\d\d)-(\d{4}).* a (\d\d:\d\d) (\d\d)-(\d\d)-(\d{4})/;

/** Official warnings of the Spanish weather agency, only those still in force or to come. */
export const warningsFromAemet = (api: string): SourceAdapter<Warning[]> => ({
  id: 'warnings-aemet',
  async load(http) {
    const { at, warnings } = await http(`${api}?feed=warnings`, Rss);
    const published = at ? Date.parse(at) : Number.NaN;
    return {
      observedAt: Number.isNaN(published) ? null : published,
      data: warnings.flatMap(({ title, description }) => {
        const [, level, phenomenon, zone] = title.match(/Nivel (\w+)\. ([^.]+)\. (.+)$/) ?? [];
        const period = description.match(PERIOD);
        const severity = level && LEVELS[level];
        if (!severity || !phenomenon || !zone || !period) return [];
        const [, fromTime, fromDay, fromMonth, fromYear, toTime, toDay, toMonth, toYear] = period;
        const from = fromMadridClock(`${fromYear}-${fromMonth}-${fromDay}T${fromTime}:00`);
        const to = fromMadridClock(`${toYear}-${toMonth}-${toDay}T${toTime}:00`);
        return to > Date.now() ? [{ level: severity, phenomenon, zone, from, to }] : [];
      }),
    };
  },
});
