// Gameplay screenshots: scripted scenarios for traffic, vehicles, pursuit, missions.
//   node scripts/play-shots.mjs [scenario ...] [--url http://localhost:5179] [--hud]
// Scenarios: traffic, lineup, pursuit, procession, pier, m0, swap
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179');
const hud = args.includes('--hud');
const list = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--url');
const out = 'docs/shots/tmp';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ev = (f, a) => page.evaluate(f, a);
const sleep = (ms) => page.waitForTimeout(ms);
const snap = async (name) => { await page.screenshot({ path: `${out}/${name}.png` }); const s = await ev(() => ({ g: window.__game.state(), s: window.__sim.state() })); console.log(name, `fps=${s.g.fps}`, `pos=(${s.g.x.toFixed(0)},${s.g.y.toFixed(1)},${s.g.z.toFixed(0)})`, `heat=${s.s.heat}/${s.s.heatPhase}`, `obj=${s.s.objective?.title ?? '-'}`, `note=${s.s.paceNote ?? '-'}`); };
const drive = (o) => ev((o) => window.__game.drive(o), o);

async function boot(q = '') {
  await page.goto(`${url}/?nohud&t=0.5${q}`);
  if (!hud) await page.addStyleTag({ content: '#hud{display:none!important}' });
  await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
  await sleep(600);
}

const S = {
  async traffic() {
    await boot();
    await ev(() => window.__game.teleport(4, 0.6, -330, -90));
    await sleep(4000);
    await drive({ throttle: 0.6, brake: 0, steer: 0, handbrake: false });
    await sleep(2500);
    await snap('traffic');
    console.log(JSON.stringify(await ev(() => window.__sim.traffic().slice(0, 30))));
  },
  async lineup() {
    await boot();
    await ev(() => { window.__game.setTime(0.5); window.__game.freeze(true); });
    // park one of each kind on the Corniche and look at them from the kerb
    await page.evaluate(() => window.__sim.lineup());
    await sleep(1500);
    await snap('lineup');
  },
  async pursuit() {
    await boot();
    await ev(() => { window.__game.teleport(4, 0.6, -500, -90); window.__sim.heat(2); });
    await drive({ throttle: 0.7, brake: 0, steer: 0, handbrake: false });
    await sleep(9000);
    await snap('pursuit-1');
    console.log(JSON.stringify(await ev(() => window.__sim.patrols())));
    await drive({ throttle: 0, brake: 1, steer: 0, handbrake: false });
    await sleep(3000);
    await snap('pursuit-2');
    console.log(JSON.stringify(await ev(() => window.__sim.patrols())));
  },
  async procession() {
    await boot('&mission=m2');
    await sleep(2000);
    await drive({ throttle: 0.8, brake: 0, steer: 0, handbrake: false });
    await sleep(3500);
    await drive({ throttle: 0, brake: 1, steer: 0, handbrake: false });
    await sleep(1500);
    await snap('procession');
    console.log(JSON.stringify(await ev(() => window.__sim.traffic().filter((c) => c.tag))));
  },
  async pier() {
    await boot('&mission=m2');
    await sleep(1500);
    for (let i = 0; i < 3; i++) { await ev(() => window.__sim.skip()); await sleep(800); }
    await snap('pier-0');
    await ev(() => window.__sim.skip());
    await drive({ throttle: 1, brake: 0, steer: 0, handbrake: false });
    await sleep(700);
    await snap('pier-1');
    await sleep(900);
    await snap('pier-2');
    await sleep(2500);
    await snap('pier-3');
  },
  async m0() {
    await boot('&mission=m0');
    await sleep(2500);
    await snap('m0-start');
    await drive({ throttle: 0.5, brake: 0, steer: 0, handbrake: false });
    await sleep(2600);
    await drive({ throttle: 0, brake: 1, steer: 0, handbrake: false });
    await sleep(1500);
    await snap('m0-alongside');
    await page.keyboard.press('KeyF');
    await sleep(1200);
    await snap('m0-swapped');
  },
};

for (const n of list.length ? list : Object.keys(S)) {
  try { await S[n](); } catch (e) { console.log(n, 'ERROR', e.message); }
}
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 20).join('\n'));
await browser.close();
