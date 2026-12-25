// Wedge test: drive into street furniture and other small world colliders at 20 and 50 km/h.
// Pass = never stuck (< 1 m/s with throttle held) for > 1.5 s, never launched (rise > 1.2 m or tipped).
//   scripts/with-browser-lock.sh node scripts/wedge-test.mjs [--url http://localhost:5179] [--kinds pole,bench] [--per 3]
// (run it in two halves, --kinds pole,bench and --kinds low,pillar, to keep each browser run under 3 minutes)
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : 'http://localhost:5179';
const only = args.includes('--kinds') ? args[args.indexOf('--kinds') + 1].split(',') : null;
const PER = args.includes('--per') ? Number(args[args.indexOf('--per') + 1]) : 3;
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
const results = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ev = (f, a) => page.evaluate(f, a);
await page.goto(url + '/?nohud&t=0.5&free');
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 180000 });
await page.waitForTimeout(1200);
const hardStop = setTimeout(async () => { console.log('TIMEOUT: closing'); for (const r of results) console.log(JSON.stringify(r)); await browser.close(); process.exit(2); }, 175000);

// collect candidates from a few areas and classify by size
const areas = [[0, -2, 120], [-200, 5, 140], [180, 0, 120], [-150, 40, 120], [100, 40, 120], [4, -200, 120]];
const seen = new Set(), cands = { pole: [], bench: [], low: [], pillar: [] };
for (const [x, z, r] of areas) {
  for (const c of await ev(([x, z, r]) => window.__sim.staticNear(x, z, r), [x, z, r])) {
    const key = `${c.x.toFixed(1)},${c.z.toFixed(1)}`;
    if (seen.has(key)) continue; seen.add(key);
    const wide = Math.max(c.hx, c.hz), narrow = Math.min(c.hx, c.hz);
    const kind = wide < 0.25 && c.hy > 1 ? 'pole' : c.hy < 0.4 && wide < 2.6 ? 'low' : c.hy < 0.8 && wide < 1.4 ? 'bench' : wide < 1.8 && narrow > 0.25 && c.hy > 1.5 && c.hy < 20 ? 'pillar' : null;
    if (kind && (!only || only.includes(kind)) && cands[kind].length < PER) cands[kind].push(c);
  }
}
console.log('candidates', Object.fromEntries(Object.entries(cands).map(([k, v]) => [k, v.length])));

for (const [kind, list] of Object.entries(cands)) {
  for (const c of list) {
    for (const kmh of [20, 50]) {
      const run = kmh === 20 ? 16 : 30;
      // find a clear approach direction
      let start = null;
      for (let k = 0; k < 8 && !start; k++) {
        const a = (k / 8) * Math.PI * 2, sx = c.x + Math.cos(a) * run, sz = c.z + Math.sin(a) * run;
        const gy = c.y - c.hy + 1.0;
        const hit = await ev(([ax, az, bx, bz, y]) => window.__sim.rayClear(ax, az, bx, bz, y), [sx, sz, c.x, c.z, gy]);
        if (hit === null || hit > run - Math.max(c.hx, c.hz) - 1.5) start = { x: sx, z: sz, y: gy + 0.4 };
      }
      if (!start) { results.push({ kind, at: [c.x.toFixed(0), c.z.toFixed(0)], kmh, res: 'no clear approach' }); continue; }
      const yawDeg = (Math.atan2(-(c.z - start.z), c.x - start.x) * 180) / Math.PI;
      await ev(([x, y, z, yd]) => { window.__sim.spawn('sedan'); window.__game.teleport(x, y, z, yd); }, [start.x, start.y, start.z, yawDeg]);
      await page.waitForTimeout(500);
      const r = await ev(async ([kmh]) => {
        const S = window.__sim, target = kmh / 3.6, out = { stuckMax: 0, rise: 0, minUp: 1, minSp: 99, passed: false };
        const y0 = S.vehicle().y, t0 = S.simTime(); let stuckSince = null;
        const startV = S.vehicle();
        while (S.simTime() - t0 < 4.5) {
          const v = S.vehicle(), sp = Math.hypot(v.vx, v.vz);
          window.__game.drive({ throttle: sp < target ? 1 : 0.15, brake: 0, steer: 0, handbrake: false });
          const t = S.simTime() - t0;
          if (t > 1.2) { if (sp < 1) { stuckSince ??= t; out.stuckMax = Math.max(out.stuckMax, t - stuckSince); } else stuckSince = null; out.minSp = Math.min(out.minSp, sp); }
          out.rise = Math.max(out.rise, v.y - y0); out.minUp = Math.min(out.minUp, v.upY);
          if (Math.hypot(v.x - startV.x, v.z - startV.z) > 0) out.dist = Math.hypot(v.x - startV.x, v.z - startV.z);
          await new Promise((res) => setTimeout(res, 30));
        }
        window.__game.drive(null);
        return out;
      }, [kmh]);
      const ok = r.stuckMax <= 1.5 && r.rise < 1.2 && r.minUp > 0.5;
      results.push({ kind, at: [c.x.toFixed(0), c.z.toFixed(0)], size: [c.hx.toFixed(2), c.hy.toFixed(2), c.hz.toFixed(2)], sensor: c.sensor, kmh, stuck: r.stuckMax.toFixed(2), rise: r.rise.toFixed(2), minUp: r.minUp.toFixed(2), dist: (r.dist ?? 0).toFixed(0), res: ok ? 'ok' : 'FAIL' });
    }
  }
}
for (const r of results) console.log(JSON.stringify(r));
console.log(results.some((r) => r.res === 'FAIL') ? 'FAIL' : 'PASS');
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 5).join('\n'));
clearTimeout(hardStop);
await browser.close();
