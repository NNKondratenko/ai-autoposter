import type { Config } from './config.ts';

/** Minutes since local midnight in the given time zone. */
export function localMinutes(now: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  return Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
}

export function inWindow(now: number, window: string, tz: string): boolean {
  const [from, to] = window.split('-').map((t) => {
    const [h, m] = t.split(':').map(Number) as [number, number];
    return h * 60 + m;
  }) as [number, number];
  const cur = localMinutes(now, tz);
  return from <= to ? cur >= from && cur < to : cur >= from || cur < to;
}

export interface Slot {
  ok: boolean;
  reason?: 'night' | 'daily-limit' | 'gap';
}

/** Can a post go out now? Respects posting hours, the daily limit and the minimum gap. */
export function canPublish(now: number, s: Config['schedule'], publishedLast24h: number, lastAt: number | null): Slot {
  if (!inWindow(now, s.postingHours, s.tz)) return { ok: false, reason: 'night' };
  if (publishedLast24h >= s.maxPerDay) return { ok: false, reason: 'daily-limit' };
  if (lastAt != null && now - lastAt < s.minGapMinutes * 60_000) return { ok: false, reason: 'gap' };
  return { ok: true };
}
