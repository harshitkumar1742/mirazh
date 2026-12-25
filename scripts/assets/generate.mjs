#!/usr/bin/env node
// MIRAZH asset generator — provider-agnostic.
//
//   node scripts/assets/generate.mjs [--provider claude|codex|procedural] [--fallback procedural|none]
//                                    [--only name,name] [--category murals,...] [--force] [--upgrade] [--dry-run] [--list]
//                                    [--attempts 3] [--threshold 7] [--model opus] [--critic-model opus] [--no-baseline]
//   --upgrade  regenerate only assets currently made procedurally, with the chosen provider
//   Default order: claude -> procedural. codex is an optional alternative when a login exists.
//   claude: Claude authors an SVG, it is printed (texture stage + finishing), a second Claude call scores it 1-10;
//   below --threshold it is revised, up to --attempts. The procedural version is scored by the same critic and kept
//   if it scores higher (or if the prompt file says claude.skip).
//
// Reads assets/prompts/*.json, appends the shared style suffix from assets/style/style.json, calls the provider,
// keeps the raw download in assets/raw/ (git-ignored), runs the identical finishing pass (resize, palette pull,
// shadow tint, grain), writes public/generated/<category>/<name>.<ext> (anchors go to assets/anchors/), and
// records every asset in public/generated/manifest.json — the data behind the in-game provenance view.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromFile } from './lib/raster.mjs';
import { finishPixels, encode } from './lib/finish.mjs';
import { seedFrom } from './lib/noise.mjs';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = (...a) => path.join(ROOT, ...a);
const MANIFEST = P('public/generated/manifest.json');

