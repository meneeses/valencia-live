/** Line drawings on a 24 grid, one per thing that the model knows about. */
const SHAPES = {
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 20.5 20.5',
  near: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM12 2v4M12 18v4M2 12h4M18 12h4',
  recent: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 8v4.5l3 2',
  landmark: 'M4 20h16M5 9h14L12 4 5 9ZM7 9v8M12 9v8M17 9v8M5 17h14',
  town: 'M3 20h18M5 20V9l4-3 4 3v11M13 20v-8h6v8M8 12h2M8 16h2M16 15.5h.5',
  zone: 'M4 7l5-2 6 2 5-2v12l-5 2-6-2-5 2V7ZM9 5v12M15 7v12',
  street: 'M8 4 5 20M16 4l3 16M12 5v2.5M12 11v2.5M12 17v2.5',
  station: 'M7 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM5 11h14M8.5 14h.5M15 14h.5M8 17l-2 3M16 17l2 3',
  bus: 'M5 5h14a1 1 0 0 1 1 1v11H4V6a1 1 0 0 1 1-1ZM4 12h16M7 17v2M17 17v2M7 14.5h1M16 14.5h1',
  bikes: 'M6 12.5a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5ZM18 12.5a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5ZM6 16.2 9.5 9h6l2.5 7.2M9.5 9l3 7H6M14.5 6H17M8 7h3',
  parking: 'M6 3.5h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM9.5 17V7.5h3.2a3 3 0 0 1 0 6H9.5',
  air: 'M4 9h9.5a2.5 2.5 0 1 0-2.4-3.2M4 13h13.5a2.5 2.5 0 1 1-2.4 3.2M4 17h6',
  traffic: 'M8 3.5h8v17H8zM12 6.8v.4M12 11.8v.4M12 16.8v.4',
  pin: 'M12 21s6.5-6.3 6.5-11a6.5 6.5 0 0 0-13 0C5.5 14.700 12 21 12 21ZM12 7.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400Z',
  food: 'M7 3v7M4.500 3v4.500a2.500 2.500 0 0 0 5 0V3M7 10v11M17 21v-7M17 14c-2 0-3-2-3-5.500S15.500 3 17 3v11Z',
  cafe: 'M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V9ZM16 10.500h1.500a2.500 2.500 0 0 1 0 5H16M8.500 3.500v2M12.500 3.500v2',
  health: 'M9.500 4h5v5.500H20v5h-5.500V20h-5v-5.500H4v-5h5.500V4Z',
  shop: 'M5 8h14l-1 12H6L5 8ZM9 10V7a3 3 0 0 1 6 0v3',
  hotel: 'M3 19V6M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-7v6M7 10.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3Z',
  park: 'M12 21v-6M12 15c-3.500 0-6-1.800-6-4.500 0-1.700 1-2.700 2-3.200C8.300 5 10 3.500 12 3.500S15.700 5 16 7.300c1 .5 2 1.500 2 3.200 0 2.700-2.500 4.500-6 4.500Z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  home: 'M4 11.500 12 5l8 6.500M6.500 10v9h11v-9',
  work: 'M4 8.500h16v11H4zM9 8.500V5.500h6v3M4 13h16M12 12v2.500',
  menu: 'M4 7h16M4 12h16M4 17h16',
  layers: 'M12 4 3.500 8.500 12 13l8.500-4.500L12 4ZM3.500 12.500 12 17l8.500-4.500M3.500 16.200 12 20.700l8.500-4.500',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 11v5M12 7.800v.4',
  back: 'M14.500 5.500 8 12l6.500 6.500',
  done: 'M5 12.500 10 17.500 19.500 7',
  terreta: 'M12 8a6.300 6.300 0 1 0 0 12.600A6.300 6.300 0 0 0 12 8ZM12 8c0-2.600 1.800-4.500 5.500-4.500C17.500 6.500 15.500 8 12 8ZM12 8c-.3-1.500-1-2.600-2.200-3.300',
  star: 'M12 3.500l2.600 5.500 6 .800-4.400 4.200 1.100 6L12 17l-5.300 3 1.100-6L3.400 9.800l6-.800L12 3.500Z',
  walk: 'M13 3.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3ZM12 9l-1.500 5.500 3.500 2.500 1 4M10.500 14.500 7.500 21M12 9 8.500 10.500 7.500 13.500M12 9l3 3 3 .500',
  swap: 'M8 4v15M4.500 15.500 8 19l3.500-3.500M16 20V5M12.500 8.500 16 5l3.500 3.500',
  route: 'M6 16.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 3.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8 18.500h7a3.250 3.250 0 0 0 0-6.500H9a3.250 3.250 0 0 1 0-6.500h7',
  share: 'M12 15V4M8 7.500 12 3.500l4 4M5 12v8h14v-8',
  play: 'M8 5v14l11-7L8 5Z',
  pause: 'M8 5v14M16 5v14',
} as const;

export type IconName = keyof typeof SHAPES;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={SHAPES[name]} />
  </svg>
);

const KIND_ICONS: Record<string, IconName> = {
  museum: 'landmark', culture: 'landmark', health: 'health', pharmacy: 'health', food: 'food', cafe: 'cafe', bar: 'food', grocery: 'shop', shop: 'shop', hotel: 'hotel', park: 'park',
};

export const iconFor = ({ group, kind, ref }: { group: string; kind?: string | undefined; ref?: { layer: string } }): IconName => {
  if (group === 'vehicle') return ref?.layer === 'buses' ? 'bus' : 'station';
  if (group === 'line' || group === 'busstop') return 'bus';
  if (group === 'poi') return KIND_ICONS[kind ?? ''] ?? 'pin';
  return group in SHAPES ? (group as IconName) : 'pin';
};
