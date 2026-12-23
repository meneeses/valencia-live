import format from './format.json' with { type: 'json' };

/** Written by scripts/region-build.mjs: names and order of the ground layers and road kinds. */
export const GROUND_LAYERS: readonly string[] = format.layers;
export const ROAD_WIDTHS: readonly number[] = Object.values(format.roads);
export const ROAD_KINDS: readonly string[] = Object.keys(format.roads);

/** Everything that is not covered by a layer. */
export const LAND = GROUND_LAYERS.length;
export const isWater = (layer: string): boolean => layer === 'sea' || layer === 'water';

/** How a building ends at the top. */
export const FLAT = 0;
export const HIPPED = 1;
export const GABLED = 2;
export const SHED = 3;
/** A whole block of a distant town, melted into one low shape. */
export const MELTED = 4;
