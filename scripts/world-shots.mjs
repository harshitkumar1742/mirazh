// World builder's shot tool: custom cameras + perf. Usage: node scripts/world-shots.mjs name=px,py,pz,lx,ly,lz,t[,carx,cary,carz,yaw] ... | or built-in shot names
import { chromium } from 'playwright';
import fs from 'node:fs';
const url = process.env.URL ?? 'http://localhost:5179';
const out = process.env.OUT ?? 'docs/shots/tmp';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
try {
  for (const a of process.argv.slice(2)) { try {
    const [name, spec] = a.split('=');
    let q = `shot=${name}`;
    if (spec) {
      const n = spec.split(',');
      q = `shot=custom&cam=${n.slice(0, 6).join(',')}&t=${n[6] ?? 0.55}` + (n.length > 7 ? `&car=${n.slice(7, 11).join(',')}` : '');
    }
    for (let k = 0; k < 3; k++) { try { await page.goto(`${url}/?${q}&nohud${process.env.EXTRA ?? ''}`, { waitUntil: 'domcontentloaded', timeout: 90000 }); break; } catch (e) { if (k === 2) throw e; } }
    await page.addStyleTag({ content: '#hud,#ui{display:none!important}' });
    await page.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
    await page.waitForTimeout(2500);
    const st = await page.evaluate(() => ({ fps: window.__game.state().fps, perf: window.__game.perf() }));
    await page.screenshot({ path: `${out}/w-${name}.png`, timeout: 120000 });
    console.log(`${name}: ${out}/w-${name}.png fps=${st.fps} calls=${st.perf.calls} tris=${st.perf.triangles} geos=${st.perf.geometries} tex=${st.perf.textures}`);
  } catch (e) { console.log(`${a}: FAILED ${String(e).split('\n')[0]}`); } }
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].slice(0, 12).join('\n'));
  await browser.close();
}
