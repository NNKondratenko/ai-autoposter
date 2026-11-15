import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import { ConfigSchema, type Config } from '../src/config.ts';
import { isDuplicate, precheck, similarity } from '../src/filter.ts';
import { telegramHtml, vkText } from '../src/format.ts';
import { collect, publishNext } from '../src/pipeline.ts';
import { TelegramApi, TelegramPublisher } from '../src/publish/telegram.ts';
import { VkApi, VkPublisher } from '../src/publish/vk.ts';
import { Reviewer } from '../src/review.ts';
import { canPublish, inWindow } from '../src/schedule.ts';
import { canonicalUrl, parseFeed, stripHtml } from '../src/sources/feed.ts';
import { Store } from '../src/store.ts';
import type { Draft, Item, Publisher } from '../src/types.ts';
import { AiWriter, mergeTags, SimpleWriter, type Writer } from '../src/writer.ts';

const fx = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-15T09:30:00Z'); // 12:30 MSK
const cfg: Config = ConfigSchema.parse({
  topic: 'ИИ в бизнесе',
  keywords: ['ИИ', 'нейросет', 'LLM', 'модел', 'агент'],
  stopwords: ['промокод'],
  mode: 'auto',
  minScore: 5,
  sources: [
    { name: 'A', url: 'https://fixture/news-a.xml' },
    { name: 'B', url: 'https://fixture/news-b.xml' },
    { name: 'YT', url: 'https://fixture/youtube.xml', kind: 'video' },
  ],
});
const fetchFixture = async (s: Config['sources'][number]) => parseFeed(fx(s.url.replace('https://fixture/', '')), s.name, s.kind);

test('RSS 2.0: link cleaned of utm, HTML stripped, enclosure / media image', () => {
  const items = parseFeed(fx('news-a.xml'), 'A');
  assert.equal(items.length, 5);
  const bakery = items[0]!;
  assert.equal(bakery.id, 'https://technews.example/2026/11/bakery-forecast');
  assert.match(bakery.summary, /^Региональная сеть из 40 пекарен/);
  assert.doesNotMatch(bakery.summary, /<p>/);
  assert.equal(bakery.image, 'https://picsum.photos/seed/bakery/800/450');
  assert.equal(items[1]!.image, 'https://picsum.photos/seed/llm/800/450');
  assert.equal(bakery.published, Date.parse('2026-11-15T08:40:00Z'));
});

test('Atom and YouTube feeds: alternate link, html content, image from content, video kind and thumbnail', () => {
  const b = parseFeed(fx('news-b.xml'), 'B');
  assert.equal(b[1]!.url, 'https://business.example/cases/legal-assistant');
  assert.match(b[1]!.summary, /рискованные пункты/);
  assert.equal(b[1]!.image, 'https://picsum.photos/seed/legal/800/450');
  const yt = parseFeed(fx('youtube.xml'), 'YT');
  assert.equal(yt[0]!.kind, 'video');
  assert.equal(yt[0]!.image, 'https://picsum.photos/seed/agent/480/360');
  assert.match(yt[0]!.summary, /Пошагово собираем агента/);
});

test('helpers: stripHtml, canonicalUrl', () => {
  assert.equal(stripHtml('<p>Раз &laquo;два&raquo;</p><p>три&nbsp;&amp; 4</p>'), 'Раз «два»\nтри & 4');
  assert.equal(canonicalUrl('https://www.site.ru/a/?utm_source=x&id=5#top'), 'https://site.ru/a/?id=5');
});

test('same story from two outlets is a duplicate; different stories are not', () => {
  const a = 'Сеть пекарен сократила списания на 18% с помощью нейросети для прогноза спроса';
  const b = 'Нейросеть помогла сети пекарен сократить списания на 18%';
  assert.equal(isDuplicate(b, [a]), true);
  assert.equal(isDuplicate('Вышла открытая языковая модель для русского языка', [a]), false);
  assert.equal(isDuplicate('Маркетплейсы начали маркировать карточки, созданные нейросетью', ['ИИ-ассистент для юристов ускорил проверку договоров']), false);
  assert.ok(similarity('Кот', 'Пёс') === 0);
});

