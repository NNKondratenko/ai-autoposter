import type { Config } from './config.ts';
import { isDuplicate, precheck } from './filter.ts';
import { log } from './log.ts';
import { canPublish } from './schedule.ts';
import type { Store } from './store.ts';
import type { Item, Post, Publisher } from './types.ts';
import type { Writer } from './writer.ts';

const DAY = 24 * 3600_000;

export interface CollectReport {
  fetched: number;
  fresh: number;
  rejected: Record<string, number>;
  drafted: Post[];
  errors: string[];
}

export interface Deps {
  cfg: Config;
  store: Store;
  writer: Writer;
  fetchItems: (src: Config['sources'][number]) => Promise<Item[]>;
  now?: () => number;
  /** Called for every new draft in review mode (sends it to the admin). */
  onReview?: (post: Post) => Promise<void>;
}

/**
 * Collect: fetch every source → skip seen → cheap filters → same-story check → AI (relevance + rewrite)
 * → queue (auto mode) or send for approval (review mode).
 */
export async function collect(d: Deps): Promise<CollectReport> {
  const now = d.now?.() ?? Date.now();
  const report: CollectReport = { fetched: 0, fresh: 0, rejected: {}, drafted: [], errors: [] };
  const reject = (item: Item, why: string) => {
    report.rejected[why] = (report.rejected[why] ?? 0) + 1;
    d.store.markSeen(item.id, item.title, why, now);
  };

  const items: Item[] = [];
  for (const src of d.cfg.sources) {
    try {
      const got = await d.fetchItems(src);
      report.fetched += got.length;
      items.push(...got);
    } catch (e) {
      report.errors.push((e as Error).message);
      log.warn(`source ${src.name}: ${(e as Error).message}`);
    }
  }
  // Newest first, so a story is taken from whoever published it first in this batch.
  items.sort((a, b) => (b.published ?? 0) - (a.published ?? 0));

  for (const item of items) {
    if (d.store.isSeen(item.id)) continue;
    report.fresh++;
    const why = precheck(item, { keywords: d.cfg.keywords, stopwords: d.cfg.stopwords, maxAgeMs: d.cfg.schedule.maxAgeHours * 3600_000, now });
    if (why) {
      reject(item, why);
      continue;
    }
    if (isDuplicate(item.title, d.store.recentTitles(now - 2 * DAY))) {
      reject(item, 'duplicate');
      continue;
    }
    let draft;
    try {
      draft = await d.writer.write(item);
    } catch (e) {
      // Not marked as seen: the next run will try again.
      report.errors.push(`AI: ${(e as Error).message}`);
      log.warn(`writer failed on «${item.title}»: ${(e as Error).message}`);
      continue;
    }
    if (!draft) {
      reject(item, 'ai-irrelevant');
      continue;
    }
    if (draft.score < d.cfg.minScore) {
      reject(item, 'low-score');
      continue;
    }
    d.store.markSeen(item.id, item.title, 'accepted', now);
    const post = d.store.addPost(draft, d.cfg.mode === 'review' ? 'review' : 'queued', now);
    report.drafted.push(post);
    if (post.status === 'review') await d.onReview?.(post);
  }
  return report;
}

/** Publishes at most one queued post if the schedule allows. Every channel is tried; one failing doesn't block the other. */
export async function publishNext(store: Store, cfg: Config, publishers: Publisher[], now = Date.now()): Promise<Post | null> {
  const slot = canPublish(now, cfg.schedule, store.publishedSince(now - DAY), store.lastPublishedAt());
  if (!slot.ok) return null;
  const post = store.nextQueued();
  if (!post) return null;
  const links: Record<string, string> = {};
  const errors: string[] = [];
  for (const p of publishers) {
    try {
      links[p.name] = await p.publish(post);
    } catch (e) {
      errors.push(`${p.name}: ${(e as Error).message}`);
    }
  }
  const okAny = Object.keys(links).length > 0;
  store.setStatus(post.id, okAny ? 'published' : 'failed', { links, error: errors.join('; ') || null, publishedAt: okAny ? now : undefined });
  log.info(`${okAny ? 'published' : 'FAILED'} #${post.id} «${post.title}» ${JSON.stringify(links)} ${errors.join('; ')}`);
  return store.get(post.id);
}
