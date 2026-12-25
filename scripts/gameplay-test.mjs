// Gameplay round-2 checks, one short browser run per topic (keep each under ~2.5 min):
//   scripts/with-browser-lock.sh node scripts/gameplay-test.mjs <marks|activities|m4|heat|peds|juice> [--url http://localhost:5179]
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const what = args[0] ?? 'marks';
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : 'http://localhost:5179';
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 400)));
const ev = (f, a) => page.evaluate(f, a);
const sleep = (ms) => page.waitForTimeout(ms);
const hardStop = setTimeout(async () => { console.log('TIMEOUT: closing'); await browser.close(); process.exit(2); }, 170000);
const shot = async (n) => { if (args.includes('--shots')) await page.screenshot({ path: `docs/shots/tmp/gp-${what}-${n}.png`, timeout: 60000 }).catch(() => {}); };
try {
  await page.goto(url + '/?nohud&t=0.5&free');
  await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
  await sleep(1200);
  // log toasts and gameplay events
  await ev(() => { window.__log = []; });
  const S = () => ev(() => window.__sim.state());
  const V = () => ev(() => window.__sim.vehicle());

  if (what === 'marks') {
    const marks = await ev(() => window.__sim.marks());
    for (const m of marks) console.log(JSON.stringify(m));
    // collect each by putting the car on it
    for (const m of marks) {
      await ev(([x, y, z]) => window.__game.teleport(x + 1.2, y + 0.9, z, 0), [m.x, m.id === 'kicker' ? m.y - 1 : m.y, m.z]);
      await sleep(350);
    }
    const s = await S();
    console.log('seaMarks', JSON.stringify(s.seaMarks), 'cash', s.cash);
    console.log('unfound', (await ev(() => window.__sim.marks())).filter((m) => !m.found).map((m) => m.id).join(',') || 'none');
    console.log(s.seaMarks.found === s.seaMarks.total ? 'PASS' : 'FAIL');
    await shot('end');
  }

  if (what === 'activities') {
    const a = await ev(() => window.__sim.activities());
    // Salt Mile: put the car just before each gate, rolling toward it
    const c = a.course;
    for (let i = 0; i < c.length; i++) {
      const [x, z] = c[i], [px, pz] = c[Math.max(0, i - 1)];
      const dx = x - px || 0.01, dz = z - pz || 1, dl = Math.hypot(dx, dz);
      const yaw = (Math.atan2(-dz, dx) * 180) / Math.PI;
      await ev(([x, z, yaw]) => { window.__game.teleport(x, -6.5, z, yaw); window.__game.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false }); }, [x - (dx / dl) * 13, z - (dz / dl) * 13, yaw]);
      await sleep(2600);
      const s = await S();
      console.log(`gate ${i}`, JSON.stringify(s.activity), s.objective?.title, 'timer', s.missionTimer?.toFixed(0));
      if (i === 1) await shot('trial');
    }
    let s = await S();
    console.log('trial end: records', JSON.stringify(s.records), 'cash', s.cash, 'activity', s.activity);
    const trialOk = s.records && s.records['salt-mile'] > 0;
    // Ferry tickets: stop by the office post
    await ev(([x, z]) => { window.__game.drive({ throttle: 0, brake: 0, steer: 0, handbrake: true }); window.__game.teleport(x, 0.8, z - 4, 0); }, [a.office.x, a.office.z]);
    await sleep(6000);
    s = await S();
    console.log('courier start', JSON.stringify(s.activity), s.objective?.title, s.objective?.hint, 'timer', s.missionTimer?.toFixed(0), 'wp', s.objective?.wx, s.objective?.wz, 'note', s.paceNote);
    await shot('courier');
    for (let i = 0; i < 5; i++) {
      const o = (await S()).objective;
      if (!o) break;
      await ev(([x, z]) => window.__game.teleport(x + 3, 0.8, z + 3, 0), [o.x, o.z]);
      await sleep(900);
      s = await S();
      console.log(`drop ${i + 1}`, JSON.stringify(s.activity), s.objective?.hint, 'timer', s.missionTimer?.toFixed(0), 'cash', s.cash);
    }
    s = await S();
    console.log('courier end: records', JSON.stringify(s.records), 'activity', s.activity);
    console.log(trialOk && s.records['ferry-tickets'] > 0 ? 'PASS' : 'FAIL');
  }

  if (what === 'm4') {
    await ev(() => window.__sim.mission('m4'));
    await sleep(1500);
    let s = await S();
    console.log('start', s.missionId, s.objective?.title, 'onFoot', s.onFoot, 'tod', s.tod.toFixed(2));
    await ev(() => window.__sim.skip()); await sleep(400); // talk
    s = await S(); console.log('after talk', s.objective?.title);
    await ev(() => window.__game.teleport(292, 0.8, -6, -90));
    const t0 = Date.now();
    let last = '';
    while (Date.now() - t0 < 135000) {
      s = await S(); const v = await V(); const q = await ev(() => window.__sim.quarry());
      const title = s.objective?.title ?? '-';
      if (title !== last) { console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s.missionId}:${title} heat=${s.heat} timer=${s.missionTimer?.toFixed(0) ?? '-'} quarry=${JSON.stringify(q)}`); last = title; await shot(title.replace(/\W+/g, '-')); }
      if (!s.missionId) break;
      if (title.startsWith('East ramp')) await ev(() => window.__sim.autopilot(292, 110, 24));
      else if (title.startsWith('Stop the van')) {
        // aim a little ahead of it
        if (q.active) await ev(([x, z]) => window.__sim.autopilot(x, z, 45), [q.x + q.vx * 1.2, q.z + q.vz * 1.2]); // aim through it, not at it
      } else if (title.startsWith('Take')) {
        const d = Math.hypot(s.objective.x - v.x, s.objective.z - v.z);
        if (d > 18) await ev(([x, z, d]) => window.__sim.autopilot(x, z, Math.max(5, Math.min(20, d * 0.3))), [s.objective.x, s.objective.z, d]);
        else if (d > 6.5) {
          // creep up alongside by hand
          const err = Math.atan2(s.objective.z - v.z, s.objective.x - v.x), yawDir = Math.atan2(-Math.sin(v.yaw), Math.cos(v.yaw));
          let a = err - yawDir; a = Math.atan2(Math.sin(a), Math.cos(a));
          await ev(([st, sp]) => { window.__sim.autopilot(null); window.__game.drive({ throttle: sp < 3 ? 0.4 : 0, brake: 0, steer: st, handbrake: false }); }, [Math.max(-1, Math.min(1, a * 2)), Math.abs(v.speed)]);
        } else { await ev(() => { window.__sim.autopilot(null); window.__game.drive({ throttle: 0, brake: 0, steer: 0, handbrake: true }); }); await sleep(600); await page.keyboard.press('KeyF'); await sleep(300); await ev(() => window.__game.drive(null)); }
      } else if (title.startsWith('Lens')) {
        // the bot is not the test of the drive home: check the step, then jump near the plaza
        if (v.z > 40) { console.log('  van in hand: kind', v.kind, 'heat', s.heat, 'timer', s.missionTimer?.toFixed(0)); await ev(() => window.__game.teleport(196, 0.9, -120, 90)); }
        else await ev(([x, z]) => window.__sim.autopilot(x, z, 14), [s.objective.x, s.objective.z]);
      }
      await sleep(400);
    }
    s = await S();
    const q = await ev(() => window.__sim.quarry());
    console.log('end', s.missionId, s.objective?.title, 'jobs', s.jobsDone, 'cash', s.cash, 'tod', s.tod.toFixed(2), 'quarry', JSON.stringify(q));
    console.log(s.jobsDone >= 1 ? 'PASS' : 'INCOMPLETE');
  }

  if (what === 'heat') {
    // a long avenue run at heat 3: do roadblocks appear, does damage register, does a car swap unseen help
    await ev(() => { window.__game.teleport(4, 0.8, -680, -90); window.__sim.heat(3); });
    const t0 = Date.now(); let maxBlocks = 0, seenBlock = null, minHealth = 1;
    while (Date.now() - t0 < 40000) {
      const s = await S(); const v = await V();
      maxBlocks = Math.max(maxBlocks, s.roadblocks?.length ?? 0);
      if (s.roadblocks?.length && !seenBlock) { seenBlock = { at: s.roadblocks, player: [v.x.toFixed(0), v.z.toFixed(0)], t: ((Date.now() - t0) / 1000).toFixed(0) }; await shot('block'); }
      minHealth = Math.min(minHealth, s.carHealth ?? 1);
      await ev(() => window.__sim.autopilot(4, -30, 20));
      if (v.z > -60 && s.heat < 3) { await ev(() => window.__game.teleport(4, 0.8, -680, -90)); await ev(() => window.__sim.heat(3)); }
      await sleep(500);
    }
    const s = await S();
    console.log('heat', s.heat, s.heatPhase, 'pursuers', s.pursuers, 'maxBlocks', maxBlocks, 'first', JSON.stringify(seenBlock), 'minHealth', minHealth.toFixed(2));
    console.log('units', JSON.stringify((await ev(() => window.__sim.patrols())).units.map((u) => [u.st, u.x, u.z])));
    // stalemate check: stop dead with heat on; impound must come
    if ((await S()).heat === 0) { await ev(() => window.__sim.heat(2)); await sleep(1000); }
    await ev(() => { window.__sim.autopilot(null); window.__game.drive({ throttle: 0, brake: 0, steer: 0, handbrake: true }); });
    console.log('stopped at', JSON.stringify(await V()).slice(0, 60), 'units', JSON.stringify((await ev(() => window.__sim.patrols())).units.map((u) => [u.st, u.sees, u.x, u.z])));
    const t1 = Date.now(); let imp = null;
    let phases = '';
    while (Date.now() - t1 < 70000) { const s2 = await S(); if (!phases.endsWith(s2.heatPhase[0])) phases += s2.heatPhase[0]; if (s2.heat === 0) { imp = (Date.now() - t1) / 1000; break; } await sleep(500); }
    console.log('phases', phases, 'final units', JSON.stringify((await ev(() => window.__sim.patrols())).units.map((u) => [u.st, u.sees, u.x, u.z])));
    console.log('stopped with heat: cleared/impounded after', imp, 's');
    console.log(maxBlocks >= 2 && imp != null ? 'PASS' : 'FAIL');
  }

  if (what === 'peds') {
    const total = (await ev(() => window.__sim.peds())).total;
    console.log('pedestrians', total);
    // drive up a pavement line where the walkers are: x = road + 9.6
    let near = [];
    for (const rx of [4, 100, -92, 196]) {
      await ev(([x]) => window.__game.teleport(x, 0.8, -660, -90), [rx + 9.8]);
      await sleep(400);
      await ev(() => window.__game.drive({ throttle: 0.7, brake: 0, steer: 0, handbrake: false }));
      for (let i = 0; i < 16; i++) { await sleep(500); const p = await ev(() => window.__sim.peds()); near = p.near; if (i === 6) await shot('run' + rx); if (p.knocked + p.scared > 6) break; }
      const p = await ev(() => window.__sim.peds()); const v = await V();
      console.log(`pavement x=${rx + 9.8}: knocked ${p.knocked} scared ${p.scared} · car at z=${v.z.toFixed(0)} · near states ${JSON.stringify(p.near.map((n) => n.state))}`);
    }
    const p = await ev(() => window.__sim.peds()); const s = await S();
    console.log('total knocked', p.knocked, 'scared', p.scared, 'heat', s.heat);
    console.log(p.knocked + p.scared > 0 ? 'PASS' : 'FAIL');
  }

  if (what === 'juice') {
    // a long slide on the salt, then a damaged car
    await ev(() => window.__game.teleport(0, -4, 900, -90));
    await sleep(600);
    await ev(() => window.__game.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false })); await sleep(5000);
    let peak = 0;
    for (let k = 0; k < 3; k++) {
      await ev(() => window.__game.drive({ throttle: 1, brake: 0, steer: 1, handbrake: true }));
      for (let i = 0; i < 8; i++) { await sleep(250); const s = await S(); peak = Math.max(peak, s.drift?.score ?? 0); }
      await ev(() => window.__game.drive({ throttle: 1, brake: 0, steer: 0, handbrake: false })); await sleep(2500);
    }
    let s = await S();
    console.log('drift peak', peak, 'cash', s.cash);
    await ev(() => window.__sim.health(0.2)); await sleep(1500);
    s = await S(); const v = await V();
    console.log('health', s.carHealth, 'kmh after limp', (v.speed * 3.6).toFixed(0));
    console.log(peak > 0 && s.cash > 0 ? 'PASS' : 'FAIL');
  }
} catch (e) { console.log('TEST ERROR', String(e).slice(0, 500)); }
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 6).join('\n'));
clearTimeout(hardStop);
await browser.close();
