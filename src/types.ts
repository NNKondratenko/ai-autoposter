export type ItemKind = 'news' | 'video';

/** Something found in a source: a news article or a video. */
export interface Item {
  /** Stable key: canonical URL. */
  id: string;
  kind: ItemKind;
  url: string;
  title: string;
  summary: string;
  image: string | null;
  published: number | null;
  source: string;
}

/** A post ready for the channels. */
export interface Draft {
  itemId: string;
  kind: ItemKind;
  title: string;
  text: string;
  hashtags: string[];
  url: string;
  image: string | null;
  source: string;
  /** 0–10, how well it fits the topic (from the AI, or 5 without it). */
  score: number;
}

export type PostStatus = 'review' | 'queued' | 'published' | 'skipped' | 'failed';

export interface Post extends Draft {
  id: number;
  status: PostStatus;
  createdAt: number;
  publishedAt: number | null;
  error: string | null;
  /** Where it went: { telegram: messageId, vk: postId }. */
  links: Record<string, string>;
}

export interface Publisher {
  readonly name: string;
  /** Publishes and returns an id/link of the published post. */
  publish(post: Draft): Promise<string>;
}
