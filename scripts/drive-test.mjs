// Driving-feel test bench: tune with numbers, not guesses.
//   node scripts/drive-test.mjs [kind] [--url http://localhost:5173] [--shots]
// Runs: launch (0-100, top speed), braking 100-0, steady corner, handbrake slide + catch,
// ramp descent onto the Floor, kerb/bump stability. Logs the metrics and flags failures.
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5173');
const kind = args.find((a) => !a.startsWith('--') && !['--url', '--fps'].includes(args[args.indexOf(a) - 1])) ?? 'sedan';
const shots = args.includes('--shots');
const fpsCap = Number(flag('--fps', 0)); // e.g. --fps 30: emulate a slow machine (rAF every 33 ms)
fs.mkdirSync('docs/shots/tmp', { recursive: true });

const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
if (fpsCap) await page.addInitScript((f) => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 1000 / f); }, fpsCap);
await page.goto(`${url}/?nohud&t=0.5`);
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
await page.waitForTimeout(800);

const V = () => page.evaluate(() => window.__sim.vehicle());
const drive = (o) => page.evaluate((o) => window.__game.drive(o), o);
const tp = (x, y, z, yaw) => page.evaluate(([x, y, z, yaw]) => { window.__sim.spawn(window.__sim.vehicle().kind); window.__game.teleport(x, y, z, yaw); }, [x, y, z, yaw]);
const sleep = (ms) => page.waitForTimeout(ms);
await page.evaluate((k) => window.__sim.spawn(k), kind);
const out = {};
const fail = [];

const dyaw = (arr) => { let t = 0; for (let i = 1; i < arr.length; i++) { let d = arr[i].yaw - arr[i - 1].yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); t += d; } return (t * 180 / Math.PI).toFixed(0); };
// sample loop: returns array of vehicle states every `dt` ms for `ms`
async function sample(ms, dt = 50, cb) {
  // time is physics time (fixed 60 Hz steps), so results don't depend on the machine's frame rate
  const res = [];
  const t0 = Date.now();
  const s0 = await page.evaluate(() => window.__sim.simTime());
  // bounded by PHYSICS time only (wall cap ×8 as a safety net): on a loaded machine the sim runs slower than the
  // clock, and a wall-time bound used to cut the handbrake hold short on one build and not the other
  while (Date.now() - t0 < ms * 8) {
    const v = await V();
    v.t = (await page.evaluate(() => window.__sim.simTime())) - s0;
    if (v.t * 1000 > ms) break;
    res.push(v);
    if (cb && (await cb(v))) break;
    await sleep(dt);
  }
  return res;
}

// 1. launch on the Floor, heading south (+z), yaw -90
await tp(-300, -5, 300, -90); await sleep(1200);
await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
let t100 = null;
const launch = await sample(14000, 50, (v) => { if (t100 == null && v.speed * 3.6 >= 100) t100 = v.t; return false; });
out.t0_100 = t100;
out.topKmh = Math.max(...launch.map((v) => v.speed * 3.6)).toFixed(1);
out.minUpYLaunch = Math.min(...launch.map((v) => v.upY)).toFixed(3);
if (['sedan', 'patrol'].includes(kind) && (!t100 || t100 > 4.6)) fail.push(`0-100 ${t100}`);

// 2. braking from ~100
await tp(-300, -5, 300, -90); await sleep(800);
await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
await sample(9000, 50, (v) => v.speed * 3.6 >= 100);
await drive({ throttle: 0, brake: 1, steer: 0, handbrake: false });
const br = await sample(5000, 30, (v) => v.speed < 0.5);
out.brake100_0 = br[br.length - 1].t.toFixed(2);

// 3. steady corner at ~80 km/h, full lock for 3 s
await tp(-300, -5, 300, -90); await sleep(800);
await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
await sample(9000, 50, (v) => v.speed * 3.6 >= 80);
await drive({ throttle: 0.6, brake: 0, steer: 1, handbrake: false });
const corner = await sample(3000, 50);
out.cornerYawDeg = dyaw(corner);
out.cornerEndKmh = (corner[corner.length - 1].speed * 3.6).toFixed(0);
out.cornerMaxSlip = Math.max(...corner.map((v) => v.slip)).toFixed(2);
out.cornerMinUpY = Math.min(...corner.map((v) => v.upY)).toFixed(3);
if (Math.min(...corner.map((v) => v.upY)) < 0.8) fail.push('rolls in corner');

