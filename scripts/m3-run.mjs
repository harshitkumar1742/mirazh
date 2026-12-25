// M3 "The Last Catch" scripted run: park by Anzor, get out (E), walk to him, speak (E advances lines),
// walk back, get in (E), he walks over and boards, drive him out to the Vera, stop, he gets out.
//   node scripts/m3-run.mjs [--url http://localhost:5179] [--shots]
import { chromium } from 'playwright';
import fs from 'node:fs';
const args = process.argv.slice(2);
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : 'http://localhost:5179';
const shots = args.includes('--shots');
fs.mkdirSync('docs/shots/tmp/m3', { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 300)));
const ev = (f, a) => page.evaluate(f, a);
const sleep = (ms) => page.waitForTimeout(ms);
let n = 0;
/** walk her to a point (camera-relative WASD) */
async function walkTo(x, z, stopAt = 1.2, maxMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const r = await ev(() => ({ f: window.__sim.foot(), h: window.__sim.state().heading }));
    const dx = x - r.f.x, dz = z - r.f.z, d = Math.hypot(dx, dz);
    if (d < stopAt) break;
    // camera-relative walking: W = away from the camera
    const cy = r.f.camYaw ?? r.h, wx = dx / d, wz = dz / d;
    const iz = wx * Math.cos(cy) - wz * Math.sin(cy), ix = wx * Math.sin(cy) + wz * Math.cos(cy);
    await ev(([th, br, st]) => window.__game.drive({ throttle: th, brake: br, steer: st, handbrake: false }), [Math.max(0, iz), Math.max(0, -iz), ix]);
    await sleep(120);
  }
  await ev(() => window.__game.drive({ throttle: 0, brake: 0, steer: 0, handbrake: false }));
}
const snap = async (name) => { if (shots) await page.screenshot({ path: `docs/shots/tmp/m3/${String(n++).padStart(2, '0')}-${name}.png`, timeout: 90000 }).catch(() => {}); };
const S = () => ev(() => ({ s: window.__sim.state(), f: window.__sim.foot(), v: window.__sim.vehicle() }));
const log = async (tag) => { const r = await S(); console.log(`[${tag}] mission=${r.s.missionId} obj=${r.s.objective?.title} foot=${r.f.active} at(${r.f.x.toFixed(1)},${r.f.z.toFixed(1)}) speak=${r.f.speak?.name ?? '-'} talk=${r.f.talk} passenger=${r.f.passenger} car(${r.v.x.toFixed(0)},${r.v.z.toFixed(0)}) heat=${r.s.heat}`); return r; };

await page.goto(url + '/?nohud&t=0.5&free');
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 180000 });
await sleep(1000);
await ev(() => window.__sim.markDone('m1')); // M3 opens after Tide Tables
await ev(() => window.__game.teleport(-72, 0.8, -5.2, 180)); // on the promenade, facing west, Anzor to the south
await sleep(1500);
await log('parked'); await snap('parked');
await page.keyboard.press('KeyE'); await sleep(800);
await log('out');
// walk to Old Anzor (he stands on the wall at about (-76, 4.75))
const npcs = (await ev(() => window.__sim.state())).npcs ?? [];
const anz = npcs.find((q) => q.id === 'anzor') ?? { x: -76, z: 4.75 };
console.log('npcs', JSON.stringify(npcs.map((q) => [q.id, q.x.toFixed(1), q.z.toFixed(1)])));
await walkTo(anz.x, anz.z - 2.0, 1.0);
await log('near'); await snap('near-anzor');
await page.keyboard.press('KeyE'); await sleep(700);
await log('speaking'); await snap('speaking');
for (let i = 0; i < 6; i++) { const r = await S(); if (!r.f.talk) break; await page.keyboard.press('KeyE'); await sleep(500); }
await log('talked');
// back to the car (north) and in
// walk back to the car
{ const r = await S(); await walkTo(r.v.x, r.v.z, 3.0); }
await page.keyboard.press('KeyE'); await sleep(800);
await ev(() => window.__game.drive(null));
await log('in car');
for (let i = 0; i < 40; i++) { await sleep(500); const r = await S(); if (r.f.passenger) break; if (i === 6) await snap('boarding'); }
await log('boarded'); await snap('boarded');
// drive him out to the Vera
const t0 = Date.now();
for (let i = 0; i < 140; i++) {
  const r = await S();
  if (r.s.objective?.title?.startsWith('Stop by')) break;
  // down the ramp at x=4, then across the open salt (keeps the bot clear of the wreck by the Old Port wall)
  const wp = r.v.z < 100 ? [4, 130] : r.v.x > -400 ? [-420, 380] : [-867, 579];
  await ev(([x, z]) => window.__sim.autopilot(x, z, 30), wp);
  if (i === 25) await snap('driving');
  await sleep(500);
}
await log('arrived');
await ev(() => window.__sim.autopilot(null));
await ev(() => window.__game.drive({ throttle: 0, brake: 1, steer: 0, handbrake: false }));
for (let i = 0; i < 40; i++) { await sleep(500); const r = await S(); if (!r.s.missionId) break; if (i === 4) await snap('walking-to-hull'); }
await sleep(2500);
await log('done'); await snap('done');
console.log(`drive ${(Date.now() - t0) / 1000}s · cash ${(await S()).s.cash}`);
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
