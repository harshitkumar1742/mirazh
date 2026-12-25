#!/usr/bin/env node
// Rewrites the generated sections of docs/AI_ASSETS.md from the prompt files and manifest:
//   ASSET-TABLE  every asset, its file, size, provider/model and prompt
//   CRITIC-TABLE before/after thumbnails (procedural vs claude) with the critic's scores per attempt
// Thumbnails go to docs/ai-assets/ (small JPEGs, committed, so the doc renders on GitHub).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const doc = path.join(ROOT, 'docs/AI_ASSETS.md');
const THUMBS = path.join(ROOT, 'docs/ai-assets');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/generated/manifest.json'), 'utf8'));
const byName = new Map(manifest.assets.map((e) => [e.name, e]));
const specs = fs.readdirSync(path.join(ROOT, 'assets/prompts')).filter((x) => x.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/prompts', f), 'utf8')));

const by = (m) => !m ? '_not generated (needs a photographic image model)_'
  : m.provider === 'claude' ? `claude · ${m.model} · **${m.claude?.bestScore}/10**`
  : m.provider === 'procedural' ? `procedural (${m.procedural?.kind})${m.claude?.kept === 'procedural' ? ' · kept' : ''}` : `${m.provider} · ${m.model}`;

const rows = ['| Asset | File | Size | Made by | Prompt (style suffix appended automatically) |', '|---|---|---|---|---|'];
for (const spec of specs) for (const a of spec.assets) {
  const m = byName.get(a.name);
  const size = (a.size || spec.defaults?.size || []).join('×');
  rows.push(`| ${spec.category}/**${a.name}** | ${m ? '`' + m.file + '`' : '—'} | ${size} | ${by(m)} | ${a.prompt.replace(/\|/g, '\\|')} |`);
}

async function thumb(src, out, w = 300) {
  if (!src || !fs.existsSync(src)) return null;
  fs.mkdirSync(THUMBS, { recursive: true });
  const meta = await sharp(src).metadata();
  const wide = meta.width / meta.height > 4; // the horizon band: show a crop, not a sliver
  let s = sharp(src);
  if (wide) s = s.extract({ left: 0, top: 0, width: Math.round(meta.height * 4), height: meta.height });
  await s.resize({ width: w }).flatten({ background: '#6FA3C7' }).jpeg({ quality: 78, mozjpeg: true }).toFile(out);
  return path.relative(path.dirname(doc), out).split(path.sep).join('/');
}

const crit = ['| Asset | Procedural (before) | Claude (after) | Critic scores per attempt | Shipped | Why |', '|---|---|---|---|---|---|'];
let totalAttempts = 0, baselines = 0;
for (const spec of specs) for (const a of spec.assets) {
  const m = byName.get(a.name); const c = m?.claude;
  if (!m || spec.category === 'anchors') continue;
  const rawDir = path.join(ROOT, 'assets/raw/claude', spec.category);
  const procSrc = fs.existsSync(path.join(rawDir, `${a.name}-procedural.png`)) ? path.join(rawDir, `${a.name}-procedural.png`)
    : m.provider === 'procedural' ? path.join(ROOT, 'public', m.file) : null;
  const claudeSrc = m.provider === 'claude' ? path.join(ROOT, 'public', m.file)
    : c?.bestAttempt ? path.join(rawDir, `${a.name}-${c.bestAttempt}.png`) : null;
  const tp = await thumb(procSrc, path.join(THUMBS, `${a.name}-procedural.jpg`));
  const tc = await thumb(claudeSrc, path.join(THUMBS, `${a.name}-claude.jpg`));
  if (c?.attempts) totalAttempts += c.attempts.length;
  if (c?.baseline) baselines++;
  const scores = c?.scores ? c.scores.map((s, i) => (i + 1 === c.bestAttempt ? `**${s ?? '✗'}**` : `${s ?? '✗'}`)).join(' → ') : '—';
  const base = c?.baseline ? `${c.baseline.score}` : '—';
  const why = c?.kept === 'procedural' ? (c.reason || '') : m.provider === 'claude' ? (c?.attempts?.[c.bestAttempt - 1]?.critique?.verdict || '') : (m.note || '');
  crit.push(`| ${spec.category}/**${a.name}** | ${tp ? `![](${tp})<br>${base}/10` : '—'} | ${tc ? `![](${tc})<br>${c?.bestScore ?? '—'}/10` : '—'} | ${scores} | ${m.provider} | ${why.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`);
}

let text = fs.readFileSync(doc, 'utf8');
text = text.replace(/<!-- ASSET-TABLE:START -->[\s\S]*<!-- ASSET-TABLE:END -->/, `<!-- ASSET-TABLE:START -->\n${rows.join('\n')}\n<!-- ASSET-TABLE:END -->`);
text = text.replace(/<!-- CRITIC-TABLE:START -->[\s\S]*<!-- CRITIC-TABLE:END -->/, `<!-- CRITIC-TABLE:START -->\n${crit.join('\n')}\n<!-- CRITIC-TABLE:END -->`);
fs.writeFileSync(doc, text);
console.log(`docs/AI_ASSETS.md: ${rows.length - 2} assets, ${crit.length - 2} critic rows (${totalAttempts} claude attempts, ${baselines} baselines)`);
