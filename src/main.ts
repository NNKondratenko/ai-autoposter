import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadConfig, loadEnv, type Config } from './config.ts';
import { log } from './log.ts';
import { collect, publishNext } from './pipeline.ts';
import { renderPreview } from './preview.ts';
import { TelegramApi, TelegramPublisher } from './publish/telegram.ts';
import { VkApi, VkPublisher } from './publish/vk.ts';
import { Reviewer } from './review.ts';
import { fetchFeed, parseFeed } from './sources/feed.ts';
import { Store } from './store.ts';
import type { Publisher } from './types.ts';
import { createWriter } from './writer.ts';

/**
 *   run      — the service: collect every N minutes, publish on schedule, listen for review buttons
 *   once     — one collect + one publish attempt, then exit (cron-friendly)
 *   preview  — collect into a temporary DB and write out/preview.html (no posting). --fixtures = offline sample feeds
 */
const cmd = process.argv[2] ?? 'run';
const fixtures = process.argv.includes('--fixtures');
const cfg: Config = loadConfig(fixtures ? 'config/demo.yaml' : undefined);
const env = loadEnv();
const writer = createWriter(cfg);

// Offline demo: sources point at files in test/fixtures.
const fetchItems = (src: Config['sources'][number]) =>
  src.url.startsWith('https://fixture/')
    ? Promise.resolve(parseFeed(readFileSync(`test/fixtures/${src.url.slice('https://fixture/'.length)}`, 'utf8'), src.name, src.kind))
    : fetchFeed(src.url, src.name, src.kind);

if (cmd === 'preview') {
  const store = new Store(':memory:');
  const now = fixtures ? Date.parse('2026-11-15T09:30:00Z') : Date.now();
  const r = await collect({ cfg: { ...cfg, mode: 'auto' }, store, writer, fetchItems, now: () => now });
  const posts = store.list('queued').reverse();
  posts.forEach((p, i) => store.setStatus(p.id, 'published', { publishedAt: now + i * cfg.schedule.minGapMinutes * 60_000 }));
  const report = `найдено ${r.fetched} · новых ${r.fresh} · в постах ${r.drafted.length} · отсеяно: ${Object.entries(r.rejected).map(([k, v]) => `${k} ${v}`).join(', ') || '—'} · тексты: ${writer.name === 'claude' ? 'Claude' : 'без ИИ (нет ANTHROPIC_API_KEY)'}`;
  mkdirSync('out', { recursive: true });
  writeFileSync('out/preview.html', renderPreview(store.list('published').reverse(), { channel: env.telegramChannel ?? 'ИИ для бизнеса', group: 'ИИ для бизнеса', report, images: !fixtures }));
  log.info(`out/preview.html · ${report}`);
  process.exit(0);
}

const store = new Store(env.dbPath);
const tg = env.telegramToken ? new TelegramApi(env.telegramToken) : null;
const publishers: Publisher[] = [];
if (tg && env.telegramChannel) publishers.push(new TelegramPublisher(tg, env.telegramChannel));
if (env.vkToken && env.vkGroupId) publishers.push(new VkPublisher(new VkApi(env.vkToken), env.vkGroupId));
if (!publishers.length) {
  log.error('Nothing to post to: set TELEGRAM_TOKEN + TELEGRAM_CHANNEL and/or VK_TOKEN + VK_GROUP_ID (or run `npm run preview`).');
  process.exit(1);
}
const reviewer = cfg.mode === 'review' && tg && env.telegramAdminChat ? new Reviewer(tg, env.telegramAdminChat, store, writer) : null;
if (cfg.mode === 'review' && !reviewer) log.warn('mode: review, but TELEGRAM_ADMIN_CHAT is not set: drafts will wait in the DB');
log.info(`writer: ${writer.name}; publish to: ${publishers.map((p) => p.name).join(', ')}; mode: ${cfg.mode}`);

async function collectOnce() {
  const r = await collect({ cfg, store, writer, fetchItems, onReview: reviewer ? (p) => reviewer.send(p) : undefined });
  log.info(`collect: fetched ${r.fetched}, new ${r.fresh}, drafted ${r.drafted.length}, rejected ${JSON.stringify(r.rejected)}${r.errors.length ? `, errors: ${r.errors.join(' | ')}` : ''}`);
}

if (cmd === 'once') {
  await collectOnce();
  await publishNext(store, cfg, publishers);
  store.close();
  process.exit(0);
}

let stopping = false;
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => (stopping = true));

let nextCollect = 0;
let nextPublish = 0;
while (!stopping) {
  const now = Date.now();
  if (now >= nextCollect) {
    await collectOnce().catch((e: Error) => log.error(`collect: ${e.message}`));
    nextCollect = now + cfg.schedule.everyMinutes * 60_000;
  }
  if (now >= nextPublish) {
    await publishNext(store, cfg, publishers).catch((e: Error) => log.error(`publish: ${e.message}`));
    nextPublish = now + 60_000;
  }
  if (reviewer) await reviewer.poll(25).catch((e: Error) => log.warn(`review poll: ${e.message}`));
  else await new Promise((r) => setTimeout(r, 15_000));
}
store.close();
