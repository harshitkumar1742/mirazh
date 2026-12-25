// Full demo-path playthrough from the real menu, no checkpoint skips: a bot driver plays M0 → M1 → M2
// using the road-graph autopilot for steering (window.__sim.autopilot) and real key presses for
// Enter (menu, briefs) and F (take a car). Logs each objective with elapsed time and flags stalls.
//   node scripts/playthrough.mjs [--url http://localhost:5179] [--shots] [--limit 900]
//   Short segments for a busy machine (one browser at a time, under 3 minutes each):
//     scripts/with-browser-lock.sh node scripts/playthrough.mjs --jobs 1 --limit 160            (menu → M0)
//     scripts/with-browser-lock.sh node scripts/playthrough.mjs --from m1 --limit 160           (M1, first part)
//     scripts/with-browser-lock.sh node scripts/playthrough.mjs --from m1 --skip 3 --limit 160  (M1 from its 4th step)
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179');
const shots = args.includes('--shots');
const LIMIT = Number(flag('--limit', 900)); // seconds
const JOBS = Number(flag('--jobs', 0)); // stop after this many completed jobs (0 = the whole demo path)
const SKIP = Number(flag('--skip', 0)); // with --from: jump this many steps in first (checkpoint skip)
fs.mkdirSync('docs/shots/tmp/playthrough', { recursive: true });

const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ev = (f, a) => page.evaluate(f, a);
const sleep = (ms) => page.waitForTimeout(ms);

const from = flag('--from', ''); // e.g. --from m2: start at that job instead of the menu (debug)
await page.goto(url + '/' + (from ? `?mission=${from}&nohud` : '?nointro'));
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 180000 });
await sleep(1500);
await page.keyboard.press('Enter'); // Depart
if (from && SKIP) { await sleep(1500); for (let i = 0; i < SKIP; i++) { await ev(() => window.__sim.skip()); await sleep(700); } }
const t0 = Date.now();
const sim0 = await ev(() => window.__sim.simTime());
const el = () => ((Date.now() - t0) / 1000).toFixed(0);
const simEl = async () => ((await ev(() => window.__sim.simTime())) - sim0).toFixed(0);

