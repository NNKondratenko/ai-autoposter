import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const Source = z.object({
  name: z.string(),
  url: z.string().url(),
  kind: z.enum(['news', 'video']).default('news'),
});

const Hours = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/, 'формат ЧЧ:ММ-ЧЧ:ММ');

export const ConfigSchema = z.object({
  topic: z.string().min(3).describe('О чём канал: ИИ отбирает новости под эту тему'),
  audience: z.string().default('подписчики канала'),
  style: z.string().default('коротко, по делу, без кликбейта, 2–4 предложения'),
  hashtags: z.array(z.string()).default([]),
  /** Keywords: an item must contain at least one (before the AI). Empty = take everything. */
  keywords: z.array(z.string()).default([]),
  /** Words that drop an item outright. */
  stopwords: z.array(z.string()).default([]),
  sources: z.array(Source).min(1),
  mode: z.enum(['auto', 'review']).default('review'),
  minScore: z.number().min(0).max(10).default(6),
  schedule: z
    .object({
      everyMinutes: z.number().int().min(5).default(20),
      /** No posts at night (local time of `tz`). */
      postingHours: Hours.default('08:00-23:00'),
      tz: z.string().default('Europe/Moscow'),
      maxPerDay: z.number().int().min(1).default(12),
      minGapMinutes: z.number().int().min(0).default(45),
      /** Ignore items older than this. */
      maxAgeHours: z.number().min(1).default(24),
    })
    .prefault({}),
  ai: z
    .object({
      model: z.string().default('claude-opus-5-5'),
    })
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type SourceConfig = z.infer<typeof Source>;

export interface Env {
  telegramToken: string | null;
  telegramChannel: string | null;
  /** Where drafts go for approval in review mode (your own chat with the bot). */
  telegramAdminChat: string | null;
  vkToken: string | null;
  vkGroupId: string | null;
  dbPath: string;
}

export function loadConfig(path = process.env.CONFIG ?? 'config/config.yaml'): Config {
  return ConfigSchema.parse(parse(readFileSync(path, 'utf8')));
}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): Env {
  const v = (k: string) => env[k]?.trim() || null;
  return {
    telegramToken: v('TELEGRAM_TOKEN'),
    telegramChannel: v('TELEGRAM_CHANNEL'),
    telegramAdminChat: v('TELEGRAM_ADMIN_CHAT'),
    vkToken: v('VK_TOKEN'),
    vkGroupId: v('VK_GROUP_ID'),
    dbPath: v('DB_PATH') ?? 'data/autoposter.db',
  };
}
