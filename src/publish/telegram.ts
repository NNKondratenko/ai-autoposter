import { telegramHtml } from '../format.ts';
import type { Draft, Publisher } from '../types.ts';

interface TgResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  parameters?: { retry_after?: number };
}

export class TelegramApi {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(token: string, fetchImpl: typeof fetch = fetch, api = 'https://api.telegram.org') {
    this.base = `${api}/bot${token}`;
    this.fetchImpl = fetchImpl;
  }

  async call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const res = await this.fetchImpl(`${this.base}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as TgResponse<T>;
      if (j.ok) return j.result as T;
      const wait = j.parameters?.retry_after;
      if (res.status === 429 && wait && attempt < 3) {
        await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
        continue;
      }
      // The token is in the URL: never put the URL into the error.
      throw new Error(`Telegram ${method}: ${j.description ?? res.status}`);
    }
  }
}

/**
 * Channel post: a photo with a caption when it fits (1024 chars), otherwise text with a large link preview
 * above it (so news always has a picture, and YouTube links show the player).
 */
export class TelegramPublisher implements Publisher {
  readonly name = 'telegram';
  private readonly api: TelegramApi;
  private readonly chat: string;

  constructor(api: TelegramApi, chat: string) {
    this.api = api;
    this.chat = chat;
  }

  async publish(d: Draft): Promise<string> {
    const caption = telegramHtml(d, 1024);
    if (d.image && d.kind === 'news' && caption.length <= 1024 && !caption.endsWith('…')) {
      try {
        const m = await this.api.call<{ message_id: number }>('sendPhoto', { chat_id: this.chat, photo: d.image, caption, parse_mode: 'HTML' });
        return String(m.message_id);
      } catch {
        // Telegram could not fetch the picture (hotlink protection, size): fall back to a link preview.
      }
    }
    const m = await this.api.call<{ message_id: number }>('sendMessage', {
      chat_id: this.chat,
      text: telegramHtml(d),
      parse_mode: 'HTML',
      link_preview_options: { url: d.url, prefer_large_media: true, show_above_text: true },
    });
    return String(m.message_id);
  }
}
