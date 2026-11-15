import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { Config } from './config.ts';
import type { Draft, Item } from './types.ts';

export interface Writer {
  readonly name: string;
  write(item: Item, opts?: { retry?: string }): Promise<Draft | null>;
}

const Output = z.object({
  relevant: z.boolean().describe('Подходит ли материал под тему канала'),
  score: z.number().int().min(0).max(10).describe('Насколько интересно аудитории канала, 0–10'),
  title: z.string().describe('Заголовок поста, до 90 символов, без кликбейта и КАПСА'),
  text: z.string().describe('Текст поста своими словами'),
  hashtags: z.array(z.string()).max(4).describe('1–3 хэштега по теме, без #'),
});

export function systemPrompt(cfg: Config): string {
  return `Ты редактор телеграм-канала и группы ВКонтакте.
Тема канала: ${cfg.topic}.
Аудитория: ${cfg.audience}.
Стиль постов: ${cfg.style}.

Тебе дают материал из источника (новость или видео). Реши, подходит ли он под тему, и если да — напиши пост.
Правила:
- Пиши по-русски, своими словами. Не копируй фразы источника дословно, не цитируй больше одного короткого предложения.
- Только факты из материала. Ничего не додумывай: ни цифр, ни дат, ни мнений экспертов.
- Без кликбейта, восклицательных знаков в заголовке, эмодзи-гирлянд и призывов подписаться.
- Для видео: одно-два предложения, о чём оно и кому полезно посмотреть.
- Ссылку на источник не пиши — её добавят автоматически.
- Если материал рекламный, не по теме или пустой — relevant=false, остальные поля коротко.`;
}

export function userPrompt(item: Item, retry?: string): string {
  return `${item.kind === 'video' ? 'Видео' : 'Новость'} из «${item.source}».
Заголовок: ${item.title}
Текст: ${item.summary || '(нет описания)'}${retry ? `\n\nПредыдущий вариант не подошёл редактору: ${retry}. Напиши иначе.` : ''}`;
}

/** Claude: decides if it fits the topic and rewrites it. */
export class AiWriter implements Writer {
  readonly name = 'claude';
  private readonly client: Anthropic;
  private readonly cfg: Config;

  constructor(cfg: Config, client: Anthropic = new Anthropic()) {
    this.cfg = cfg;
    this.client = client;
  }

  async write(item: Item, opts: { retry?: string } = {}): Promise<Draft | null> {
    const res = await this.client.beta.messages.parse({
      model: this.cfg.ai.model,
      max_tokens: 2000,
      // Short editorial task: low effort is enough and keeps the per-post cost down.
      output_config: { effort: 'low', format: betaZodOutputFormat(Output) },
      // If a safety classifier declines, the API retries on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: systemPrompt(this.cfg),
      messages: [{ role: 'user', content: userPrompt(item, opts.retry) }],
    });
    const out = res.parsed_output;
    if (res.stop_reason === 'refusal' || !out || !out.relevant) return null;
    return {
      itemId: item.id,
      kind: item.kind,
      title: out.title.trim(),
      text: out.text.trim(),
      hashtags: mergeTags(out.hashtags, this.cfg.hashtags),
      url: item.url,
      image: item.image,
      source: item.source,
      score: out.score,
    };
  }
}

/** Without an API key: title + the first sentences of the summary. Keeps the pipeline usable offline. */
export class SimpleWriter implements Writer {
  readonly name = 'simple';
  private readonly cfg: Config;

  constructor(cfg: Config) {
    this.cfg = cfg;
  }

  async write(item: Item): Promise<Draft> {
    const sentences = item.summary.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+/g) ?? [item.summary];
    let text = '';
    for (const s of sentences) {
      if ((text + s).length > 380) break;
      text += s;
    }
    return {
      itemId: item.id,
      kind: item.kind,
      title: item.title,
      text: (text || item.summary.slice(0, 380)).trim(),
      hashtags: mergeTags([], this.cfg.hashtags),
      url: item.url,
      image: item.image,
      source: item.source,
      score: 5,
    };
  }
}

export function mergeTags(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of lists.flat()) {
    const tag = t.replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out.slice(0, 5);
}

export function createWriter(cfg: Config): Writer {
  return process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN ? new AiWriter(cfg) : new SimpleWriter(cfg);
}
