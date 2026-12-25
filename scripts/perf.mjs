// Perf profile: boots each hero shot, measures load time, mean/p95 frame time over 3 s, draw calls, triangles.
//   node scripts/perf.mjs [--url http://localhost:4173] [--q low|medium|high] [shot ...]
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:4173');
const q = flag('--q', '');
const extra = flag('--extra', '');
const shots = args.filter((a, i) => !a.startsWith('--') && !['--url', '--q', '--extra'].includes(args[i - 1]));
const list = shots.length ? shots : ['mirage', 'mikro', 'tideline', 'seawall', 'dusk', 'chase'];
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const rows = [];
for (const name of list) {
  const t0 = Date.now();
  await page.goto(`${url}/?shot=${name}&nohud${q ? `&q=${q}` : ''}${extra}`);
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
  const load = Date.now() - t0;
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => new Promise((res) => {
    const ts = []; let last = performance.now(); const end = last + 3000;
    const f = (n) => { ts.push(n - last); last = n; if (n < end) requestAnimationFrame(f); else res(ts); };
    requestAnimationFrame(f);
  }));
  r.sort((a, b) => a - b);
  const mean = r.reduce((a, b) => a + b, 0) / r.length, p95 = r[Math.floor(r.length * 0.95)];
  const p = await page.evaluate(() => window.__game.perf());
  rows.push({ shot: name, loadMs: load, meanMs: +mean.toFixed(1), p95Ms: +p95.toFixed(1), calls: p.calls, tris: p.triangles, pr: p.pr, q: p.quality ?? '-' });
}
console.table(rows);
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
