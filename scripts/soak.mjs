// Soak test: boots the real game (menu → Enter), then autopilots through every district, the Floor, ships,
// the pier and the ramps at three times of day, holding ~5 s at each point while driving forward.
// Logs console errors/warnings, page errors, fps, renderer totals (__game.perf), the car's lowest y
// (falling through the world: y < −30) and whether it got stuck. Screenshots go to docs/shots/soak/.
//   node scripts/soak.mjs [--url http://localhost:5179] [--out docs/shots/soak] [--hold 5000]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179');
const out = flag('--out', 'docs/shots/soak');
const hold = parseInt(flag('--hold', '5000'), 10);
fs.mkdirSync(out, { recursive: true });

// name, x, y, z, yaw (deg; forward = (cos y, 0, −sin y)), throttle
const POINTS = [
  ['spawn-avenue', 4, 1.5, -70, -90, 0.6],
  ['mikro-avenue', -92, 1.5, -400, 90, 0.7],
  ['mikro-east', 196, 1.5, -560, 90, 0.7],
  ['mikro-west', -284, 1.5, -620, 90, 0.7],
  ['mikro-north-edge', 0, 1.5, -735, 0, 0.7],
  ['terraces-road', 100, 1.5, -180, 90, 0.7],
  ['lighthouse-road', 196, 1.5, -150, 90, 0.6],
  ['corniche-east', 300, 1.5, -14, 180, 0.8],
  ['corniche-west', -300, 1.5, -14, 0, 0.8],
  ['port-road', -188, 1.5, -100, 90, 0.7],
  ['port-yards', -284, 1.5, -190, -90, 0.7],
  ['ramp-centre-down', 4, 1.5, -10, -90, 0.6],
  ['ramp-west-down', -188, 1.5, -10, -90, 0.6],
  ['pier-deck', 150, 1.2, 20, -90, 0.5],
  ['floor-by-wall', 60, -3, 60, 0, 0.8],
  ['floor-trawler', -240, -3, 110, -90, 0.6],
  ['floor-freighter', -10, -3, 640, 180, 0.8],
  ['floor-brine-pool', 240, -3, 380, -90, 0.8],
  ['floor-ferry', 760, -3, 470, 0, 0.8],
  ['floor-far', 0, -1, 1800, -90, 1.0],
  ['coast-highway-west', -1200, 1.5, -14, 0, 0.9],
];
const TIMES = [0.3, 0.55, 0.9];
// --points a-b runs a slice (keep each browser run under 3 minutes on a busy machine), e.g. --points 0-10
const [P0, P1] = flag('--points', `0-${POINTS.length}`).split('-').map(Number);

const browser = await chromium.launch({
  headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const log = { errors: [], warnings: [], pageErrors: [], requestsFailed: [] };
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error') log.errors.push(t.slice(0, 400));
  else if (m.type() === 'warning') log.warnings.push(t.slice(0, 400));
});
page.on('pageerror', (e) => log.pageErrors.push(String(e).slice(0, 400)));
page.on('requestfailed', (r) => log.requestsFailed.push(r.url()));
page.on('response', (r) => { if (r.status() >= 400) log.requestsFailed.push(`${r.status()} ${r.url()}`); });

// ?free: no tutorial (it starts on foot beside a dead car; the soak wants the driver at the wheel)
await page.goto(url + (url.includes('?') ? '&' : '/?') + 'free&nointro');
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 150000 });
// the menu has an intro and a debounce: keep pressing Enter until the game is actually in play
for (let i = 0; i < 30; i++) {
  if ((await page.evaluate(() => window.__sim.state().mode)) === 'play') break;
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
}
if ((await page.evaluate(() => window.__sim.state().mode)) !== 'play') { console.log('COULD NOT START: still in the menu'); await browser.close(); process.exit(1); }
await page.waitForTimeout(1500);

const results = [];
for (let i = P0; i < Math.min(P1, POINTS.length); i++) {
  const [name, x, y, z, yaw, thr] = POINTS[i];
  const t = TIMES[i % TIMES.length];
  await page.evaluate(([x, y, z, yaw, t]) => {
    const g = window.__game;
    g.releaseCam?.();
    g.setTime(t);
    g.freeze?.(true);
    g.teleport(x, y, z, yaw);
    g.drive(null);
  }, [x, y, z, yaw, t]);
  await page.waitForTimeout(800);
  const start = await page.evaluate(() => window.__game.state());
  await page.evaluate((thr) => window.__game.drive({ throttle: thr }), thr);
  let minY = start.y, fpsMin = 999, fpsSum = 0, n = 0;
  const steps = Math.max(1, Math.round(hold / 500));
  for (let k = 0; k < steps; k++) {
    await page.waitForTimeout(500);
    const s = await page.evaluate(() => window.__game.state());
    minY = Math.min(minY, s.y);
    if (k > 1) { fpsMin = Math.min(fpsMin, s.fps); fpsSum += s.fps; n++; }
  }
  const end = await page.evaluate(() => window.__game.state());
  const perf = await page.evaluate(() => window.__game.perf?.() ?? null);
  await page.evaluate(() => window.__game.drive(null));
  const moved = Math.hypot(end.x - start.x, end.z - start.z);
  const file = path.join(out, `${String(i).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  const r = {
    name, t, fell: minY < -30, stuck: moved < 3, moved: +moved.toFixed(1), minY: +minY.toFixed(1),
    end: [+end.x.toFixed(1), +end.y.toFixed(1), +end.z.toFixed(1)], kmh: Math.round(end.kmh ?? 0),
    fpsMin: n ? fpsMin : null, fpsAvg: n ? Math.round(fpsSum / n) : null, calls: perf?.calls, tris: perf?.triangles,
  };
  results.push(r);
  console.log(`${r.fell ? 'FELL ' : r.stuck ? 'STUCK' : 'ok   '} ${name.padEnd(20)} t=${t} moved=${r.moved}m minY=${r.minY} fps=${r.fpsAvg} calls=${r.calls} tris=${r.tris}`);
}

const uniq = (a) => [...new Set(a)];
const summary = {
  url, points: results.length,
  fell: results.filter((r) => r.fell).map((r) => r.name),
  stuck: results.filter((r) => r.stuck).map((r) => r.name),
  errors: uniq(log.errors), warnings: uniq(log.warnings).slice(0, 30), pageErrors: uniq(log.pageErrors), failedRequests: uniq(log.requestsFailed),
  results,
};
fs.writeFileSync(path.join(out, P0 === 0 && P1 >= POINTS.length ? 'soak.json' : `soak-${P0}-${P1}.json`), JSON.stringify(summary, null, 2));
console.log('\nfell:', summary.fell.join(', ') || 'none');
console.log('stuck:', summary.stuck.join(', ') || 'none');
console.log('page errors:', summary.pageErrors.length ? '\n  ' + summary.pageErrors.join('\n  ') : 'none');
console.log('console errors:', summary.errors.length ? '\n  ' + summary.errors.join('\n  ') : 'none');
console.log('failed requests:', summary.failedRequests.length ? '\n  ' + summary.failedRequests.join('\n  ') : 'none');
console.log('warnings (first 10):', summary.warnings.slice(0, 10).join('\n  ') || 'none');
await browser.close();