test('precheck: age, stopwords, keywords', () => {
  const o = { keywords: cfg.keywords, stopwords: cfg.stopwords, maxAgeMs: 24 * 3600_000, now: NOW };
  const items = parseFeed(fx('news-a.xml'), 'A');
  assert.deepEqual(items.map((i) => precheck(i, o)), [null, null, 'stopword', 'off-topic', 'old']);
});

test('schedule: night, daily limit, gap', () => {
  const s = cfg.schedule; // 08:00–23:00 MSK, 12/day, 45 min gap
  assert.equal(inWindow(Date.parse('2026-11-15T21:30:00Z'), s.postingHours, s.tz), false); // 00:30 MSK
  assert.equal(inWindow(Date.parse('2026-11-15T05:00:00Z'), '22:00-06:00', s.tz), false); // 08:00 MSK
  assert.equal(inWindow(Date.parse('2026-11-15T20:00:00Z'), '22:00-06:00', s.tz), true); // 23:00 MSK
  assert.deepEqual(canPublish(NOW, s, 0, null), { ok: true });
  assert.deepEqual(canPublish(NOW, s, 12, null), { ok: false, reason: 'daily-limit' });
  assert.deepEqual(canPublish(NOW, s, 1, NOW - 10 * 60_000), { ok: false, reason: 'gap' });
  assert.deepEqual(canPublish(Date.parse('2026-11-15T22:00:00Z'), s, 0, null), { ok: false, reason: 'night' });
});

