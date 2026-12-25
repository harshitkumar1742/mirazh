// Mission smoke test: starts each mission, walks every step with the checkpoint-skip (F9 path),
// drives the real pier jump, and checks objectives advance and mission:complete fires.
//   node scripts/mission-run.mjs [m0 m1 m2] [--url http://localhost:5179] [--shots]
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179');
const shots = args.includes('--shots');
const list = args.filter((a, i) => /^m\d$/.test(a) && args[i - 1] !== '--url');
fs.mkdirSync('docs/shots/tmp', { recursive: true });

const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
let ok = true;

for (const id of list.length ? list : ['m0', 'm1', 'm2']) {
  await page.goto(`${url}/?nohud&t=0.5`);
  await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
  await page.evaluate(() => { window.__events = []; });
  await page.addScriptTag({ type: 'module', content: `import { bus } from '/src/core/state.ts'; bus.on((e) => window.__events.push(e));` });
  await page.evaluate((id) => window.__sim.mission(id), id);
  await page.waitForTimeout(800);
  const seen = [];
  for (let i = 0; i < 14; i++) {
    const s = await page.evaluate(() => window.__sim.state());
    if (!s.missionId) break;
    const key = s.objective?.title;
    if (seen[seen.length - 1] !== key) { seen.push(key); console.log(`  ${id} · ${key} · note: ${s.paceNote} · heat ${s.heat}`); if (shots) await page.screenshot({ path: `docs/shots/tmp/${id}-${seen.length}.png` }); }
    await page.evaluate(() => window.__sim.skip());
    await page.waitForTimeout(key?.includes('pier') ? 6000 : 1200);
  }
  const ev = await page.evaluate(() => window.__events.map((e) => e.type + (e.id ? ':' + e.id : '') + (e.reason ? ':' + e.reason : '')));
  const done = ev.includes(`mission:complete:${id}`);
  const st = await page.evaluate(() => window.__sim.state());
  console.log(`${id}: ${done ? 'COMPLETE' : 'NOT COMPLETE'} · cash ${st.cash} · events ${[...new Set(ev)].join(', ')}`);
  ok &&= done;
}
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
console.log(ok ? 'PASS' : 'FAIL');
await browser.close();
