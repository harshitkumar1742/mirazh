// Render-owner screenshots with extra URL params, one browser, closed at the end.
//   node scripts/render-shots.mjs [--url http://localhost:5179] [--out docs/shots/render] 'mirage' 'mirage-squall:mirage&squall' 'dusk:dusk&t=1.15'
// each arg is  label[:shotName&extra]  (shotName defaults to label); &T=1.15 sets the time of day after load
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179');
const out = flag('--out', 'docs/shots/render');
const wait = parseInt(flag('--wait', '2500'), 10);
const list = args.filter((a, i) => !a.startsWith('--') && !['--url', '--out', '--wait'].includes(args[i - 1]));
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
try {
  for (const item of list) {
    const [label, spec] = item.includes(':') ? item.split(':') : [item, item];
    const [shot, ...rest0] = spec.split('&');
    const T = rest0.find((r) => r.startsWith('T='));
    const rest = rest0.filter((r) => !r.startsWith('T='));
    await page.goto(`${url}/?shot=${shot}&nohud${rest.length ? '&' + rest.join('&') : ''}`);
    await page.addStyleTag({ content: '#hud,#ui{display:none!important}' }).catch(() => {});
    await page.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
    if (T) await page.evaluate((t) => window.__game.setTime(t), parseFloat(T.slice(2)));
    await page.waitForTimeout(wait);
    const file = path.join(out, `${label}.png`);
    await page.screenshot({ path: file });
    const p = await page.evaluate(() => window.__game.perf());
    console.log(`${label}: ${file} calls=${p.calls} tris=${p.triangles} q=${p.quality}`);
  }
} finally { await browser.close(); }
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 20).join('\n'));
