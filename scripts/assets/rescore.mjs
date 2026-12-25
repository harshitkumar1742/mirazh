#!/usr/bin/env node
// Re-score existing images with the current critic rubric, without regenerating them.
// Used when a rubric line is added (e.g. prologue EMOTION / STORYTELLING) to find which shipped images fail it.
//   node scripts/assets/rescore.mjs p1,p2,p3
// Prints one JSON line per asset: { name, score, verdict, problems, fix }. Headless calls obey CLAUDE_CONCURRENCY.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { critique, styleFor } from './providers/claude.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const names = (process.argv[2] || '').split(',').filter(Boolean);
const style = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/style/style.json'), 'utf8'));
const assets = [];
for (const f of fs.readdirSync(path.join(ROOT, 'assets/prompts')).filter((x) => x.endsWith('.json'))) {
  const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/prompts', f), 'utf8'));
  const d = spec.defaults || {};
  for (const a of spec.assets) assets.push({ ...d, ...a, claude: { ...(d.claude || {}), ...(a.claude || {}) }, category: spec.category });
}
const work = path.join(ROOT, 'assets/raw/claude/rescore');
fs.mkdirSync(work, { recursive: true });
for (const n of names) {
  const a = assets.find((x) => x.name === n);
  if (!a) { console.log(JSON.stringify({ name: n, error: 'unknown asset' })); continue; }
  const file = path.join(ROOT, 'public/generated', a.category, `${a.name}.${a.format}`);
  const png = path.join(work, `${a.name}.png`);
  await sharp(file).resize({ width: Math.min(1280, a.size[0]) }).png().toFile(png);
  const c = await critique({ pngPath: png, asset: a, style: styleFor(style, a), model: 'opus', role: `rescore ${a.name}` });
  console.log(JSON.stringify({ name: a.name, score: c.score, verdict: c.verdict, problems: c.problems, fix: c.fix }));
}
