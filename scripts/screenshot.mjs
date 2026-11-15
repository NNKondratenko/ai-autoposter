// docs/screenshots/preview.png from out/preview.html (headless Chrome over CDP). Run `npm run preview -- --fixtures` first.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'ap-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=9337', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let list = [];
for (let i = 0; i < 80 && !list.length; i++) {
  try { list = await (await fetch('http://127.0.0.1:9337/json')).json(); } catch { await sleep(250); }
}
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const waits = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waits.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const shot = async (name, clip) => {
  const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 }, captureBeyondViewport: true } : {}) });
  mkdirSync('docs/screenshots', { recursive: true });
  writeFileSync(`docs/screenshots/${name}.png`, Buffer.from(r.result.data, 'base64'));
  console.log(`  docs/screenshots/${name}.png`);
};
try {
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1700, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(resolve('out/preview.html')).href });
  await sleep(4000);
  await shot('preview');
} finally {
  ws.close();
  chrome.kill();
  await sleep(400);
  rmSync(profile, { recursive: true, force: true });
}