// ---- args / env
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : null);
if (fs.existsSync(P('.env'))) for (const line of fs.readFileSync(P('.env'), 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const PROVIDER = opt('provider', process.env.ASSET_PROVIDER || 'claude');
const FALLBACK = opt('fallback', 'procedural') === 'none' ? null : opt('fallback', 'procedural');
const ATTEMPTS = Number(opt('attempts', 3)), THRESHOLD = Number(opt('threshold', 7));
const CLAUDE_MODEL = opt('model', process.env.CLAUDE_ASSET_MODEL || 'opus'), CRITIC_MODEL = opt('critic-model', process.env.CLAUDE_CRITIC_MODEL || 'opus');
const BASELINE = !flag('no-baseline');
const ONLY = list(opt('only')), CATS = list(opt('category'));
const FORCE = flag('force'), DRY = flag('dry-run'), UPGRADE = flag('upgrade');

// ---- load style, prompts, manifest
const style = JSON.parse(fs.readFileSync(P('assets/style/style.json'), 'utf8'));
const baseStyle = style;
const files = fs.readdirSync(P('assets/prompts')).filter((f) => f.endsWith('.json')).sort((a, b) => (a === 'anchors.json' ? -1 : b === 'anchors.json' ? 1 : a.localeCompare(b)));
const assets = [];
for (const f of files) {
  const spec = JSON.parse(fs.readFileSync(P('assets/prompts', f), 'utf8'));
  for (const a of spec.assets) {
    const d = spec.defaults || {};
    assets.push({ ...d, ...a, finish: { ...(d.finish || {}), ...(a.finish || {}) }, claude: { ...(d.claude || {}), ...(a.claude || {}) }, category: spec.category, promptFile: `assets/prompts/${f}` });
  }
}
const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { assets: [] };
const byName = new Map(manifest.assets.map((e) => [e.name, e]));

const outPath = (a) => (a.category === 'anchors' ? P('assets/anchors', `${a.name}.${a.format}`) : P('public/generated', a.category, `${a.name}.${a.format}`));
const fullPrompt = (a) => [a.prompt.trim(), style.suffixes[a.suffix ?? 'default'] || ''].filter(Boolean).join(' ');
function resolveRefs(a) {
  const out = [];
  for (const r of a.refs || []) {
    const anchor = fs.readdirSync(P('assets/anchors')).find((f) => f.replace(/\.[a-z]+$/, '') === r);
    if (anchor) { out.push(P('assets/anchors', anchor)); continue; }
    const m = byName.get(r); if (m && fs.existsSync(P('public', m.file))) out.push(P('public', m.file));
  }
  return out;
}

if (flag('list')) {
  for (const a of assets) console.log(`${a.category.padEnd(11)} ${a.name.padEnd(20)} ${a.size.join('x').padEnd(10)} ${a.procedural ? 'procedural-ok' : 'needs-model'}  ${fs.existsSync(outPath(a)) ? 'exists' : ''}`);
  process.exit(0);
}

const providers = {
  claude: () => import('./providers/claude.mjs'),
  codex: () => import('./providers/codex.mjs'),
};
const procKinds = {
  mosaic: async () => (await import('./procedural/mosaic.mjs')).mosaic,
  keyart: async () => (await import('./procedural/posters.mjs')).keyart,
  billboard: async () => (await import('./procedural/posters.mjs')).billboard,
  portrait: async () => (await import('./procedural/portraits.mjs')).portrait,
  chart: async () => (await import('./procedural/chart.mjs')).chart,
  horizon: async () => (await import('./procedural/horizon.mjs')).horizon,
  paletteCard: async () => (await import('./procedural/palette.mjs')).paletteCard,
};
const PROC_MODEL = {
  mosaic: 'mirazh-mosaic v1 (SVG cartoon -> tile re-lay, scripts/assets/procedural/mosaic.mjs)',
  keyart: 'mirazh-litho-press v1 (ink plates on paper, scripts/assets/procedural/posters.mjs)',
  billboard: 'mirazh-litho-press v1 (scripts/assets/procedural/posters.mjs)',
  portrait: 'mirazh-litho-press v1, silhouette dossier (scripts/assets/procedural/portraits.mjs)',
  chart: 'mirazh-chart v1 (world-space contours, scripts/assets/procedural/chart.mjs)',
  horizon: 'mirazh-horizon v1 (scripts/assets/procedural/horizon.mjs)',
  paletteCard: 'mirazh-litho-press v1 (scripts/assets/procedural/palette.mjs)',
};

async function runProcedural(a) {
  if (!a.procedural) throw new Error('no procedural recipe');
  const fn = await procKinds[a.procedural.kind]();
  const [w, h] = a.size;
  const img = await fn({ w, h, seed: seedFrom(a.name), params: a.procedural.params || {}, style });
  return { img, provider: 'procedural', model: PROC_MODEL[a.procedural.kind], rawFile: null };
}

async function runModel(name, a) {
  const prov = await providers[name]();
  const raw = P('assets/raw', a.category, `${a.name}-${Date.now()}.png`);
  const res = await prov.generate({ prompt: fullPrompt(a), aspect: a.aspect, refs: resolveRefs(a), outRaw: raw, log: (m) => console.log(m) });
  const [w, h] = a.size;
  const img = await fromFile(res.rawFile, w, h);
  return { img, provider: res.provider, model: res.model, rawFile: path.relative(ROOT, res.rawFile), providerRef: res.providerRef };
}

// ---- claude: SVG authored by Claude -> printed like everything else -> critic loop
const SVG_DIR = P('assets/svg');
const svgFile = (a) => path.join(SVG_DIR, a.category, `${a.name}.svg`);
const svgDone = new Map(); // name -> Promise (so an edit pass waits for its companion)

async function renderClaudeSvg(a, svg) {
  const cl = await providers.claude();
  const style = cl.styleFor(baseStyle, a);
  const { TEXTURES } = await import('./lib/texture.mjs');
  const { blank: mk, hex: hx } = await import('./lib/raster.mjs');
  const [w, h] = a.size;
  let img = await cl.rasterise(svg, w, h);
  const tex = a.claude.texture || 'litho';
  if (tex !== 'haze') {
    // opaque assets: composite any transparency over salt paper, drop alpha
    const flat = mk(w, h, hx(style.palette.salt));
    for (let p = 0; p < w * h; p++) for (let c = 0; c < 3; c++) flat.rgb[p * 3 + c] += (img.rgb[p * 3 + c] - flat.rgb[p * 3 + c]) * img.a[p];
    img = flat;
  }
  const seed = seedFrom(a.name);
  img = tex === 'mosaic' ? TEXTURES.mosaic(img, { seed, params: a.procedural?.params || {} })
    : tex === 'haze' ? TEXTURES.haze(img, { seed })
    : TEXTURES.litho(img, { seed, palette: Object.values(style.palette), misreg: a.claude.misreg ?? 1, age: a.claude.age ?? 1 });
  finishPixels(img, style, a.name, a.finish);
  return img;
}

/** Score the existing procedural image with the same critic, so "keep procedural" is an honest A/B. */
async function scoreBaseline(a) {
  const prev = byName.get(a.name);
  if (!BASELINE || !prev || prev.provider !== 'procedural') return prev?.baseline || null;
  const file = P('public', prev.file);
  if (!fs.existsSync(file)) return null;
  const cl = await providers.claude();
  const work = P('assets/raw/claude', a.category); fs.mkdirSync(work, { recursive: true });
  const png = path.join(work, `${a.name}-procedural.png`);
  await sharp(file).resize({ width: Math.min(1280, a.size[0]) }).flatten({ background: '#6FA3C7' }).png().toFile(png);
  const c = await cl.critique({ pngPath: png, asset: a, style: cl.styleFor(style, a), model: CRITIC_MODEL, role: `critic ${a.name}#procedural` });
  console.log(`    ${a.name} procedural baseline: ${c.score}/10 — ${c.verdict}`);
  return { score: c.score, verdict: c.verdict, problems: c.problems, strengths: c.strengths, model: c.model, file: prev.file };
}

async function runClaudeAsset(a) {
  const cl = await providers.claude();
  const work = P('assets/raw/claude', a.category);
  fs.mkdirSync(work, { recursive: true });
  let baseSvg = null;
  if (a.claude.editOf) {
    await svgDone.get(a.claude.editOf);
    const comp = assets.find((x) => x.name === a.claude.editOf);
    if (comp && fs.existsSync(svgFile(comp))) baseSvg = fs.readFileSync(svgFile(comp), 'utf8');
  }
  const [res, baseline] = await Promise.all([
    cl.generate({ asset: a, style: cl.styleFor(style, a), render: (svg) => renderClaudeSvg(a, svg), workDir: work, maxAttempts: ATTEMPTS, threshold: THRESHOLD, model: CLAUDE_MODEL, criticModel: CRITIC_MODEL, baseSvg, log: (m) => console.log(m) }),
    scoreBaseline(a).catch((e) => { console.log(`    ${a.name} baseline critic failed: ${e.message}`); return null; }),
  ]);
  return { ...res, baseline, rawFile: path.relative(ROOT, path.join(work, `${a.name}-${res.bestAttempt}.png`)) };
}

// ---- main
let made = 0, skipped = 0, failed = 0;
const failures = [];
const touched = new Set(); // assets this run changed; everything else is re-read from disk so parallel runs don't clobber each other
function writeManifest() {
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  if (fs.existsSync(MANIFEST)) for (const e of JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).assets || []) if (!touched.has(e.name)) byName.set(e.name, e);
  const order = assets.map((x) => x.name);
  const all = [...byName.values()].sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name));
  fs.writeFileSync(MANIFEST, JSON.stringify({ generator: 'scripts/assets/generate.mjs', style: 'assets/style/style.json', providerOrder: [PROVIDER, FALLBACK].filter(Boolean), updated: new Date().toISOString(), assets: all }, null, 2) + '\n');
}

