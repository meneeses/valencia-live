import { useEffect, useRef, useState } from 'react';
import { city } from '../app.ts';
import type { CityData } from '../domain/model.ts';
import { sunPosition } from '../domain/sun.ts';
import type { CityScene, LayerId, Selection } from '../scene/city-scene.ts';
import type { CityModel } from '../scene/city-model.ts';
import type { Copy } from './i18n.ts';
import { FEED_IDS } from '../domain/model.ts';

interface Props {
  copy: Copy;
  lightAt: number;
  hidden: ReadonlySet<LayerId>;
  selection: Selection | null;
  onReady: (scene: CityScene) => void;
  onFailed: () => void;
  onSelect: (selection: Selection | null) => void;
  onUserMove: () => void;
}

/** three.js and the city arrive after the interface, in parallel, and off the main thread. */
function loadModel(): Promise<CityModel> {
  const worker = new Worker(new URL('../scene/city.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<CityModel>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ model: CityModel } | { error: string }>) =>
      'model' in data ? resolve(data.model) : reject(new Error(data.error));
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage(new URL(`${import.meta.env.BASE_URL}city.bin.gz`, location.href).href);
  }).finally(() => worker.terminate());
}

const readings = (): Partial<CityData> =>
  Object.fromEntries(FEED_IDS.flatMap((id) => (city.feeds[id].state.reading ? [[id, city.feeds[id].state.reading.data]] : [])));

export function Stage(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CityScene | null>(null);
  const callbacks = useRef(props);
  callbacks.current = props;

  useEffect(() => {
    let live: CityScene | null = null;
    let cancelled = false;
    Promise.all([import('../scene/city-scene.ts'), loadModel()])
      .then(([module, model]) => {
        if (cancelled) return;
        live = new module.CityScene({
          canvas: canvas.current!,
          labels: labels.current!,
          model,
          lite: matchMedia('(pointer: coarse), (max-width: 760px)').matches,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          onSelect: (selection) => callbacks.current.onSelect(selection),
          onUserMove: () => callbacks.current.onUserMove(),
        });
        live.setSun(sunPosition(callbacks.current.lightAt));
        if (import.meta.env.DEV) Object.assign(window, { scene: live });
        setScene(live);
        callbacks.current.onReady(live);
      })
      .catch((error: unknown) => {
        console.warn('The 3D model could not start', error);
        if (!cancelled) callbacks.current.onFailed();
      });
    return () => {
      cancelled = true;
      live?.dispose();
    };
  }, []);

  useEffect(() => scene?.setSun(sunPosition(props.lightAt)), [scene, props.lightAt]);
  useEffect(() => scene?.setHidden(props.hidden), [scene, props.hidden]);
  useEffect(() => scene?.select(props.selection), [scene, props.selection]);

  // Straight from the feeds to the scene: React does not need to render for a column to grow.
  useEffect(() => {
    if (!scene) return;
    const push = () => scene.setData(readings());
    push();
    const stops = FEED_IDS.map((id) => {
      let shown: unknown = city.feeds[id].state.reading?.data;
      return city.feeds[id].subscribe(() => {
        const data = city.feeds[id].state.reading?.data;
        if (data === shown) return;
        shown = data;
        push();
      });
    });
    return () => stops.forEach((stop) => stop());
  }, [scene]);

  return (
    <div className="stage" data-ready={scene !== null}>
      <canvas ref={canvas} tabIndex={0} role="application" aria-label={props.copy.mapLabel} />
      <div ref={labels} className="signs" aria-hidden="true" />
    </div>
  );
}
