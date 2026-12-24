import { useEffect, useRef } from 'react';
import type { Copy } from './i18n.ts';

const SOURCES = [
  ['City buses, live', 'EMT València, through the city’s map server', 'https://geoportal.valencia.es'],
  ['Bus timetable and routes', 'EMT València, open data of the city (CC BY 4.0)', 'https://opendata.vlci.valencia.es'],
  ['Metrobús buses, live', 'The web app of Metrobús', 'https://metrobus.softoursistemas.com'],
  ['Metrobús timetable and routes', 'Autoritat de Transport Metropolità de València', 'https://metgovalencia.com'],
  ['Trains, timetable and notices', 'Renfe Data (CC BY 4.0)', 'https://data.renfe.com'],
  ['Metro and tram timetable', 'Metrovalencia (FGV)', 'https://www.metrovalencia.es'],
  ['Weather warnings', '© AEMET', 'https://www.aemet.es/es/eltiempo/prediccion/avisos?k=val'],
  ['Hills', 'Terrain Tiles (Mapzen, AWS): SRTM, EU-DEM, IGN', 'https://registry.opendata.aws/terrain-tiles/'],
  ['Buildings, streets and walks, parks, names', 'OpenStreetMap (ODbL), OpenMapTiles, OpenFreeMap', 'https://www.openstreetmap.org/copyright'],
  ['Traffic, counts, parking, air, weather, trees', 'Ajuntament de València (CC BY 4.0)', 'https://opendata.vlci.valencia.es'],
  ['Valenbisi', 'JCDecaux (Licence Ouverte)', 'https://developer.jcdecaux.com/#/opendata/licence'],
  ['Valenbisi, stand-in', 'CityBikes', 'https://citybik.es'],
  ['Air and weather, stand-in', 'Open-Meteo, CAMS (CC BY 4.0)', 'https://open-meteo.com/en/licence'],
] as const;

export function About({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="tile about"
      aria-labelledby="about-title"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
    >
      <div>
        <header>
          <h2 id="about-title">{copy.about.title}</h2>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()} aria-label={copy.close}>
            ×
          </button>
        </header>
        {copy.about.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        <p>{copy.about.privacy}</p>
        <p>
          {copy.about.wrong} <a href="https://github.com/meneeses/valencia-live/issues/new">{copy.about.tell}</a>.
        </p>
        <p>{copy.about.warnings}</p>
        <p>{copy.about.keys}</p>
        <h3>{copy.about.data}</h3>
        <ul>
          {SOURCES.map(([what, who, href]) => (
            <li key={what}>
              {what}: <a href={href}>{who}</a>
            </li>
          ))}
        </ul>
        <p className="by">
          {copy.about.by} <a href="https://devmeneses.com">João Meneses</a>. <a href="https://github.com/meneeses/valencia-live">{copy.about.code}</a>
        </p>
      </div>
    </dialog>
  );
}