// 4. handbrake slide at ~70: steer+hb 0.8 s, release, countersteer-free catch, measure recovery
await tp(-300, -5, 300, -90); await sleep(800);
// The run-up, the hold and the release are timed INSIDE the page against physics time. Timed from Node, every round
// trip (slower on a busy machine or a heavier page) let the car run on past 70 km/h before the handbrake and stretched
// the 0.8 s hold: the same car measured 27° on one build and 76° on another (22 Dec: traced in-page, they are identical).
const { hb, rec } = await page.evaluate(async () => {
  const S = window.__sim, G = window.__game, hb = [], rec = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  G.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
  const w0 = performance.now();
  while (S.vehicle().speed * 3.6 < 70 && performance.now() - w0 < 60000) await wait(8);
  const t0 = S.simTime();
  G.drive({ throttle: 0.3, brake: 0, steer: 1, handbrake: true });
  let released = false, tr = 0;
  for (;;) {
    const t = S.simTime() - t0;
    if (!released && t >= 0.8) { released = true; tr = S.simTime(); G.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false }); }
    const v = S.vehicle();
    if (!released) { v.t = t; hb.push(v); } else { v.t = S.simTime() - tr; rec.push(v); if (v.t > 2.5) break; }
    await wait(15);
  }
  return { hb, rec };
});
out.hbEntryKmh = (hb[0].speed * 3.6).toFixed(0);
out.hbMaxSlideDeg = Math.max(...hb.concat(rec).map((v) => Math.abs(Math.atan2(v.lat, Math.abs(v.speed)) * 180 / Math.PI))).toFixed(0);
out.hbYawDeg = dyaw(hb);
out.hbPostYawDeg = dyaw(rec);
out.hbSpeedLoss = ((1 - rec[0].speed / hb[0].speed) * 100).toFixed(0) + '%';
const caught = rec.findIndex((v) => Math.abs(v.lat) < 1.2 && v.t > 0.1);
out.hbCatchS = caught >= 0 ? rec[caught].t.toFixed(2) : 'never';
out.hbMinUpY = Math.min(...hb.concat(rec).map((v) => v.upY)).toFixed(3);
if (caught < 0) fail.push('slide never caught');

// 5. ramp descent: from the Corniche at speed down the x=4 ramp onto the Floor
await tp(4, 0.6, -60, -90); await sleep(800);
await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
const ramp = await sample(6500, 40);
out.rampMinUpY = Math.min(...ramp.map((v) => v.upY)).toFixed(3);
out.rampEnd = `x=${ramp[ramp.length - 1].x.toFixed(0)} z=${ramp[ramp.length - 1].z.toFixed(0)} y=${ramp[ramp.length - 1].y.toFixed(1)} kmh=${(ramp[ramp.length - 1].speed * 3.6).toFixed(0)}`;
out.rampMaxAir = Math.max(...ramp.map((v) => (v.grounded < 2 ? 1 : 0))) ? 'airborne' : 'grounded';
if (Math.min(...ramp.map((v) => v.upY)) < 0.7) fail.push('unstable on ramp');
if (shots) await page.screenshot({ path: 'docs/shots/tmp/drive-ramp.png' });

// 6. weave at 100 on the Floor (slalom), check no flips
await tp(-300, -5, 300, -90); await sleep(800);
await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
await sample(9000, 50, (v) => v.speed * 3.6 >= 110);
const weave = [];
for (let i = 0; i < 6; i++) { await drive({ throttle: 1, brake: 0, steer: i % 2 ? -1 : 1, handbrake: false }); weave.push(...(await sample(600, 50))); }
out.weaveMinUpY = Math.min(...weave.map((v) => v.upY)).toFixed(3);
out.weaveEndKmh = (weave[weave.length - 1].speed * 3.6).toFixed(0);
if (Math.min(...weave.map((v) => v.upY)) < 0.75) fail.push('weave roll');

// 7. city: drive into a kerb/junction at 60 then reset
await tp(4, 0.6, -300, 0); await sleep(800);
await drive({ throttle: 1, brake: 0, steer: 0.25, handbrake: false });
const kerb = await sample(4000, 50);
out.kerbMinUpY = Math.min(...kerb.map((v) => v.upY)).toFixed(3);
await drive(null);
await page.evaluate(() => window.__game.teleport(4, 0.6, -300, 0));

console.log(`[drive-test ${kind}${fpsCap ? ' @' + fpsCap + 'fps' : ''}]`, JSON.stringify(out, null, 1));
console.log(fail.length ? 'FAIL: ' + fail.join(', ') : 'PASS');
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
