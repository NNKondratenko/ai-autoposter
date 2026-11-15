# ai-autoposter: working notes

Portfolio case 5 (wave 1 of the fl.ru / Kwork backlog, Kwork «Работа с ИИ»): find news and videos on a topic, rewrite them with Claude, post to a Telegram channel and a VK group.

## Commands
- `npm run check`: tsc + `node --test test/*.test.ts`. Must stay green.
- `npm run preview -- --fixtures`: offline demo from `test/fixtures` into `out/preview.html`. `node scripts/screenshot.mjs` then writes docs/screenshots/preview.png.
- `npm start` / `npm run once`: the real service; it needs tokens (see .env.example).
- TypeScript runs directly on Node 22.18+ (type stripping), with the same conventions as support-desk-bot.

## Rules that matter
- The AI call (`src/writer.ts`) is `beta.messages.parse` with a zod schema, effort low, `fallbacks: 'default'`, model from config (default claude-opus-5-5).
  - Without ANTHROPIC_API_KEY, SimpleWriter is used.
  - The live API path has not been run: it is covered by tests with a fake client.
- Prompt rules: retell in our own words, at most one short quote, no invented facts, the source link is always added. These are copyright and accuracy requirements, not style.
- `store.seen` records every item ever looked at with its verdict, so the AI is never paid twice for one item. When the writer throws, the item is not marked, so it is retried on the next run.
- Duplicate stories are detected by title similarity: Jaccard ≥ 0.5, or ≥ 4 common stems and an overlap of 75% or more. The window is 2 days.
- VK needs a USER token (community tokens can't wall.post). The Telegram token must never appear in errors.
- Publishing to Telegram and VK has been checked only against a fake fetch. Real tokens were never used.
