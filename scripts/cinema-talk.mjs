// Walk-up test: park beside each filmi NPC, step out with E, press E again, and read the line that comes up.
import { chromium } from 'playwright';
const url = 'http://localhost:5179';
const browser = await chromium.launch({ headless: true, channel: process.env.SHOT_CHANNEL ?? 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const lines = [];
const spots = [['day', 'raju', 114.1, 0.6, 0.6, 0], ['day', 'salman', 139.8, 0.6, 1.2, 0], ['day', 'shahrukh', 148.6, 0.6, 153.6, 180], ['day', 'robert', 203.4, 0.6, 1.0, 180], ['night', 'robert', 203.4, 0.6, 1.0, 180]];
for (const [mode, id, x, y, z, yaw] of spots) {
  await page.goto(`${url}/?nohud${mode === 'night' ? '&night' : ''}`);
  await page.waitForFunction(() => window.__game?.ready && window.__sim, null, { timeout: 120000 });
  await page.waitForTimeout(2500);
  await page.evaluate(([x, y, z, yaw]) => window.__game.teleport(x, y, z, yaw), [x, y, z, yaw]);
  await page.waitForTimeout(1500);
  await page.keyboard.press('KeyE'); await page.waitForTimeout(1500);
  const texts = [];
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('KeyE'); await page.waitForTimeout(700);
    const f = await page.evaluate(() => window.__sim.foot());
    texts.push(f.talk ?? (f.active ? 'done' : 'in car'));

  }
  lines.push(`${mode} ${id}: ${texts.join(' | ')}`);
}
console.log(lines.join('\n'));
await browser.close();