async function processAsset(a) {
  const out = outPath(a);
  const prev = byName.get(a.name);
  if (PROVIDER === 'claude' && a.claude?.editOf && !a.claude.skip) {
    // an edit pass must match its companion pixel for pixel (menu dissolve): if the companion stayed procedural, so does this
    await svgDone.get(a.claude.editOf);
    if (byName.get(a.claude.editOf)?.provider !== 'claude') a.claude.skip = `Kept procedural so it stays pixel-aligned with ${a.claude.editOf}, which is procedural (the menu dissolves one into the other).`;
  }
  const claudeSkip = PROVIDER === 'claude' && a.claude?.skip;
  const upgradable = UPGRADE && prev?.provider === 'procedural' && !a.procedural?.only && PROVIDER !== 'procedural' && !claudeSkip && !prev?.claude?.kept;
  if (fs.existsSync(out) && !FORCE && !upgradable) {
    if (claudeSkip && prev && prev.provider === 'procedural' && !prev.claude?.attempts) { prev.claude = { kept: 'procedural', reason: a.claude.skip }; writeManifest(); }
    skipped++; return;
  }
  const useProc = PROVIDER === 'procedural' || a.procedural?.only || claudeSkip;
  if (useProc && !a.procedural) { console.log(`- ${a.name}: ${claudeSkip ? 'claude.skip and ' : ''}no procedural recipe, skipped${claudeSkip ? ` (${a.claude.skip.slice(0, 80)}...)` : ''}`); skipped++; return; }
  console.log(`> ${a.category}/${a.name}  [${useProc ? 'procedural' : PROVIDER}]`);
  if (DRY) { console.log(`  prompt: ${fullPrompt(a)}\n  refs: ${resolveRefs(a).map((r) => path.relative(ROOT, r)).join(', ') || '-'}`); return; }
  let res;
  try {
    res = useProc ? await runProcedural(a) : PROVIDER === 'claude' ? await runClaudeAsset(a) : await runModel(PROVIDER, a);
  } catch (e) {
    console.log(`  ! ${PROVIDER} failed for ${a.name}: ${e.message}`);
    if (FALLBACK === 'procedural' && a.procedural && !useProc) {
      try { res = await runProcedural(a); res.fallbackReason = e.message; console.log(`  -> ${a.name}: procedural fallback`); } catch (e2) { console.log(`  ! fallback failed: ${e2.message}`); }
    }
    if (!res) { failed++; failures.push(`${a.name}: ${e.message}`); return; }
  }

  // claude vs procedural: keep the higher-scoring one (ties go to claude); the losing side is still recorded
  let claudeRec = claudeSkip ? { kept: 'procedural', reason: a.claude.skip } : null;
  if (res.provider === 'claude') {
    fs.mkdirSync(path.dirname(svgFile(a)), { recursive: true });
    claudeRec = {
      model: res.model, criticModel: CRITIC_MODEL, threshold: THRESHOLD, maxAttempts: ATTEMPTS,
      bestAttempt: res.bestAttempt, bestScore: res.bestScore, scores: res.attempts.map((x) => x.score),
      attempts: res.attempts, baseline: res.baseline || null, svg: path.relative(ROOT, svgFile(a)),
      texture: a.claude.texture || 'litho',
    };
    const keepProc = res.baseline && res.baseline.score > res.bestScore && fs.existsSync(out) && !a.claude.editOf; // an edit pass stays with its companion
    if (keepProc) {
      claudeRec.kept = 'procedural';
      claudeRec.reason = `critic scored the procedural version ${res.baseline.score}/10 vs claude best ${res.bestScore}/10`;
      fs.writeFileSync(svgFile(a).replace(/\.svg$/, '.rejected.svg'), res.svg);
      console.log(`  = ${a.name}: kept procedural (${res.baseline.score} > ${res.bestScore})`);
      byName.set(a.name, { ...prev, claude: claudeRec }); touched.add(a.name);
      writeManifest(); skipped++; return;
    }
    fs.writeFileSync(svgFile(a), res.svg);
    claudeRec.kept = 'claude';
  } else {
    finishPixels(res.img, style, a.name, a.finish);
  }
  const info = await encode(res.img, out);
  const entry = {
    name: a.name,
    title: a.title || null,
    category: a.category,
    file: a.category === 'anchors' ? path.relative(ROOT, out) : '/' + path.relative(P('public'), out).split(path.sep).join('/'),
    provider: res.provider,
    model: res.model,
    prompt: fullPrompt(a),
    basePrompt: a.prompt,
    // procedural generators do not read the prompt: it is the brief the model providers use
    promptUsed: res.provider !== 'procedural',
    note: res.provider === 'claude'
      ? `Authored as SVG by ${res.model}, printed via the ${claudeRec.texture} texture stage, scored ${res.bestScore}/10 by the critic (attempt ${res.bestAttempt} of ${res.attempts.length}; scores ${claudeRec.scores.join(', ')})${res.baseline ? `; procedural version scored ${res.baseline.score}/10` : ''}.`
      : res.provider === 'procedural' ? (claudeRec?.reason ? `Procedural, kept on purpose: ${claudeRec.reason}` : res.fallbackReason ? `Procedural fallback (${res.fallbackReason.slice(0, 160)})` : 'Procedural stand-in drawn by code.') : null,
    seed: res.provider === 'claude' ? `claude attempt ${res.bestAttempt}` : res.provider === 'procedural' ? seedFrom(a.name) : null,
    styleSuffix: a.suffix ?? 'default',
    referenceImages: res.provider === 'procedural' || res.provider === 'claude' ? [] : resolveRefs(a).map((r) => path.relative(ROOT, r)),
    procedural: res.provider === 'procedural' ? { kind: a.procedural.kind, params: a.procedural.params || {}, seed: seedFrom(a.name) } : null,
    claude: claudeRec,
    providerRef: res.providerRef || null,
    rawFile: res.rawFile || null,
    postProcess: { ...style.finish, ...a.finish, $comment: undefined },
    width: info.width,
    height: info.height,
    bytes: info.bytes,
    date: new Date().toISOString(),
    attempts: res.provider === 'claude' ? res.attempts.length : (prev?.attempts || 0) + 1,
    promptFile: a.promptFile,
    meta: a.meta || null,
  };
  delete entry.postProcess.$comment;
  byName.set(a.name, entry); touched.add(a.name);
  made++;
  console.log(`  wrote ${path.relative(ROOT, out)}  ${info.width}x${info.height}  ${(info.bytes / 1024).toFixed(0)} KB`);
  writeManifest(); // after every asset, so an interrupted run keeps what it made
}

