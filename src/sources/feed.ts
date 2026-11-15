import { XMLParser } from 'fast-xml-parser';
import type { Item, ItemKind } from '../types.ts';

/**
 * RSS 2.0 and Atom (news sites, blogs, YouTube channel feeds, RSSHub for VK/Telegram channels).
 * Pure: XML in, items out. Network is in fetchFeed().
 */

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', cdataPropName: '#cdata', trimValues: true });

type Node = Record<string, unknown> | string | undefined;

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function text(v: Node): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  const o = v as Record<string, unknown>;
  return text((o['#cdata'] ?? o['#text'] ?? '') as Node);
}

/** HTML from feeds → plain text: tags out, entities decoded, whitespace squeezed. */
export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** Drops tracking parameters and the fragment so the same article from two links is one item. */
export function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|yclid|gclid|fbclid|from|ref$)/i.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^www\./, '');
    return u.toString().replace(/\/$/, '');
  } catch {
    return raw.trim();
  }
}

function imageFromHtml(html: string): string | null {
  return /<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1] ?? null;
}

const date = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};

export function parseFeed(xml: string, source: string, kind: ItemKind = 'news'): Item[] {
  const doc = parser.parse(xml) as Record<string, Record<string, unknown>>;
  const items: Item[] = [];

  // RSS 2.0
  const channel = doc.rss?.channel as Record<string, unknown> | undefined;
  for (const it of arr(channel?.item as Record<string, unknown> | Record<string, unknown>[])) {
    const link = text(it.link as Node) || text(it.guid as Node);
    if (!link) continue;
    const descHtml = text((it['content:encoded'] ?? it.description) as Node);
    const enclosure = arr(it.enclosure as Record<string, string> | Record<string, string>[]).find((e) => /^image\//.test(e['@type'] ?? ''))?.['@url'];
    const media = (it['media:content'] as Record<string, string> | undefined)?.['@url'] ?? (it['media:thumbnail'] as Record<string, string> | undefined)?.['@url'];
    items.push({
      id: canonicalUrl(link),
      kind,
      url: link.trim(),
      title: stripHtml(text(it.title as Node)),
      summary: stripHtml(descHtml).slice(0, 2000),
      image: enclosure ?? media ?? imageFromHtml(descHtml),
      published: date(text(it.pubDate as Node)),
      source,
    });
  }

  // Atom (incl. YouTube: media:group with description and thumbnail)
  for (const e of arr(doc.feed?.entry as Record<string, unknown> | Record<string, unknown>[])) {
    const links = arr(e.link as Record<string, string> | Record<string, string>[]);
    const link = (links.find((l) => (l['@rel'] ?? 'alternate') === 'alternate') ?? links[0])?.['@href'];
    if (!link) continue;
    const group = e['media:group'] as Record<string, unknown> | undefined;
    const descHtml = text((e.content ?? e.summary ?? group?.['media:description']) as Node);
    const thumb = (group?.['media:thumbnail'] as Record<string, string> | undefined)?.['@url'];
    const isVideo = kind === 'video' || 'yt:videoId' in e;
    items.push({
      id: canonicalUrl(link),
      kind: isVideo ? 'video' : kind,
      url: link,
      title: stripHtml(text(e.title as Node)),
      summary: stripHtml(descHtml).slice(0, 2000),
      image: thumb ?? imageFromHtml(descHtml),
      published: date(text((e.published ?? e.updated) as Node)),
      source,
    });
  }
  return items.filter((i) => i.title);
}

export async function fetchFeed(url: string, source: string, kind: ItemKind, fetchImpl: typeof fetch = fetch): Promise<Item[]> {
  const res = await fetchImpl(url, {
    headers: { 'user-agent': 'ai-autoposter/1.0 (+https://github.com/NNKondratenko/ai-autoposter)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  return parseFeed(await res.text(), source, kind);
}
