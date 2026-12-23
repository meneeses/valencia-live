const MINUTE_MS = 60_000;
export const MINUTES_PER_DAY = 1_440;

const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Minutes since midnight on the clocks of Valencia, wherever the visitor is. */
export function minutesInValencia(timeMs: number): number {
  const [hours, minutes] = parts.format(timeMs).split(':').map(Number);
  return hours! * 60 + minutes!;
}

/** The moment today, in Valencia, when its clocks show the given minute of the day. */
export function todayAt(minutes: number, nowMs: number): number {
  return nowMs - (nowMs % MINUTE_MS) + (minutes - minutesInValencia(nowMs)) * MINUTE_MS;
}

export const formatMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;
