import { parseBase, parseChunk, type HeightGrid } from './region-model.ts';

export interface Job {
  id: number;
  url: string;
  /** Set for a chunk; without it the file is the base. */
  chunkMetres?: number;
}

/** The relief comes with the base, which is always asked for first. */
let hills: HeightGrid | null = null;

self.onmessage = async ({ data: { id, url, chunkMetres } }: MessageEvent<Job>) => {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = await inflate(await response.arrayBuffer());
    let model;
    if (chunkMetres === undefined) {
      model = parseBase(bytes);
      hills = structuredClone(model.hills.near);
    } else model = parseChunk(bytes, chunkMetres, hills);
    self.postMessage({ id, model }, { transfer: buffersOf(model) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};

/** Handing the arrays over instead of copying them keeps the main thread free. */
function buffersOf(value: unknown): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) return [value.buffer as ArrayBuffer];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(buffersOf);
}

/** Some servers label .gz files as encoded and the browser unpacks them first: look, don't assume. */
async function inflate(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const magic = new Uint8Array(bytes, 0, 2);
  if (magic[0] !== 0x1f || magic[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
