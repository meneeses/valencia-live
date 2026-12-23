/** 240 m, 1.2 km, 14 km: as exact as anyone needs it. */
export const metres = (value: number): string =>
  value < 950 ? `${Math.max(10, Math.round(value / 10) * 10)} m` : `${(value / 1000).toLocaleString(document.documentElement.lang, { maximumFractionDigits: value < 9_500 ? 1 : 0 })} km`;
