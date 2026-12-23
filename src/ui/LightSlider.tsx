import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMinutes, MINUTES_PER_DAY, minutesInValencia, todayAt } from '../domain/clock.ts';
import { sunPosition } from '../domain/sun.ts';
import type { Copy } from './i18n.ts';
import { Icon } from './Icon.tsx';

interface Props {
  copy: Copy;
  now: number;
  /** Minute of the day chosen by the visitor, or null to follow the real sun. */
  chosen: number | null;
  onChange: (minutes: number | null) => void;
}

/** A whole day goes by in this time. */
const DAY_SECONDS = 48;
const STEP_MS = 40;

/** Changes the light and nothing else, and says so. */
export function LightSlider({ copy, now, chosen, onChange }: Props) {
  const current = minutesInValencia(now);
  const day = Math.floor(now / 86_400_000);
  const sky = useMemo(() => skyGradient(day * 86_400_000 + 43_200_000), [day]);
  const shown = chosen ?? current;
  const [playing, setPlaying] = useState(false);
  const minute = useRef(shown);
  minute.current = shown;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const time = performance.now();
      onChange((minute.current + ((time - last) / 1000 / DAY_SECONDS) * MINUTES_PER_DAY) % MINUTES_PER_DAY);
      last = time;
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [playing, onChange]);
  return (
    <div className="tile light" data-following={chosen === null}>
      <div className="light-head">
        <button type="button" className="play" aria-label={playing ? copy.light.pause : copy.light.play} title={playing ? copy.light.pause : copy.light.play} onClick={() => setPlaying(!playing)}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <span>
          {copy.light.label} <b>{formatMinutes(shown)}</b> {chosen === null && copy.light.now}
        </span>
        {chosen !== null && (
          <button type="button" className="link" onClick={() => (setPlaying(false), onChange(null))}>
            {copy.light.back}
          </button>
        )}
      </div>
      <div className="track">
        <input
          type="range"
          min={0}
          max={MINUTES_PER_DAY - 1}
          step={5}
          value={shown}
          aria-label={copy.light.slider}
          aria-valuetext={formatMinutes(shown)}
          style={{ backgroundImage: sky }}
          onChange={(event) => (setPlaying(false), onChange(event.target.valueAsNumber))}
        />
        <span className="now-mark" style={{ left: `${(current / MINUTES_PER_DAY) * 100}%` }} aria-hidden="true" />
      </div>
      <p className="note">{copy.light.note}</p>
    </div>
  );
}

function skyGradient(noonMs: number): string {
  const stops = Array.from({ length: 49 }, (_, i) => {
    const { altitude } = sunPosition(todayAt((i / 48) * MINUTES_PER_DAY, noonMs));
    const color = altitude < -10 ? '#1c2c66' : altitude < -3 ? '#7d6b9c' : altitude < 4 ? '#f2a071' : altitude < 14 ? '#f3d28f' : '#8cc6ee';
    return `${color} ${((i / 48) * 100).toFixed(1)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
