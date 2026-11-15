import type { Draft } from './types.ts';

/** Post layouts per network. Telegram: HTML parse mode. VK: plain text (VK ignores markup). */

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sourceLabel(d: Draft): string {
  return d.kind === 'video' ? '▶ Смотреть' : `Источник: ${d.source}`;
}

export function telegramHtml(d: Draft, limit = 4096): string {
  const tags = d.hashtags.length ? `\n\n${d.hashtags.map((t) => `#${t}`).join(' ')}` : '';
  const link = `\n\n<a href="${escapeHtml(d.url)}">${escapeHtml(sourceLabel(d))}</a>`;
  const head = `<b>${escapeHtml(d.title)}</b>\n\n`;
  let body = escapeHtml(d.text);
  const room = limit - head.length - link.length - tags.length;
  if (body.length > room) body = body.slice(0, Math.max(0, room - 1)).replace(/\s+\S*$/, '') + '…';
  return head + body + link + tags;
}

export function vkText(d: Draft): string {
  const tags = d.hashtags.length ? `\n\n${d.hashtags.map((t) => `#${t}`).join(' ')}` : '';
  return `${d.title}\n\n${d.text}\n\n${sourceLabel(d)}: ${d.url}${tags}`;
}
