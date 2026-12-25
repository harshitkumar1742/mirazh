// Cinema pass check: posters, hoardings, Tunday Kebab and the four named NPCs, by day and at night.
// usage: scripts/with-browser-lock.sh node scripts/cinema-shots.mjs [outDir] [day|night|all] [name,name]
import { chromium } from 'playwright';
const OUT = process.argv[2] ?? 'docs/shots/tmp/cinema';
const which = process.argv[3] ?? 'all';
const only = process.argv[4]?.split(',');
const url = 'http://localhost:5179';
const VIEWS = {
  'spawn-view': [4, 2.2, -78, 6, 2.6, -40],
  'kebab-avenue': [3, 2.0, -50, 17, 2.4, -52],
  'kebab-avenue-drive': [6.5, 1.6, -66, 15, 2.4, -50],
  'avenue-billwall-west': [5, 1.8, -62, -9, 2.2, -66],
  'avenue-south': [4.5, 1.7, -44, 5, 4.2, -14],
  'avenue-north': [4.5, 1.7, -128, 5, 4.2, -90],
  'cinema-front': [150.4, 2.6, -3, 150.4, 7.2, -25],
  'cinema-drive': [122, 1.7, -15.5, 150, 7, -24],
  'corniche-east-ramp': [262, 1.7, -15, 290, 4.5, -23],
  'corniche-west': [-150, 1.7, -15, -179, 4.5, -23],
  'paste-ups': [44.4, 1.7, -19.8, 44.4, 1.75, -25],
  'kebab-corniche': [84, 2.0, -12.5, 82.4, 2.6, -24],
  'mikro': [4.5, 1.7, -140, 2, 3.5, -172],
  'old-port': [-188, 1.7, -64, -196, 2.5, -90],
};
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
for (const mode of ['day', 'night']) {
  if (which !== 'all' && which !== mode) continue;
  const t = mode === 'day' ? 0.6 : 1.15;
  let first = true;
  for (const [name, v] of Object.entries(VIEWS)) {
    if (only && !only.includes(name)) continue;
    if (first) {
      await page.goto(`${url}/?shot=custom&cam=${v.join(',')}&t=${t}&car=0,0.5,-200,0&nohud`);
      await page.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
      await page.waitForTimeout(5000);
      first = false;
    } else {
      await page.evaluate(async ([v, t]) => {
        const m = await import('/src/debug/shots.ts');
        m.SHOTS.custom = { t, car: [0, 0.5, -200, 0], cam: { pos: v.slice(0, 3), look: v.slice(3) } };
        window.__game.shot('custom');
      }, [v, t]);
      await page.waitForTimeout(1800);
    }
    await page.screenshot({ path: `${OUT}/${mode}-${name}.png` });
    console.log(`${mode}-${name}`);
  }
}
// the four names answer to E: they are in the NPC table the on-foot system reads
await page.goto(`${url}/?nohud`);
await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
const npc = await page.evaluate(async () => { const m = await import('/src/world/npcs.ts'); return m.NPCS.filter((n) => ['raju', 'salman', 'shahrukh', 'robert'].includes(n.id)).map((n) => `${n.id}@${n.x},${n.z}: ${n.lines.length} lines; "${n.lines[0]}"`); });
console.log(npc.join('\n'));
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