const todo = assets.filter((a) => (!ONLY || ONLY.includes(a.name)) && (!CATS || CATS.includes(a.category)));
if (PROVIDER === 'claude' && !DRY) {
  // parallel; headless calls are throttled inside the provider (CLAUDE_CONCURRENCY, default 1)
  // assets go through an asset-level pool of the same width, so each asset finishes its loop before the next starts
  const width = Math.max(1, Number(process.env.CLAUDE_CONCURRENCY || 1));
  const queueA = [...todo];
  let release;
  for (const a of todo) svgDone.set(a.name, new Promise((r) => { a._done = r; }));
  await Promise.all(Array.from({ length: width }, async () => {
    while (queueA.length) {
      const a = queueA.shift();
      await processAsset(a).catch((e) => { failed++; failures.push(`${a.name}: ${e.message}`); });
      a._done();
    }
  }));
  const { callLog } = await providers.claude();
  if (callLog.length) {
    const cost = callLog.reduce((s, c) => s + c.costUsd, 0), ms = callLog.reduce((s, c) => s + c.ms, 0);
    console.log(`\nclaude: ${callLog.length} headless calls (${callLog.filter((c) => c.role.startsWith('author')).length} author, ${callLog.filter((c) => c.role.startsWith('critic')).length} critic), ${(ms / 60000).toFixed(1)} call-minutes, $${cost.toFixed(2)} list-price equivalent`);
  }
} else {
  for (const a of todo) await processAsset(a);
}
console.log(`\n${made} made, ${skipped} skipped, ${failed} failed`);
if (failures.length) { console.log(failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
