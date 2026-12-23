import type { BaseModel, ChunkModel } from './region-model.ts';
import type { Job } from './region.worker.ts';

export interface RegionLoader {
  base: Promise<BaseModel>;
  chunk: (key: string) => Promise<ChunkModel>;
  dispose: () => void;
}

type Answer = { id: number; model: BaseModel | ChunkModel } | { id: number; error: string };

/** Downloads and unpacks the model in one worker, off the main thread. */
export function createRegionLoader(baseUrl: string): RegionLoader {
  const worker = new Worker(new URL('./region.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (model: never) => void; reject: (error: Error) => void }>();
  let serial = 0;
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if ('model' in data) job?.resolve(data.model as never);
    else job?.reject(new Error(data.error));
  };
  worker.onerror = (event) => {
    for (const { reject } of waiting.values()) reject(new Error(event.message));
    waiting.clear();
  };
  const ask = <T>(job: Omit<Job, 'id'>) =>
    new Promise<T>((resolve, reject) => {
      const id = ++serial;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ ...job, id } satisfies Job);
    });

  const base = ask<BaseModel>({ url: `${baseUrl}base.bin.gz` });
  return {
    base,
    async chunk(key) {
      const { build, chunkMetres } = await base;
      // The build number changes with the model, so an old cache cannot mix with a new base.
      return ask<ChunkModel>({ url: `${baseUrl}${key}.bin.gz?v=${build}`, chunkMetres });
    },
    dispose: () => worker.terminate(),
  };
}
