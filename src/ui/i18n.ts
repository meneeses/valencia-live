import type { AirLevel, FeedId, TrafficState } from '../domain/model.ts';
import type { Summary } from '../domain/summary.ts';
import type { FailureKind } from '../resilience/errors.ts';
import type { OutageMode } from '../resilience/outage.ts';

export type Lang = 'en' | 'es';

const sentence = (parts: (string | null)[], and: string): string => {
  const said = parts.filter((part) => part !== null);
  if (said.length === 0) return '';
  const last = said.pop()!;
  const text = said.length ? `${said.join(', ')} ${and} ${last}` : last;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
};

const en = {
  tagline: 'live',
  notLive: 'not live',
  joining: 'connecting',
  summary: (s: Summary) =>
    sentence(
      [
        s.bikes && { scarce: `bikes are running out in ${s.bikes.zone}`, low: `bikes are getting scarce in ${s.bikes.zone}`, fine: 'every neighbourhood has bikes' }[s.bikes.kind],
        s.traffic && { flowing: 'traffic is flowing', busy: 'traffic is slow in places', heavy: 'traffic is heavy' }[s.traffic.kind],
        s.air && `the air is ${en.airLevel[s.air.level].toLowerCase()}`,
      ],
      'and',
    ),
  connecting: 'Asking the city how it is doing.',
  noData: 'No source has answered yet.',
  heldSince: (feeds: string[], when: string) => `${sentence([feeds.join(', ')], 'and').slice(0, -1)}: no answer since ${when}. Showing the last good data.`,
  snapshotOf: (when: string) => `No source is answering. This is a saved copy from ${when}:`,
  weather: (c: number, kmh: number) => `${Math.round(c)} °C, wind ${Math.round(kmh)} km/h`,
  feeds: { bikes: 'Bikes', traffic: 'Traffic', flow: 'Vehicle counts', air: 'Air', weather: 'Weather', parking: 'Parking' } satisfies Record<FeedId, string>,
  sources: {
    'bikes-jcdecaux': 'Valenbisi operator',
    'bikes-citybikes': 'CityBikes',
    'traffic-city': 'City council',
    'flow-city': 'City council',
    'air-city': 'City stations',
    'air-open-meteo': 'Open-Meteo model',
    'weather-city': 'City stations',
    'weather-open-meteo': 'Open-Meteo model',
    'parking-city': 'City council',
  } as Record<string, string>,
  panel: {
    title: 'Sources',
    intro: 'Pull a plug and watch the city cope.',
    close: 'Hide the sources',
    live: 'live',
    held: 'last good data',
    snapshot: 'saved copy',
    waiting: 'no data yet',
    ageHint: 'Age of the measurement, or of the answer when the provider gives no time',
    standby: 'on standby',
    asking: 'asking',
    trying: (n: number) => `failed ${n}×, trying again`,
    breakerOpen: (s: number) => (s > 0 ? `breaker open, next try in ${s} s` : 'breaker half open, probing'),
    answeredIn: (ms: number) => `${ms} ms`,
    plugged: (source: string, feed: string) => `${feed}: ${source} plugged in`,
    tryNow: 'Try now',
    failBy: 'When unplugged, a source',
    modes: { cut: 'goes dead', hang: 'hangs', garbage: 'talks nonsense' } satisfies Record<OutageMode, string>,
    log: 'What happened',
    logEmpty: 'Nothing has failed so far.',
    allOff: 'Pull every plug',
    allOn: 'Plug everything back in',
  },
  failures: { network: 'no connection', timeout: 'timed out', http: 'error status', schema: 'unexpected answer', outdated: 'data too old', 'breaker-open': 'not asked' } satisfies Record<FailureKind, string>,
  log: {
    failed: (source: string, why: string, n: number) => `${source}: ${why}, failure ${n}`,
    opened: (source: string) => `${source}: breaker opened`,
    recovered: (source: string) => `${source}: recovered`,
    fallback: (source: string) => `${source} takes over`,
    holding: (feed: string) => `${feed}: keeping the last good data`,
  },
  age: (seconds: number) =>
    seconds < 5 ? 'just now' : seconds < 90 ? `${Math.round(seconds)} s ago` : seconds < 5_400 ? `${Math.round(seconds / 60)} min ago` : seconds < 129_600 ? `${Math.round(seconds / 3_600)} h ago` : `${Math.round(seconds / 86_400)} days ago`,
  light: { label: 'Light', now: 'now', back: 'Back to now', note: 'Moves the sun only. The data stays live.', slider: 'Time of day for the light' },
  layers: { title: 'Show', bikes: 'Bikes', traffic: 'Traffic', air: 'Air', parking: 'Parking' },
  legend: {
    bikes: 'One tile is one bike',
    traffic: 'Green flows, yellow is slow, red is stuck',
    air: 'Balloon colour is air quality',
    parking: 'The dial fills as spaces go',
  },
  goTo: 'Go to a street or neighbourhood',
  goToShort: 'Go to…',
  close: 'Close',
  card: {
    bikes: 'bikes',
    docks: 'free docks',
    noBikes: 'No bikes here right now.',
    freeSpaces: (total: number) => `free of ${total} spaces`,
    measured: 'Measured at this station',
    modelled: 'Estimated by a model for the whole city, not measured',
    measuredAt: (when: string) => `Hourly value from ${when}`,
    vehicles: 'vehicles an hour, counted here',
    noTimestamp: 'The city publishes no time for the traffic state',
  },
  trafficState: { fluid: 'Flowing', dense: 'Slow', jammed: 'Stuck', closed: 'Closed', unknown: 'No reading' } satisfies Record<TrafficState, string>,
  airLevel: { 1: 'Good', 2: 'Fair', 3: 'Moderate', 4: 'Poor', 5: 'Very poor', 6: 'Extremely poor' } satisfies Record<AirLevel, string>,
  tour: {
    skip: 'Skip the tour',
    replay: 'Play the tour',
    steps: ['This is Valencia at this moment.', 'Every column is a bike station. One tile, one bike.', 'Street colour is traffic, as the city reports it.', 'Drag, zoom and touch anything.'],
  },
  about: {
    open: 'About',
    title: 'About this model',
    body: [
      'Buildings and streets are the real ones, and so are the trees, one in eight of those the city keeps on file. The light follows the real sun. Bikes, traffic, air, weather and parking come from public services while you watch.',
      'There are as many cars as the counters under the asphalt suggest, but where each one drives is invented, and they move three times faster than life.',
      'Services fail. Each source here has a timeout, retries, a circuit breaker and, where one exists, a stand-in. When all of that fails the city keeps its last good data and says how old it is.',
    ],
    keys: 'Keyboard: arrows to move, + and − to zoom, Q and E to turn.',
    data: 'Data and licences',
    code: 'Code on GitHub',
    by: 'Made by',
  },
  loading: 'Building the model',
  mapFailed: 'The 3D model could not start in this browser. The live data still works.',
  mapLabel: '3D model of Valencia with live data. Arrow keys move, plus and minus zoom, Q and E turn.',
  otherLang: 'Español',
};

