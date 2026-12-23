import { parseCity } from './city-model.ts';

self.onmessage = async ({ data: url }: MessageEvent<string>) => {
  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    const model = parseCity(await inflate(bytes));
    const buffers = [
      ...model.ground.flatMap((layer) => [layer.positions.buffer, layer.indices.buffer]),
      model.roads.positions.buffer,
      model.roads.indices.buffer,
      ...model.buildings.flatMap((chunk) => [chunk.positions.buffer, chunk.traits.buffer, chunk.indices.buffer]),
      model.trees.buffer,
    ] as ArrayBuffer[];
    self.postMessage({ model }, { transfer: buffers });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};

/** Some servers label .gz files as encoded and the browser unpacks them first: look, don't assume. */
async function inflate(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const magic = new Uint8Array(bytes, 0, 2);
  if (magic[0] !== 0x1f || magic[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
