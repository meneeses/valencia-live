import { useEffect, useRef, useState } from 'react';
import type { CityScene } from '../scene/city-scene.ts';
import type { Copy } from './i18n.ts';
import { Icon } from './Icon.tsx';

const FLAT = 80;
const TILTED = 28;

/** Where I am, what the map shows, compass, tilt and zoom, for whoever does not know the gestures. */
export function MapTools({ copy, scene, city, onCity, onNearMe }: { copy: Copy; scene: CityScene; city: boolean; onCity: () => void; onNearMe: () => void }) {
  const needle = useRef<SVGSVGElement>(null);
  const [flat, setFlat] = useState(false);
  useEffect(() => {
    const show = ({ from, pitch }: { from: number; pitch: number }) => {
      // The needle points north: the camera stands in the south when north is up.
      needle.current?.style.setProperty('rotate', `${180 - from}deg`);
      setFlat(pitch > 62);
    };
    scene.onView = show;
    show(scene.rig.view);
    return () => void (scene.onView = () => {});
  }, [scene]);
  return (
    <div className="map-tools" role="group" aria-label={copy.map.label}>
      <button type="button" onClick={onNearMe} aria-label={copy.trip.me} title={copy.trip.me}>
        <Icon name="near" />
      </button>
      <button type="button" aria-expanded={city} onClick={onCity} aria-label={copy.city.open} title={copy.city.open}>
        <Icon name="layers" />
      </button>
      <button type="button" onClick={() => scene.nudge({ from: 180 })} aria-label={copy.map.north} title={copy.map.north}>
        <svg ref={needle} className="needle" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.500 16 12H8z" fill="#c23626" />
          <path d="M12 21.500 8 12h8z" fill="#b9c8e2" />
        </svg>
      </button>
      <button type="button" className="dimension" onClick={() => scene.nudge({ pitch: flat ? TILTED : FLAT })} aria-label={flat ? `3D: ${copy.map.tilted}` : `2D: ${copy.map.flat}`} title={flat ? copy.map.tilted : copy.map.flat}>
        {flat ? '3D' : '2D'}
      </button>
      <button type="button" className="optional" onClick={() => scene.nudge({ closer: 0.6 })} aria-label={copy.map.closer} title={copy.map.closer}>
        <Icon name="plus" />
      </button>
      <button type="button" className="optional" onClick={() => scene.nudge({ closer: 1.65 })} aria-label={copy.map.further} title={copy.map.further}>
        <Icon name="minus" />
      </button>
    </div>
  );
}