export type Copy = typeof en;

const es: Copy = {
  tagline: 'en directo',
  notLive: 'sin directo',
  joining: 'conectando',
  summary: (s) =>
    sentence(
      [
        s.bikes && { scarce: `se acaban las bicis en ${s.bikes.zone}`, low: `quedan pocas bicis en ${s.bikes.zone}`, fine: 'hay bicis en todos los barrios' }[s.bikes.kind],
        s.traffic && { flowing: 'el tráfico es fluido', busy: 'el tráfico va lento en algunos puntos', heavy: 'el tráfico es denso' }[s.traffic.kind],
        s.air && `el aire es ${{ 1: 'bueno', 2: 'razonablemente bueno', 3: 'regular', 4: 'desfavorable', 5: 'muy desfavorable', 6: 'extremadamente desfavorable' }[s.air.level]}`,
      ],
      'y',
    ),
  connecting: 'Preguntando a la ciudad cómo está.',
  noData: 'Ninguna fuente ha respondido todavía.',
  heldSince: (feeds, when) => `${sentence([feeds.join(', ')], 'y').slice(0, -1)}: sin respuesta desde las ${when}. Se muestra el último dato bueno.`,
  snapshotOf: (when) => `Ninguna fuente responde. Esta es una copia guardada del ${when}:`,
  weather: (c, kmh) => `${Math.round(c)} °C, viento ${Math.round(kmh)} km/h`,
  feeds: { bikes: 'Bicis', traffic: 'Tráfico', flow: 'Aforo de vehículos', air: 'Aire', weather: 'Tiempo', parking: 'Aparcamiento' },
  sources: {
    'bikes-jcdecaux': 'Operador de Valenbisi',
    'bikes-citybikes': 'CityBikes',
    'traffic-city': 'Ayuntamiento',
    'flow-city': 'Ayuntamiento',
    'air-city': 'Estaciones municipales',
    'air-open-meteo': 'Modelo de Open-Meteo',
    'weather-city': 'Estaciones municipales',
    'weather-open-meteo': 'Modelo de Open-Meteo',
    'parking-city': 'Ayuntamiento',
  },
  panel: {
    title: 'Fuentes',
    intro: 'Desenchufa una y mira cómo aguanta la ciudad.',
    close: 'Ocultar las fuentes',
    live: 'en directo',
    held: 'último dato bueno',
    snapshot: 'copia guardada',
    waiting: 'sin datos todavía',
    ageHint: 'Antigüedad de la medición, o de la respuesta si el proveedor no da la hora',
    standby: 'en reserva',
    asking: 'preguntando',
    trying: (n) => `${n} fallos, reintentando`,
    breakerOpen: (s) => (s > 0 ? `circuito abierto, reintento en ${s} s` : 'circuito semiabierto, probando'),
    answeredIn: (ms) => `${ms} ms`,
    plugged: (source, feed) => `${feed}: ${source} enchufada`,
    tryNow: 'Probar ya',
    failBy: 'Al desenchufarla, la fuente',
    modes: { cut: 'se corta', hang: 'se cuelga', garbage: 'dice tonterías' },
    log: 'Qué ha pasado',
    logEmpty: 'De momento no ha fallado nada.',
    allOff: 'Desenchufar todo',
    allOn: 'Enchufar todo',
  },
  failures: { network: 'sin conexión', timeout: 'sin respuesta a tiempo', http: 'estado de error', schema: 'respuesta inesperada', outdated: 'datos demasiado viejos', 'breaker-open': 'no consultada' },
  log: {
    failed: (source, why, n) => `${source}: ${why}, fallo ${n}`,
    opened: (source) => `${source}: circuito abierto`,
    recovered: (source) => `${source}: recuperada`,
    fallback: (source) => `${source} toma el relevo`,
    holding: (feed) => `${feed}: se mantiene el último dato bueno`,
  },
  age: (seconds) =>
    seconds < 5 ? 'ahora mismo' : seconds < 90 ? `hace ${Math.round(seconds)} s` : seconds < 5_400 ? `hace ${Math.round(seconds / 60)} min` : seconds < 129_600 ? `hace ${Math.round(seconds / 3_600)} h` : `hace ${Math.round(seconds / 86_400)} días`,
  light: { label: 'Luz', now: 'ahora', back: 'Volver a ahora', note: 'Solo mueve el sol. Los datos siguen en directo.', slider: 'Hora del día para la luz' },
  layers: { title: 'Mostrar', bikes: 'Bicis', traffic: 'Tráfico', air: 'Aire', parking: 'Aparcamiento' },
  legend: {
    bikes: 'Cada azulejo es una bici',
    traffic: 'Verde fluido, amarillo lento, rojo parado',
    air: 'El color del globo es la calidad del aire',
    parking: 'El dial se llena al ocuparse',
  },
  goTo: 'Ir a una calle o barrio',
  goToShort: 'Ir a…',
  close: 'Cerrar',
  card: {
    bikes: 'bicis',
    docks: 'anclajes libres',
    noBikes: 'Ahora mismo no hay bicis aquí.',
    freeSpaces: (total) => `libres de ${total} plazas`,
    measured: 'Medido en esta estación',
    modelled: 'Estimado por un modelo para toda la ciudad, no medido',
    measuredAt: (when) => `Valor horario de las ${when}`,
    vehicles: 'vehículos por hora, contados aquí',
    noTimestamp: 'El Ayuntamiento no publica la hora del estado del tráfico',
  },
  trafficState: { fluid: 'Fluido', dense: 'Lento', jammed: 'Parado', closed: 'Cortado', unknown: 'Sin lectura' },
  airLevel: { 1: 'Buena', 2: 'Razonablemente buena', 3: 'Regular', 4: 'Desfavorable', 5: 'Muy desfavorable', 6: 'Extremadamente desfavorable' },
  tour: {
    skip: 'Saltar el paseo',
    replay: 'Ver el paseo',
    steps: ['Esto es Valencia en este momento.', 'Cada columna es una estación de bicis. Un azulejo, una bici.', 'El color de las calles es el tráfico que publica el Ayuntamiento.', 'Arrastra, acércate y toca lo que quieras.'],
  },
  about: {
    open: 'Info',
    title: 'Sobre esta maqueta',
    body: [
      'Los edificios y las calles son los reales, y los árboles también, uno de cada ocho de los que el Ayuntamiento tiene registrados. La luz sigue al sol de verdad. Bicis, tráfico, aire, tiempo y aparcamiento llegan de servicios públicos mientras miras.',
      'Hay tantos coches como sugieren los contadores bajo el asfalto, pero por dónde va cada uno es inventado, y se mueven tres veces más rápido que en la realidad.',
      'Los servicios fallan. Aquí cada fuente tiene un tiempo límite, reintentos, un cortacircuitos y, si existe, una suplente. Si todo eso falla, la ciudad conserva el último dato bueno y dice cuánto tiempo tiene.',
    ],
    keys: 'Teclado: flechas para moverte, + y − para el zoom, Q y E para girar.',
    data: 'Datos y licencias',
    code: 'Código en GitHub',
    by: 'Hecho por',
  },
  loading: 'Montando la maqueta',
  mapFailed: 'La maqueta 3D no ha podido arrancar en este navegador. Los datos en directo siguen funcionando.',
  mapLabel: 'Maqueta 3D de Valencia con datos en directo. Las flechas mueven, más y menos acercan, Q y E giran.',
  otherLang: 'English',
};

export const COPY: Record<Lang, Copy> = { en, es };