let idleSince = 0, loseX = 700, footLast = null, footStuck = 0, footSide = 0;
let last = '', lastChange = Date.now(), shotN = 0, slidePhase = 0, slideT = 0, jumpPhase = 0;
const log = [];
while ((Date.now() - t0) / 1000 < LIMIT) {
  await sleep(400);
  const s = await ev(() => window.__sim.state());
  const v = await ev(() => window.__sim.vehicle());
  if (args.includes('--verbose')) console.log(`  · ${el()}s mode=${s.mode} paused=${s.paused} foot=${s.onFoot} at(${v.x.toFixed(1)},${v.z.toFixed(1)}) sp=${v.speed.toFixed(1)} kind=${v.kind} obj=${s.objective?.title} auto=${JSON.stringify(await ev(() => window.__sim.auto()))} foot=${JSON.stringify(await ev(() => { const f = window.__sim.foot(); return [+f.x.toFixed(1), +f.z.toFixed(1), +(f.camYaw ?? 9).toFixed(2)]; }))} in=${JSON.stringify(v.inp)}`);
  if (s.mode !== 'play') { await page.keyboard.press('Enter'); continue; }
  const key = `${s.missionId}:${s.objective?.title ?? '-'}`;
  if (key !== last) {
    const line = `[${el()}s wall / ${await simEl()}s game] ${key}  heat=${s.heat}`;
    console.log(line); log.push(line);
    last = key; lastChange = Date.now(); slidePhase = 0; jumpPhase = 0;
    if (shots) await page.screenshot({ path: `docs/shots/tmp/playthrough/${String(shotN++).padStart(2, '0')}.png`, timeout: 90000 }).catch(() => console.log('  (screenshot timed out)'));
    await page.keyboard.press('Enter'); // dismiss any brief card
  }
  if (Date.now() - lastChange > 150000) { console.log(`STALL on "${key}" at`, v.x.toFixed(0), v.z.toFixed(0), 'heat', s.heat); break; }
  if (!s.missionId) {
    if (s.jobsDone >= 3 || (from && s.jobsDone >= 1) || (JOBS && s.jobsDone >= JOBS)) { console.log(`[${el()}s] ALL DONE · cash ${s.cash}`); break; }
    if (idleSince === 0) idleSince = Date.now();
    if (Date.now() - idleSince > 12000) { console.log(`[${el()}s] (idle: pressing R to retry)`); await page.keyboard.press('KeyR'); idleSince = 0; }
    // between jobs: idle, unless the Authority is still after us (the next job waits for heat 0)
    if (s.heat > 0) { await ev(([x, z]) => window.__sim.autopilot(x, z, 40), v.z < 70 ? [[-188, 4, 292].reduce((a, b) => (Math.abs(b - v.x) < Math.abs(a - v.x) ? b : a)), 130] : [v.x > 0 ? -700 : 700, 1400]); idleSince = 0; }
    else await ev(() => window.__sim.autopilot(null));
    continue;
  }
  idleSince = 0;
  const o = s.objective;
  const title = o?.title ?? '';
  if (s.heat > 0 && !title.startsWith('Lose') && !title.includes('Take')) {
    // being chased mid-job: keep doing the job (the bot doesn't care), just keep moving
  }
  if (s.onFoot && o) {
    // on foot (M0 starts beside the broken car): turn with A/D, walk with W, E at the car
    const f = await ev(() => window.__sim.foot());
    const dx = o.x - f.x, dz = o.z - f.z, d = Math.hypot(dx, dz);
    if (d < 2.6) { await ev(() => window.__game.drive({ throttle: 0, brake: 0, steer: 0, handbrake: false })); await page.keyboard.press('KeyE'); await sleep(400); await ev(() => window.__game.drive(null)); }
    else {
      // blocked by a lamp post or a tree (solid to a walker): step round it
      const moved = footLast ? Math.hypot(f.x - footLast.x, f.z - footLast.z) : 1;
      footLast = { x: f.x, z: f.z };
      if (moved < 0.15) footStuck++; else footStuck = Math.max(0, footStuck - 1);
      if (footStuck >= 3) { footSide = 5; footStuck = 0; }
      // camera-relative walking (W = away from the camera): project the wanted direction on the camera's axes
      let wx = dx / d, wz = dz / d;
      if (footSide > 0) { footSide--; const c = Math.cos(1.3), sn = Math.sin(1.3); [wx, wz] = [wx * c - wz * sn, wx * sn + wz * c]; }
      const cy = f.camYaw ?? s.heading;
      const iz = wx * Math.cos(cy) - wz * Math.sin(cy), ix = wx * Math.sin(cy) + wz * Math.cos(cy);
      await ev(([th, br, st]) => { window.__sim.autopilot(null); window.__game.drive({ throttle: th, brake: br, steer: st, handbrake: false }); }, [Math.max(0, iz), Math.max(0, -iz), ix]);
    }
  } else if (title.startsWith('Take')) {
    const d = Math.hypot(o.x - v.x, o.z - v.z);
    if (d > 16) await ev(([x, z, d]) => window.__sim.autopilot(x, z, d > 60 ? 20 : Math.max(5, d * 0.3)), [o.x, o.z, d]);
    else if (d > 6.5) {
      // creep up alongside by hand
      const err = Math.atan2(o.z - v.z, o.x - v.x); const yawDir = Math.atan2(-Math.sin(v.yaw), Math.cos(v.yaw));
      let a = err - yawDir; a = Math.atan2(Math.sin(a), Math.cos(a));
      await ev(([st, sp]) => { window.__sim.autopilot(null); window.__game.drive({ throttle: sp < 3 ? 0.35 : 0, brake: sp > 4 ? 0.5 : 0, steer: st, handbrake: false }); }, [Math.max(-1, Math.min(1, a * 2)), Math.abs(v.speed)]);
    }
    else { await ev(() => { window.__sim.autopilot(null); window.__game.drive({ throttle: 0, brake: 0.6, steer: 0, handbrake: false }); }); await sleep(500); await page.keyboard.press('KeyF'); await ev(() => window.__game.drive(null)); }
  } else if (title.startsWith('Slide')) {
    const d = Math.hypot(o.x - v.x, o.z - v.z);
    if (d > 55) slidePhase = 0;
    if (d > 30 && slidePhase === 0) await ev(([x, z]) => window.__sim.autopilot(x, z, 17), [o.x, o.z]);
    else {
      slidePhase = 1;
      await ev(() => window.__sim.autopilot(null));
      slideT = (slideT + 1) % 9;
      if (slideT < 3) await ev(() => window.__game.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false }));
      else if (slideT < 6) await ev(() => window.__game.drive({ throttle: 0.6, brake: 0, steer: 1, handbrake: true }));
      else await ev(() => window.__game.drive({ throttle: 1, brake: 0, steer: -0.3, handbrake: false }));
    }
  } else if (title.startsWith('Lose')) {
    // run for the open salt, far from the city
    if (v.z < 70) { const rx = [-188, 4, 292].reduce((a, b) => (Math.abs(b - v.x) < Math.abs(a - v.x) ? b : a)); await ev(([x]) => window.__sim.autopilot(x, 130, 22), [rx]); }
    else { if (Math.hypot(loseX - v.x, 1400 - v.z) < 80) loseX = -loseX; await ev(([x]) => window.__sim.autopilot(x, 1400, 45), [loseX]); }
  } else if (title.includes('pier')) {
    // to the Corniche at x=150, then hard south onto the pier and flat out
    if (jumpPhase === 0) { await ev(() => window.__sim.autopilot(196, -14, 18)); if (Math.hypot(v.x - 196, v.z + 14) < 14) jumpPhase = 1; }
    else if (jumpPhase === 1) { await ev(() => window.__sim.autopilot(150, -14, 8)); if (Math.hypot(v.x - 150, v.z + 14) < 9) jumpPhase = 2; }
    else { await ev(() => window.__sim.autopilot(null)); const yaw = v.yaw; const err = Math.atan2(Math.sin(-Math.PI / 2 - yaw), Math.cos(-Math.PI / 2 - yaw)); const dx = 150 - v.x; await ev(([st]) => window.__game.drive({ throttle: 1, brake: 0, steer: st, handbrake: false }), [Math.max(-1, Math.min(1, -err * 2 - dx * 0.08))]); }
  } else if (o) {
    await ev(([x, z]) => window.__sim.autopilot(x, z, 22), [o.x, o.z]);
  }
}
console.log('TOTAL', el(), 's wall,', await simEl(), 's game');
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
