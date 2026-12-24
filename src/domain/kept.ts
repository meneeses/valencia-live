/** Places that somebody goes to again and again. They are written on the device and nowhere else. */
export interface KeptPlace {
  name: string;
  x: number;
  z: number;
}

export interface Kept {
  home: KeptPlace | null;
  work: KeptPlace | null;
  /** Where one went last, the newest first. */
  recent: KeptPlace[];
}

export const RECENT = 4;
export const NOTHING_KEPT: Kept = { home: null, work: null, recent: [] };

const place = (value: unknown): KeptPlace | null => {
  const { name, x, z } = (value ?? {}) as Partial<KeptPlace>;
  return typeof name === 'string' && Number.isFinite(x) && Number.isFinite(z) ? { name, x: x!, z: z! } : null;
};

/** What was written by this version, by another one, or by nobody. */
export function readKept(text: string | null): Kept {
  try {
    const { home, work, recent } = (JSON.parse(text ?? '{}') ?? {}) as Partial<Record<keyof Kept, unknown>>;
    return { home: place(home), work: place(work), recent: (Array.isArray(recent) ? recent : []).flatMap((one) => place(one) ?? []).slice(0, RECENT) };
  } catch {
    return NOTHING_KEPT;
  }
}

const near = (a: KeptPlace, b: KeptPlace) => Math.hypot(a.x - b.x, a.z - b.z) < 30;

/** Remembers a trip. Home and work have their own buttons and need no second place in the list. */
export function wentTo(kept: Kept, { name, x, z }: KeptPlace): Kept {
  const to = { name, x: Math.round(x), z: Math.round(z) };
  if ([kept.home, kept.work].some((one) => one && near(one, to))) return kept;
  return { ...kept, recent: [to, ...kept.recent.filter((one) => !near(one, to))].slice(0, RECENT) };
}
