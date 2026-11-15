import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Draft, Post, PostStatus } from './types.ts';

interface Row {
  id: number;
  item_id: string;
  kind: string;
  title: string;
  text: string;
  hashtags: string;
  url: string;
  image: string | null;
  source: string;
  score: number;
  status: string;
  created_at: number;
  published_at: number | null;
  error: string | null;
  links: string;
}

const toPost = (r: Row): Post => ({
  id: r.id,
  itemId: r.item_id,
  kind: r.kind as Post['kind'],
  title: r.title,
  text: r.text,
  hashtags: JSON.parse(r.hashtags) as string[],
  url: r.url,
  image: r.image,
  source: r.source,
  score: r.score,
  status: r.status as PostStatus,
  createdAt: r.created_at,
  publishedAt: r.published_at,
  error: r.error,
  links: JSON.parse(r.links) as Record<string, string>,
});

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      -- Everything ever seen, accepted or not, so nothing is evaluated (and paid for) twice.
      CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, title TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
        title TEXT NOT NULL, text TEXT NOT NULL, hashtags TEXT NOT NULL, url TEXT NOT NULL, image TEXT,
        source TEXT NOT NULL, score REAL NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
        published_at INTEGER, error TEXT, links TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `);
  }

  isSeen(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM seen WHERE id = ?').get(id);
  }

  markSeen(id: string, title: string, verdict: string, at = Date.now()): void {
    this.db.prepare('INSERT OR IGNORE INTO seen (id, title, verdict, at) VALUES (?, ?, ?, ?)').run(id, title, verdict, at);
  }

  /** Titles of accepted stories in the window: used to drop the same story from another outlet. */
  recentTitles(since: number): string[] {
    return (this.db.prepare(`SELECT title FROM seen WHERE at >= ? AND verdict = 'accepted'`).all(since) as { title: string }[]).map((r) => r.title);
  }

  addPost(d: Draft, status: PostStatus, at = Date.now()): Post {
    const r = this.db
      .prepare(
        `INSERT INTO posts (item_id, kind, title, text, hashtags, url, image, source, score, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(d.itemId, d.kind, d.title, d.text, JSON.stringify(d.hashtags), d.url, d.image, d.source, d.score, status, at) as unknown as Row;
    return toPost(r);
  }

  get(id: number): Post | null {
    const r = this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as Row | undefined;
    return r ? toPost(r) : null;
  }

  replaceText(id: number, d: Pick<Draft, 'title' | 'text' | 'hashtags'>): void {
    this.db.prepare('UPDATE posts SET title = ?, text = ?, hashtags = ? WHERE id = ?').run(d.title, d.text, JSON.stringify(d.hashtags), id);
  }

  setStatus(id: number, status: PostStatus, extra: { error?: string | null; links?: Record<string, string>; publishedAt?: number } = {}): void {
    this.db
      .prepare('UPDATE posts SET status = ?, error = ?, links = COALESCE(?, links), published_at = COALESCE(?, published_at) WHERE id = ?')
      .run(status, extra.error ?? null, extra.links ? JSON.stringify(extra.links) : null, extra.publishedAt ?? null, id);
  }

  /** Next post to publish: best score first, then oldest. */
  nextQueued(): Post | null {
    const r = this.db.prepare(`SELECT * FROM posts WHERE status = 'queued' ORDER BY score DESC, created_at ASC LIMIT 1`).get() as Row | undefined;
    return r ? toPost(r) : null;
  }

  list(status?: PostStatus, limit = 50): Post[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM posts WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT ?').all(limit);
    return (rows as unknown as Row[]).map(toPost);
  }

  publishedSince(since: number): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE status = 'published' AND published_at >= ?`).get(since) as { n: number }).n);
  }

  lastPublishedAt(): number | null {
    const r = this.db.prepare(`SELECT MAX(published_at) AS t FROM posts WHERE status = 'published'`).get() as { t: number | null };
    return r.t ?? null;
  }

  getKv(k: string): string | null {
    return (this.db.prepare('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | undefined)?.v ?? null;
  }

  setKv(k: string, v: string): void {
    this.db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run(k, v);
  }

  close(): void {
    this.db.close();
  }
}
