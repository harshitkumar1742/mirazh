// Car radio check: node scripts/radio-test.mjs [--url http://localhost:5179] [--secs 30] [--yt]
// Gets into a car, presses V, and logs the radio's AudioContext clock against wall time (dropouts show
// as the audio clock falling behind). Renders Filmi FM offline for level checks. --yt also tunes Retro 90s.
import { chromium } from 'playwright';
import fs from 'node:fs';
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = flag('--url', 'http://localhost:5179'), secs = Number(flag('--secs', 30)), out = flag('--out', 'docs/shots/tmp');
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(`${url}/?nointro&noprologue&free&t=0.5${flag('--q', '')}`);
await page.waitForFunction(() => window.__game?.ready && window.__sim && window.__radio, null, { timeout: 120000 });
await page.waitForTimeout(1500);
const R = () => page.evaluate(() => ({ r: window.__radio.state(), g: { kmh: Math.round(window.__sim.vehicle().speed * 3.6) } }));
console.log('boot', JSON.stringify(await R()));
if ((await R()).g.mode !== 'play') { await page.keyboard.press('Enter'); await page.waitForTimeout(1500); }
await page.evaluate(() => window.__sim.spawn('sedan'));
await page.waitForTimeout(800);
console.log('in car', JSON.stringify(await R()));
await page.keyboard.press('KeyV');
await page.waitForTimeout(1500);
console.log('after V', JSON.stringify(await R()));
await page.screenshot({ path: `${out}/radio-hud.png`, timeout: 120000 }).catch((e) => console.log("shot failed", String(e).slice(0, 80)));
await page.evaluate(() => window.__game.drive({ throttle: 0.6, steer: 0, handbrake: false }));
// audio clock vs wall clock
const t0 = await page.evaluate(() => ({ a: window.__radio.state().t, w: performance.now() / 1000, s: window.__radio.state().step }));
let worst = 0;
for (let i = 1; i <= secs / 5; i++) {
  await page.waitForTimeout(5000);
  const t = await page.evaluate(() => ({ a: window.__radio.state().t, w: performance.now() / 1000, s: window.__radio.state().step, fps: window.__game.state().fps }));
  const da = t.a - t0.a, dw = t.w - t0.w, drift = dw - da;
  worst = Math.max(worst, Math.abs(drift));
  console.log(`t+${dw.toFixed(2)}s wall  audio +${da.toFixed(2)}s  drift ${(drift * 1000).toFixed(0)} ms  steps ${t.s - t0.s} (expect ${(da / (60 / 118 / 4)).toFixed(0)})`);
}
console.log('worst drift ms', (worst * 1000).toFixed(0));
await page.evaluate(() => window.__game.drive(null));
// N mutes, N again restores
await page.keyboard.press('KeyN'); await page.waitForTimeout(500); console.log('muted gain', (await R()).r.gain);
await page.keyboard.press('KeyN'); await page.waitForTimeout(1200); console.log('unmuted gain', (await R()).r.gain);
// dialogue ducks
await page.evaluate(() => window.__radio.state()); 
// offline render: levels
const lv = await page.evaluate(async () => {
  const d = await window.__radio.render(40, 7);
  let peak = 0, sum = 0, nan = 0; const secs = [];
  for (let s = 0; s < 40; s++) { let q = 0; for (let i = s * 44100; i < (s + 1) * 44100; i++) { const v = d[i]; if (v !== v) nan++; peak = Math.max(peak, Math.abs(v)); q += v * v; } sum += q; secs.push(+Math.sqrt(q / 44100).toFixed(3)); }
  // wav for listening
  const b = new ArrayBuffer(44 + d.length * 2), v = new DataView(b); const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i] * 0.7)) * 32767, true);
  let bin = ''; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode(...u.subarray(i, i + 8192));
  return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(3), nan, secs, wav: btoa(bin) };
});
fs.writeFileSync(`${out}/filmi-fm.wav`, Buffer.from(lv.wav, 'base64')); delete lv.wav;
console.log('offline render', JSON.stringify(lv));
if (args.includes('--yt')) {
  await page.keyboard.press('KeyV');
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(2000); const r = (await R()).r; console.log('yt', JSON.stringify({ want: r.want, playing: r.playing, retro: r.retro, ctx: r.ctx })); if (r.retro?.state === 1 || r.retro?.failed) break; }
  await page.evaluate(() => window.__game.drive({ throttle: 0.6, steer: 0, handbrake: false }));
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}/radio-retro.png`, timeout: 120000 }).catch((e) => console.log("shot failed", String(e).slice(0, 80)));
  console.log('yt driving', JSON.stringify((await R()).r.retro));
  await page.keyboard.press('Period'); await page.waitForTimeout(5000); console.log('yt next', JSON.stringify((await R()).r.retro));
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500); console.log('paused', JSON.stringify(await R()));
  await page.screenshot({ path: `${out}/radio-retro-paused.png`, timeout: 120000 }).catch((e) => console.log("shot failed", String(e).slice(0, 80)));
  await page.keyboard.press('Escape'); await page.waitForTimeout(2500); console.log('resumed', JSON.stringify((await R()).r.retro));
  await page.keyboard.press('KeyV'); await page.waitForTimeout(800); console.log('after V (tapes or off)', JSON.stringify((await R()).r));
}
console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].slice(0, 12).join('\n') : 'no console errors');
await browser.close();
