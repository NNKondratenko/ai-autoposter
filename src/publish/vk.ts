import { vkText } from '../format.ts';
import type { Draft, Publisher } from '../types.ts';

/**
 * VK community wall via the VK API (v5.199). Needs a USER access token of a group admin with the
 * `wall,photos,groups,offline` scopes: VK does not allow community tokens to call wall.post.
 * The post goes out on behalf of the group (from_group=1).
 */
export class VkApi {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(token: string, fetchImpl: typeof fetch = fetch) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async call<T>(method: string, params: Record<string, string | number>): Promise<T> {
    const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), access_token: this.token, v: '5.199' });
    const res = await this.fetchImpl(`https://api.vk.com/method/${method}`, { method: 'POST', body });
    const j = (await res.json()) as { response?: T; error?: { error_code: number; error_msg: string } };
    if (j.error) throw new Error(`VK ${method}: ${j.error.error_code} ${j.error.error_msg}`);
    return j.response as T;
  }

  /** Uploads a picture by URL to the group wall album; returns «photo{owner}_{id}». */
  async uploadWallPhoto(groupId: string, imageUrl: string): Promise<string> {
    const img = await this.fetchImpl(imageUrl, { signal: AbortSignal.timeout(20_000) });
    if (!img.ok) throw new Error(`image HTTP ${img.status}`);
    const blob = await img.blob();
    const { upload_url } = await this.call<{ upload_url: string }>('photos.getWallUploadServer', { group_id: groupId });
    const form = new FormData();
    form.append('photo', blob, 'image.jpg');
    const up = (await (await this.fetchImpl(upload_url, { method: 'POST', body: form })).json()) as { server: number; photo: string; hash: string };
    const saved = await this.call<{ id: number; owner_id: number }[]>('photos.saveWallPhoto', { group_id: groupId, server: up.server, photo: up.photo, hash: up.hash });
    const p = saved[0];
    if (!p) throw new Error('photos.saveWallPhoto: empty');
    return `photo${p.owner_id}_${p.id}`;
  }
}

export class VkPublisher implements Publisher {
  readonly name = 'vk';
  private readonly api: VkApi;
  private readonly groupId: string;

  constructor(api: VkApi, groupId: string) {
    this.api = api;
    this.groupId = groupId.replace(/^-/, '');
  }

  async publish(d: Draft): Promise<string> {
    // A picture makes the post; if the upload fails, a link attachment still gives VK's snippet card.
    let attachment = d.url;
    if (d.image) {
      try {
        attachment = `${await this.api.uploadWallPhoto(this.groupId, d.image)},${d.url}`;
      } catch {
        /* keep the link attachment */
      }
    }
    const r = await this.api.call<{ post_id: number }>('wall.post', {
      owner_id: `-${this.groupId}`,
      from_group: 1,
      message: vkText(d),
      attachments: attachment,
    });
    return `https://vk.com/wall-${this.groupId}_${r.post_id}`;
  }
}
