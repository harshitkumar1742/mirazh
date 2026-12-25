// Nishita Bridge check: day + night stills, then mission m1 walked with skip and the drop captured.
import { chromium } from 'playwright';
const OUT = process.argv[2] ?? 'docs/shots/tmp';
const url = 'http://localhost:5179';
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const load = async (q) => { await page.goto(`${url}/?${q}`); await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 }); await page.waitForTimeout(4000); };
const views = [['side', -150, 330, 180], ['north', -262, 190, -90], ['claw', -285, 304, -20], ['quarter', -185, 262, -138], ['seawall', -188, 0.8, -90]];
const phase = process.argv[3] ?? 'all';
if (phase === 'all' || phase === 'still') for (const mode of ['day', 'night']) {
  await load(mode === 'day' ? 'nohud&day&t=0.45' : 'nohud');
  for (const [n, x, z, yaw] of views) {
    await page.evaluate(([x, z, yaw]) => window.__game.teleport(x, z < 20 ? 1 : -4, z < 20 ? -8 : z, yaw), [x, z, yaw]);
    await page.waitForTimeout(2200);
    await page.screenshot({ path: `${OUT}/nishita-${mode}-${n}.png` });
  }
}
if (phase === 'all' || phase === 'mission') for (const mode of ['day', 'night']) {
  await load(mode === 'day' ? 'nohud&day&t=0.45' : 'nohud');
  await page.evaluate(() => window.__sim.mission('m1'));
  await page.waitForTimeout(1500);
  const log = [];
  for (let i = 0; i < 4; i++) {
    log.push(await page.evaluate(() => window.__sim.state().objective?.title));
    await page.evaluate(() => window.__sim.skip());
    await page.waitForTimeout(i === 0 ? 2500 : 1300);
    if (i === 0) await page.screenshot({ path: `${OUT}/nishita-${mode}-m1-arrive.png` });
    if (i === 1) await page.screenshot({ path: `${OUT}/nishita-${mode}-m1-claw1.png` });
  }
  // claw 3 skipped: the drop is running
  await page.screenshot({ path: `${OUT}/nishita-${mode}-drop-1.png` });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/nishita-${mode}-drop-2.png` });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/nishita-${mode}-drop-3.png` });
  await page.waitForTimeout(3000);
  log.push(await page.evaluate(() => window.__sim.state().objective?.title));
  await page.evaluate(() => window.__sim.skip()); // lose
  await page.waitForTimeout(1000);
  log.push(await page.evaluate(() => window.__sim.state().objective?.title));
  // drive over the dropped span
  await page.evaluate(() => { window.__game.teleport(-262, -4, 222, -90); });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__game.drive({ throttle: 1, steer: 0, handbrake: false }));
  for (let k = 0; k < 4; k++) { await page.waitForTimeout(2500); const v = await page.evaluate(() => window.__sim.vehicle()); console.log(`  drive ${k}: x ${v.x.toFixed(1)} y ${v.y.toFixed(1)} z ${v.z.toFixed(1)} speed ${v.speed.toFixed(1)}`); if (k === 1 || k === 2) await page.screenshot({ path: `${OUT}/nishita-${mode}-span-${k}.png` }); }
  await page.evaluate(() => window.__game.drive({ throttle: 0, steer: 0, handbrake: false }));
  console.log(mode, log.join(' | '));
}
if (phase === 'ram') {
  await load('nohud&day&t=0.45');
  await page.evaluate(() => window.__sim.mission('m1'));
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__sim.skip()); await page.waitForTimeout(1500);
  console.log('before:', await page.evaluate(() => window.__sim.state().objective?.title));
  await page.evaluate(() => { window.__game.teleport(-282, -6, 262, -90); });
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__game.drive({ throttle: 1, steer: 0, handbrake: false }));
  for (let k = 0; k < 8; k++) { await page.waitForTimeout(700); const v = await page.evaluate(() => window.__sim.vehicle()); const o = await page.evaluate(() => window.__sim.state().objective?.title); console.log(`  z ${v.z.toFixed(1)} speed ${v.speed.toFixed(1)} · ${o}`); if (k === 5) await page.screenshot({ path: `${OUT}/nishita-ram.png` }); }
  await page.evaluate(() => window.__game.drive(null));
}
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
