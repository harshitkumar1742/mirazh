// Screenshot harness: the agents' eyes. Usage:
//   node scripts/shots.mjs [shot ...] [--out docs/shots/tmp] [--url http://localhost:5173] [--hud]
// Each shot is a fixed camera + time of day defined in src/debug/shots.ts.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = flag('--out', 'docs/shots/tmp');
const url = flag('--url', 'http://localhost:5173');
const hud = args.includes('--hud');
const shots = args.filter((a, i) => !a.startsWith('--') && !['--out', '--url'].includes(args[i - 1]));
const list = shots.length ? shots : ['mirage', 'mikro', 'tideline', 'seawall', 'dusk', 'chase'];
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL ?? 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

for (const name of list) {
  // retry: other agents' edits trigger Vite reloads mid-capture
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await page.goto(`${url}/?shot=${name}${hud ? '' : '&nohud'}`);
      if (!hud) await page.addStyleTag({ content: '#hud,#ui{display:none!important}' });
      await page.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
      await page.waitForTimeout(2500); // let physics settle, plumes and AO converge
      const st = await page.evaluate(() => window.__game.state());
      const file = path.join(out, `${name}.png`);
      await page.screenshot({ path: file });
      console.log(`${name}: ${file}  fps=${st.fps}  car=(${st.x.toFixed(1)}, ${st.y.toFixed(1)}, ${st.z.toFixed(1)})`);
      break;
    } catch (e) {
      if (attempt === 4) console.log(`${name}: FAILED ${String(e).split('\n')[0]}`);
      else await page.waitForTimeout(3000);
    }
  }
}
if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 20).join('\n'));
await browser.close();
