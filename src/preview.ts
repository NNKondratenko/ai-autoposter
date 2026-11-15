import { sourceLabel } from './format.ts';
import type { Post } from './types.ts';

/** An HTML page with posts drawn as a Telegram channel and a VK wall: for checking the settings and for demos. */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const time = (t: number) => new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

let showImages = true;

function pic(p: Post): string {
  const hue = [...p.title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  if (!showImages) {
    return `<div class="pic cover" style="background:linear-gradient(135deg,hsl(${hue} 55% 52%),hsl(${(hue + 60) % 360} 55% 36%))"><span class="cover-src">${esc(p.source)}</span>${p.kind === 'video' ? '<span class="play">▶</span>' : ''}</div>`;
  }
  return p.image
    ? `<div class="pic" style="background-image:url('${esc(p.image)}'), linear-gradient(135deg,hsl(${hue} 60% 55%),hsl(${(hue + 50) % 360} 60% 40%))">${p.kind === 'video' ? '<span class="play">▶</span>' : ''}</div>`
    : `<div class="pic" style="background:linear-gradient(135deg,hsl(${hue} 60% 55%),hsl(${(hue + 50) % 360} 60% 40%))">${p.kind === 'video' ? '<span class="play">▶</span>' : ''}</div>`;
}

const tags = (p: Post) => p.hashtags.map((t) => `<span class="tag">#${esc(t)}</span>`).join(' ');

function tg(p: Post): string {
  return `<article class="tg-msg">${pic(p)}<div class="tg-body"><b>${esc(p.title)}</b><p>${esc(p.text)}</p><a href="${esc(p.url)}">${esc(sourceLabel(p))}</a><div class="tags">${tags(p)}</div><span class="meta">👁 ${120 + (p.id * 37) % 900} · ${time(p.publishedAt ?? p.createdAt)}</span></div></article>`;
}

function vk(p: Post, group: string): string {
  return `<article class="vk-post"><header><span class="ava">${esc(group[0] ?? 'G')}</span><div><b>${esc(group)}</b><span class="meta">сегодня в ${time(p.publishedAt ?? p.createdAt)}</span></div></header>
<p><b>${esc(p.title)}</b><br><br>${esc(p.text)}<br><br>${esc(sourceLabel(p))}: <a href="${esc(p.url)}">${esc(host(p.url))}</a><br>${tags(p)}</p>${pic(p)}
<footer>♡ ${10 + (p.id * 13) % 90} &nbsp; 💬 ${(p.id * 7) % 12} &nbsp; ↪ ${(p.id * 3) % 9}</footer></article>`;
}

export function renderPreview(posts: Post[], o: { channel: string; group: string; report?: string; images?: boolean }): string {
  showImages = o.images !== false;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Автопостинг — превью</title><style>
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,"Segoe UI",Roboto,sans-serif;background:#e9ecf1;color:#1b1f24}
header.top{padding:16px 20px;background:#fff;border-bottom:1px solid #dde1e7;display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
header.top h1{margin:0;font-size:18px}.report{color:#5b6573;font-size:13px}
.cols{display:grid;grid-template-columns:minmax(0,420px) minmax(0,560px);gap:24px;justify-content:center;padding:20px}
.col h2{font-size:14px;color:#5b6573;margin:0 0 10px;font-weight:600}
.tg{background:#8fb491 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Ccircle cx='4' cy='4' r='1.5' fill='%23ffffff33'/%3E%3C/svg%3E");border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px}
.tg-head{background:#fff;border-radius:12px;padding:10px 14px;display:flex;gap:10px;align-items:center}.tg-head .ava,.vk-post .ava{width:38px;height:38px;border-radius:50%;background:#2aabee;color:#fff;display:grid;place-items:center;font-weight:700}
.tg-msg{background:#fff;border-radius:14px 14px 14px 4px;overflow:hidden;max-width:380px;box-shadow:0 1px 1px #0001}
.tg-body{padding:8px 12px 6px}.tg-body p{margin:6px 0}.tg-body a{color:#168acd;text-decoration:none}
.tags{margin-top:4px}.tag{color:#168acd}.meta{display:block;text-align:right;color:#8a96a3;font-size:12px;margin-top:2px}
.pic{height:190px;background-size:cover;background-position:center;position:relative}.play{position:absolute;inset:0;margin:auto;width:56px;height:56px;border-radius:50%;background:#000a;color:#fff;display:grid;place-items:center;font-size:22px}
.cover{display:flex;align-items:flex-end;padding:14px}.cover-src{color:#fff;font-weight:700;font-size:18px;text-shadow:0 1px 6px #0004}
.vk{display:flex;flex-direction:column;gap:12px}.vk-post{background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 1px 0 #0001}
.vk-post header{display:flex;gap:10px;align-items:center;margin-bottom:8px}.vk-post .ava{background:#4a76a8}.vk-post header .meta{text-align:left;margin:0}
.vk-post p{margin:0 0 10px}.vk-post a{color:#2a5885;text-decoration:none}.vk-post .tag{color:#2a5885}.vk-post .pic{border-radius:8px;height:260px}
.vk-post footer{margin-top:10px;color:#818c99;font-size:13px}
@media(max-width:900px){.cols{grid-template-columns:1fr}}
</style></head><body>
<header class="top"><h1>Автопостинг · превью</h1><span class="report">${esc(o.report ?? '')}</span></header>
<div class="cols">
<section class="col"><h2>Telegram-канал</h2><div class="tg"><div class="tg-head"><span class="ava">${esc(o.channel[0] ?? 'C')}</span><div><b>${esc(o.channel)}</b><div class="meta" style="text-align:left">${posts.length * 117 + 1240} подписчиков</div></div></div>${posts.map(tg).join('')}</div></section>
<section class="col"><h2>Группа ВКонтакте</h2><div class="vk">${[...posts].reverse().map((p) => vk(p, o.group)).join('')}</div></section>
</div></body></html>`;
}
