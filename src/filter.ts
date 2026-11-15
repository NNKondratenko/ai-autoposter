import type { Item } from './types.ts';

/** Cheap checks before spending AI tokens: age, keywords, stopwords, near-duplicate titles. */

const STOP = new Set('и в во на с со по за из к о об от до для не а но что как это the a an of to in on for and is are'.split(' '));

export function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я0-9]+/)
    .filter((w) => (/^\d+$/.test(w) ? w.length >= 2 : w.length > 2) && !STOP.has(w))
    // Crude Russian stemming by prefix: «нейросеть / нейросети», «сеть / сети», «сократила / сократить» → one key.
    .map((w) => (/^\d+$/.test(w) ? w : w.length >= 6 ? w.slice(0, 5) : w.length >= 4 ? w.slice(0, 3) : w));
}

/** Jaccard similarity of title words: the same story from two outlets scores high. */
export function similarity(a: string, b: string): number {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Share of the shorter title's words found in the longer one: catches a short retelling of a long headline. */
export function overlap(a: string, b: string): { share: number; common: number } {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return { share: 0, common: 0 };
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return { share: common / Math.min(A.size, B.size), common };
}

export function isDuplicate(title: string, recentTitles: string[]): boolean {
  return recentTitles.some((t) => {
    if (similarity(title, t) >= 0.5) return true;
    const o = overlap(title, t);
    return o.common >= 4 && o.share >= 0.75;
  });
}

function contains(haystack: string, needles: string[]): boolean {
  const h = haystack.toLowerCase().replace(/ё/g, 'е');
  return needles.some((n) => h.includes(n.toLowerCase().replace(/ё/g, 'е')));
}

export interface FilterOptions {
  keywords: string[];
  stopwords: string[];
  maxAgeMs: number;
  now: number;
}

export type Rejection = 'old' | 'stopword' | 'off-topic' | null;

export function precheck(item: Item, o: FilterOptions): Rejection {
  if (item.published != null && o.now - item.published > o.maxAgeMs) return 'old';
  const all = `${item.title}\n${item.summary}`;
  if (o.stopwords.length && contains(all, o.stopwords)) return 'stopword';
  if (o.keywords.length && !contains(all, o.keywords)) return 'off-topic';
  return null;
}
