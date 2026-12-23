import * as v from 'valibot';
import { SourceError } from '../resilience/errors.ts';

const SERVICES = 'https://geoportal.valencia.es/server/rest/services/OPENDATA';

/** Asks only for the columns we use, and for geometry only when we do not already have it. */
export function cityLayerUrl(layer: string, fields: readonly string[], options: { geometry: boolean }): string {
  const query = new URLSearchParams({
    where: '1=1',
    outFields: fields.join(','),
    returnGeometry: String(options.geometry),
    outSR: '4326',
    geometryPrecision: '5',
    f: options.geometry ? 'geojson' : 'json',
  });
  return `${SERVICES}/${layer}/query?${query}`;
}

/**
 * Two ArcGIS habits turn into failures here. Errors arrive with status 200 and no `features`,
 * and a broken layer answers with an empty list: the city's own Valenbisi layer (228) does
 * exactly that today. For these layers zero rows is never true, so it is not accepted.
 */
export const tableOf = <T extends v.GenericSchema>(attributes: T) =>
  v.object({ features: v.pipe(v.array(v.object({ attributes })), v.minLength(1, 'The layer is empty')) });

export const pointsOf = <T extends v.GenericSchema>(properties: T) =>
  v.object({
    features: v.pipe(
      v.array(
        v.object({
          geometry: v.object({ type: v.literal('Point'), coordinates: v.tuple([v.number(), v.number()]) }),
          properties,
        }),
      ),
      v.minLength(1, 'The layer is empty'),
    ),
  });

/** A feed that answers with yesterday's numbers is down, whatever its HTTP status says. */
export function keepRecent<T>(rows: T[], observedAt: (row: T) => number, maxAgeMs: number): T[] {
  const recent = rows.filter((row) => Date.now() - observedAt(row) <= maxAgeMs);
  if (recent.length === 0) throw new SourceError('outdated', 'Every value is older than we accept');
  return recent;
}