test('formats: Telegram HTML escaped and within limits, VK plain text', () => {
  const d: Draft = { itemId: 'x', kind: 'news', title: 'A <b> & B', text: 'Текст '.repeat(300), hashtags: ['ИИ'], url: 'https://x.ru/?a=1&b=2', image: null, source: 'Хабр', score: 7 };
  const html = telegramHtml(d, 1024);
  assert.ok(html.length <= 1024);
  assert.match(html, /^<b>A &lt;b&gt; &amp; B<\/b>/);
  assert.match(html, /<a href="https:\/\/x\.ru\/\?a=1&amp;b=2">Источник: Хабр<\/a>\n\n#ИИ$/);
  assert.match(html, /…\n\n<a/);
  assert.match(vkText({ ...d, text: 'Коротко.', kind: 'video' }), /▶ Смотреть: https:\/\/x\.ru\/\?a=1&b=2\n\n#ИИ$/);
  assert.deepEqual(mergeTags(['#нейросети', 'ИИ'], ['ии', 'Бизнес-кейсы']), ['нейросети', 'ИИ', 'Бизнескейсы']);
});

function fakeClient(answer: (prompt: string) => unknown): { client: Anthropic; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (req: Record<string, unknown>) => {
          calls.push(req);
          const msg = (req.messages as { content: string }[])[0]!.content;
          return { stop_reason: 'end_turn', parsed_output: answer(msg) };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

test('AI writer: request shape, irrelevant → null, tags merged', async () => {
  const { client, calls } = fakeClient((p) =>
    /Влог/.test(p)
      ? { relevant: false, score: 1, title: '', text: '', hashtags: [] }
      : { relevant: true, score: 8, title: 'Пекарни считают спрос нейросетью', text: 'Короткий пересказ.', hashtags: ['кейсы'] },
  );
  const w = new AiWriter({ ...cfg, hashtags: ['ИИ'] }, client);
  const [bakery] = parseFeed(fx('news-a.xml'), 'A');
  const d = await w.write(bakery!);
  assert.equal(d?.title, 'Пекарни считают спрос нейросетью');
  assert.deepEqual(d?.hashtags, ['кейсы', 'ИИ']);
  assert.equal(calls[0]!.model, 'claude-opus-5-5');
  assert.equal((calls[0]!.output_config as { effort: string }).effort, 'low');
  assert.equal(calls[0]!.fallbacks, 'default');
  assert.match(String(calls[0]!.system), /Тема канала: ИИ в бизнесе/);
  const vlog = parseFeed(fx('youtube.xml'), 'YT')[1]!;
  assert.equal(await w.write(vlog), null);
});

test('pipeline: collect from all sources → filters → duplicates → drafts → queue', async () => {
  const store = new Store(':memory:');
  const r = await collect({ cfg, store, writer: new SimpleWriter(cfg), fetchItems: fetchFixture, now: () => NOW });
  assert.equal(r.fetched, 10);
  assert.deepEqual(r.rejected, { duplicate: 1, stopword: 1, 'off-topic': 2, old: 1 });
  assert.deepEqual(
    r.drafted.map((p) => p.source),
    ['B', 'A', 'YT', 'A', 'B'],
    'newest first; the bakery story is taken once, from A (08:40), and the retelling in B (08:10) is dropped',
  );
  assert.equal(r.drafted.filter((p) => /пекар/i.test(p.title)).length, 1);
  // Second run: everything is already seen, nothing is evaluated (or paid for) again.
  const again = await collect({ cfg, store, writer: new SimpleWriter(cfg), fetchItems: fetchFixture, now: () => NOW });
  assert.equal(again.fresh, 0);
});

test('pipeline: AI errors are retried next run; a failing source does not stop the others', async () => {
  const store = new Store(':memory:');
  let fail = true;
  const flaky: Writer = { name: 'flaky', write: async (i: Item) => (fail ? Promise.reject(new Error('overloaded')) : new SimpleWriter(cfg).write(i)) };
  const fetchItems = async (s: Config['sources'][number]) => (s.name === 'B' ? Promise.reject(new Error('B: HTTP 503')) : fetchFixture(s));
  const r1 = await collect({ cfg, store, writer: flaky, fetchItems, now: () => NOW });
  assert.equal(r1.drafted.length, 0);
  assert.ok(r1.errors.includes('B: HTTP 503'));
  fail = false;
  const r2 = await collect({ cfg, store, writer: flaky, fetchItems, now: () => NOW });
  assert.equal(r2.drafted.length, 3, 'the items the AI failed on are processed now');
});

test('publishing: one post per slot, both networks, one failing does not block the other', async () => {
  const store = new Store(':memory:');
  await collect({ cfg, store, writer: new SimpleWriter(cfg), fetchItems: fetchFixture, now: () => NOW });
  const sent: string[] = [];
  const ok: Publisher = { name: 'telegram', publish: async (d) => (sent.push(d.title), '101') };
  const broken: Publisher = { name: 'vk', publish: async () => Promise.reject(new Error('VK wall.post: 15 Access denied')) };
  const p1 = await publishNext(store, cfg, [ok, broken], NOW);
  assert.equal(p1?.status, 'published');
  assert.deepEqual(p1?.links, { telegram: '101' });
  assert.match(p1?.error ?? '', /Access denied/);
  assert.equal(await publishNext(store, cfg, [ok], NOW + 10 * 60_000), null, 'minimum gap');
  assert.equal((await publishNext(store, cfg, [ok], NOW + 46 * 60_000))?.status, 'published');
  const dead: Publisher = { name: 'telegram', publish: async () => Promise.reject(new Error('down')) };
  assert.equal((await publishNext(store, cfg, [dead], NOW + 120 * 60_000))?.status, 'failed');
});

function fakeFetch(handler: (url: string, init: RequestInit) => unknown) {
  const calls: { url: string; body: unknown }[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    const u = String(url);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body;
    calls.push({ url: u, body });
    const out = handler(u, init);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  return { f, calls };
}

const draft: Draft = { itemId: 'i', kind: 'news', title: 'Заголовок', text: 'Текст поста.', hashtags: ['ИИ'], url: 'https://ex.ru/a', image: 'https://img.ex/1.jpg', source: 'Ex', score: 8 };

test('Telegram: photo with caption; falls back to text with a large preview when the photo fails', async () => {
  const ok = fakeFetch(() => ({ ok: true, result: { message_id: 7 } }));
  assert.equal(await new TelegramPublisher(new TelegramApi('T', ok.f), '@chan').publish(draft), '7');
  assert.match(ok.calls[0]!.url, /\/sendPhoto$/);
  assert.equal((ok.calls[0]!.body as { parse_mode: string }).parse_mode, 'HTML');

  const photoFails = fakeFetch((u) => (u.endsWith('/sendPhoto') ? new Response(JSON.stringify({ ok: false, description: 'Bad Request: wrong file identifier/HTTP URL specified' }), { status: 400 }) : { ok: true, result: { message_id: 8 } }));
  assert.equal(await new TelegramPublisher(new TelegramApi('T', photoFails.f), '@chan').publish(draft), '8');
  const msg = photoFails.calls[1]!.body as { link_preview_options: { url: string; show_above_text: boolean } };
  assert.equal(msg.link_preview_options.url, 'https://ex.ru/a');
  assert.equal(msg.link_preview_options.show_above_text, true);

  const err = fakeFetch(() => new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot is not a member of the channel chat' }), { status: 403 }));
  await assert.rejects(new TelegramPublisher(new TelegramApi('SECRET', err.f), '@chan').publish({ ...draft, image: null }), (e: Error) => /not a member/.test(e.message) && !/SECRET/.test(e.message));
});

test('VK: uploads the picture to the wall album and posts from the group', async () => {
  const vk = fakeFetch((u) => {
    if (u === 'https://img.ex/1.jpg') return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (u.endsWith('photos.getWallUploadServer')) return { response: { upload_url: 'https://pu.vk.com/upload' } };
    if (u === 'https://pu.vk.com/upload') return { server: 1, photo: '[]', hash: 'h' };
    if (u.endsWith('photos.saveWallPhoto')) return { response: [{ id: 55, owner_id: -123 }] };
    if (u.endsWith('wall.post')) return { response: { post_id: 9 } };
    return new Response('?', { status: 404 });
  });
  const link = await new VkPublisher(new VkApi('tok', vk.f), '-123').publish(draft);
  assert.equal(link, 'https://vk.com/wall-123_9');
  const post = vk.calls.find((c) => c.url.endsWith('wall.post'))!.body as Record<string, string>;
  assert.equal(post.owner_id, '-123');
  assert.equal(post.from_group, '1');
  assert.equal(post.attachments, 'photo-123_55,https://ex.ru/a');
  assert.match(post.message ?? '', /^Заголовок\n\nТекст поста\.\n\nИсточник: Ex: https:\/\/ex\.ru\/a\n\n#ИИ$/);

  const denied = fakeFetch(() => ({ error: { error_code: 27, error_msg: 'Group authorization failed: method is unavailable with group auth.' } }));
  await assert.rejects(new VkPublisher(new VkApi('tok', denied.f), '123').publish({ ...draft, image: null }), /27 Group authorization failed/);
});

test('review: buttons move drafts to the queue, skip them or ask the AI again', async () => {
  const store = new Store(':memory:');
  const reviewCfg = { ...cfg, mode: 'review' as const };
  const sent: Record<string, unknown>[] = [];
  const api = new TelegramApi('T', fakeFetch((u, init) => (sent.push({ method: u.split('/').pop(), ...(JSON.parse(String(init.body)) as object) }), { ok: true, result: { message_id: 1 } })).f);
  let rewrites = 0;
  const writer: Writer = { name: 'x', write: async (i) => ({ ...(await new SimpleWriter(cfg).write(i)), title: `Новый вариант ${++rewrites}` }) };
  const reviewer = new Reviewer(api, '42', store, writer);
  const r = await collect({ cfg: reviewCfg, store, writer: new SimpleWriter(cfg), fetchItems: fetchFixture, now: () => NOW, onReview: (p) => reviewer.send(p) });
  assert.equal(store.list('review').length, 5);
  assert.equal(sent.filter((s) => s.method === 'sendMessage').length, 5);
  const [a, b, c] = r.drafted;
  const press = (data: string) => reviewer.handle({ update_id: 1, callback_query: { id: 'q', data, message: { message_id: 3, chat: { id: 42 } } } });
  await press(`ok:${a!.id}`);
  await press(`skip:${b!.id}`);
  await press(`redo:${c!.id}`);
  assert.equal(store.get(a!.id)?.status, 'queued');
  assert.equal(store.get(b!.id)?.status, 'skipped');
  assert.equal(store.get(c!.id)?.title, 'Новый вариант 1');
  assert.equal(store.get(c!.id)?.status, 'review');
  // Someone else's chat is ignored.
  await reviewer.handle({ update_id: 2, callback_query: { id: 'q', data: `ok:${c!.id}`, message: { message_id: 3, chat: { id: 666 } } } });
  assert.equal(store.get(c!.id)?.status, 'review');
});
