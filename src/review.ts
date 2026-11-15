import { telegramHtml } from './format.ts';
import { log } from './log.ts';
import type { TelegramApi } from './publish/telegram.ts';
import type { Store } from './store.ts';
import type { Item, Post } from './types.ts';
import type { Writer } from './writer.ts';

/**
 * Review mode: every draft comes to the admin in a private chat with the bot, with buttons:
 * ✅ В очередь · 🔁 Переписать · 🗑 Пропустить. Commands: /queue, /stats.
 */

interface Update {
  update_id: number;
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } };
  message?: { chat: { id: number }; text?: string };
}

export function reviewKeyboard(postId: number) {
  return {
    inline_keyboard: [
      [
        { text: '✅ В очередь', callback_data: `ok:${postId}` },
        { text: '🔁 Переписать', callback_data: `redo:${postId}` },
        { text: '🗑 Пропустить', callback_data: `skip:${postId}` },
      ],
    ],
  };
}

export function reviewText(p: Post): string {
  return `📝 Черновик №${p.id} · оценка ${p.score}/10 · ${p.kind === 'video' ? 'видео' : 'новость'}\n\n${telegramHtml(p, 3500)}`;
}

export class Reviewer {
  private readonly api: TelegramApi;
  private readonly chat: string;
  private readonly store: Store;
  private readonly writer: Writer;
  private offset = 0;

  constructor(api: TelegramApi, adminChat: string, store: Store, writer: Writer) {
    this.api = api;
    this.chat = adminChat;
    this.store = store;
    this.writer = writer;
    this.offset = Number(store.getKv('tg_offset') ?? 0);
  }

  async send(p: Post): Promise<void> {
    await this.api.call('sendMessage', {
      chat_id: this.chat,
      text: reviewText(p),
      parse_mode: 'HTML',
      link_preview_options: { url: p.url, prefer_small_media: true },
      reply_markup: reviewKeyboard(p.id),
    });
  }

  /** One long-poll round. Only the admin chat is listened to. */
  async poll(timeoutSec = 25): Promise<void> {
    const updates = await this.api.call<Update[]>('getUpdates', { offset: this.offset, timeout: timeoutSec, allowed_updates: ['callback_query', 'message'] });
    for (const u of updates) {
      this.offset = u.update_id + 1;
      this.store.setKv('tg_offset', String(this.offset));
      await this.handle(u).catch((e: Error) => log.warn(`review: ${e.message}`));
    }
  }

  async handle(u: Update): Promise<void> {
    const q = u.callback_query;
    if (q?.message && String(q.message.chat.id) === this.chat) {
      const m = /^(ok|redo|skip):(\d+)$/.exec(q.data ?? '');
      const post = m ? this.store.get(Number(m[2])) : null;
      if (!m || !post) return void (await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: 'Черновик не найден' }));
      if (post.status !== 'review') return void (await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: 'Уже обработан' }));
      const edit = (label: string) =>
        this.api.call('editMessageReplyMarkup', { chat_id: this.chat, message_id: q.message!.message_id, reply_markup: { inline_keyboard: [[{ text: label, callback_data: 'noop' }]] } });
      if (m[1] === 'ok') {
        this.store.setStatus(post.id, 'queued');
        await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: 'В очереди' });
        await edit('✅ В очереди');
      } else if (m[1] === 'skip') {
        this.store.setStatus(post.id, 'skipped');
        await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: 'Пропущено' });
        await edit('🗑 Пропущено');
      } else {
        await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: 'Переписываю…' });
        const item: Item = { id: post.itemId, kind: post.kind, url: post.url, title: post.title, summary: post.text, image: post.image, published: null, source: post.source };
        const again = await this.writer.write(item, { retry: 'нужен другой заголовок и формулировки, короче' });
        if (!again) return;
        this.store.replaceText(post.id, again);
        await edit('🔁 Переписано ниже');
        await this.send(this.store.get(post.id)!);
      }
      return;
    }
    const msg = u.message;
    if (msg && String(msg.chat.id) === this.chat && msg.text) {
      if (/^\/queue/.test(msg.text)) {
        const q2 = this.store.list('queued');
        await this.api.call('sendMessage', { chat_id: this.chat, text: q2.length ? `В очереди ${q2.length}:\n${q2.map((p) => `• ${p.title}`).join('\n')}` : 'Очередь пуста' });
      } else if (/^\/stats/.test(msg.text)) {
        const day = this.store.publishedSince(Date.now() - 24 * 3600_000);
        await this.api.call('sendMessage', { chat_id: this.chat, text: `За сутки опубликовано: ${day}\nНа проверке: ${this.store.list('review').length}\nВ очереди: ${this.store.list('queued').length}` });
      }
    }
  }
}
