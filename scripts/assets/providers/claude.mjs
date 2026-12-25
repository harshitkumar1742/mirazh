// Claude provider: Claude authors each image as a self-contained SVG, a second Claude call critiques the printed
// result against the art direction, and the loop revises until the score clears the bar (or three strikes).
//
//   author (claude -p, no tools) -> extract + validate SVG -> rasterise (sharp/librsvg) at target size
//   -> texture stage (litho plates / mosaic tiles / haze) -> shared finishing pass -> PNG preview
//   -> critic (claude -p, Read tool only, looks at the PNG) -> score 1-10 + fixes -> revise best SVG ...
//
// Runs on the Claude Code CLI login (no API key). Headless calls are throttled by a shared semaphore so that
// at most CLAUDE_CONCURRENCY (default 1; the machine is shared) run at once: other agents share the machine.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { blank } from '../lib/raster.mjs';

export const name = 'claude';
const BIN = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local/bin/claude');
const MAX_SVG_BYTES = 400 * 1024;

// ---------------------------------------------------------------- headless CLI, throttled
let active = 0; const queue = [];
export let callLog = [];
const limit = () => Number(process.env.CLAUDE_CONCURRENCY || 1);
async function slot() { if (active < limit()) { active++; return; } await new Promise((r) => queue.push(r)); active++; }
function release() { active--; const n = queue.shift(); if (n) n(); }
// never leave orphaned headless sessions behind if the run is stopped
const children = new Set();
process.on('exit', () => { for (const c of children) c.kill('SIGTERM'); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
const CALLS = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../assets/raw/claude/calls.jsonl');

/** One headless Claude Code call. Returns { text, model, costUsd, ms, sessionId }. */
export async function runClaude({ prompt, system, model = 'opus', tools = '', addDir = null, timeoutMs = 15 * 60_000, role = 'call' }) {
  await slot();
  const t0 = Date.now();
  try {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mirazh-claude-'));
    const args = ['-p', '--output-format', 'json', '--model', model, '--tools', tools, '--strict-mcp-config',
      '--no-session-persistence', '--setting-sources', ''];
    if (tools) args.push('--allowedTools', tools);
    if (addDir) args.push('--add-dir', addDir);
    if (system) args.push('--append-system-prompt', system);
    // stdout goes to a file, not a pipe: the CLI can exit before a piped stdout is drained (replies cut at 8 KB)
    const outFile = path.join(cwd, 'out.json');
    const fd = fs.openSync(outFile, 'w');
    const out = await new Promise((resolve, reject) => {
      const child = spawn(BIN, args, { cwd, stdio: ['pipe', fd, 'pipe'] });
      children.add(child); child.on('close', () => children.delete(child));
      let se = '';
      const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`claude ${role} timed out after ${timeoutMs / 1000}s`)); }, timeoutMs);
      child.stderr.on('data', (d) => { se += d; });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer); fs.closeSync(fd);
        const so = fs.readFileSync(outFile, 'utf8');
        code === 0 ? resolve(so) : reject(new Error(`claude exited ${code}: ${(se || so).slice(0, 400)}`));
      });
      child.stdin.end(prompt);
    });
    fs.rmSync(cwd, { recursive: true, force: true });
    const j = JSON.parse(out);
    if (j.is_error) throw new Error(`claude ${role} error: ${String(j.result).slice(0, 300)}`);
    const res = { text: j.result || '', model: Object.keys(j.modelUsage || {})[0] || model, costUsd: j.total_cost_usd || 0, ms: Date.now() - t0, sessionId: j.session_id };
    const rec = { role, model: res.model, ms: res.ms, costUsd: res.costUsd };
    callLog.push(rec);
    fs.mkdirSync(path.dirname(CALLS), { recursive: true });
    fs.appendFileSync(CALLS, JSON.stringify({ ...rec, at: new Date().toISOString() }) + '\n');
    return res;
  } finally { release(); }
}

// ---------------------------------------------------------------- art direction carried in every prompt
export function artDirection(style) {
  const pal = Object.entries(style.palette).map(([k, v]) => `${k} ${v}`).join(', ');
  return [
    'You are the illustrator for MIRAZH, an original browser game set in a sun-bleached brutalist 1970s resort-port whose sea has receded 4 km: piers end in sand, freighters sit upright on a white salt seabed with pink brine pools. Thesis: "The sea left. The city stayed."',
    'LOOK: a 1970s lithographic print / screenprint. Flat shapes of solid ink, limited colours, bold confident silhouettes, deliberate geometric composition in the spirit of 1960s-70s Eastern European poster and mosaic art. Halftone dot screens (SVG <pattern> of small circles) for tone, never smooth gradients. It will be colour-separated into ink plates and printed on aged cream paper afterwards, so every fill must be one of the palette colours.',
    style.mood
      ? `PALETTE (use ONLY these hex values, nothing else): ${pal}. brine pink only for seabed brine pools. ${style.mood.paletteNote || 'signal red essentially never.'} ink #1B1D1F is the darkest value.`
      : `PALETTE (use ONLY these hex values, nothing else): ${pal}. Proportion: about 70% bleached neutrals (salt, bone, taupe, haze), 20% faded pastels (mint, apricot, skyEnamel), 10% saturated accents (cobalt, sulfur, oxide). brine pink only for seabed brine pools. signal red essentially never. Shadows are shadowTeal, never black; ink #1B1D1F is the darkest value.`,
    style.mood?.direction || '',
    // cinema hoardings (prompt `claude.lettering`): the hand-painted title is part of the poster, drawn as shapes
    (style.lettering
      ? 'LETTERING: this is a hand-painted film hoarding, so ONE hand-lettered title (given in the brief, spelled exactly, capitals) IS part of the design. Draw every letter as shapes (thick stroked polylines/paths with square or slightly brushy ends, or polygons); never <text>. Chunky, slightly uneven sign-painter capitals with a drop shadow or outline in a second ink, large enough to read from a moving car. Check the spelling letter by letter. No other words, credits, numbers, pseudo-text, logos or signatures anywhere. '
      : '') +
    (style.lettering ? 'BANNED: any lettering other than that title; ' : 'BANNED: any text, letters, numbers, glyphs, pseudo-text, logos, signatures or watermarks (all lettering in the game is typeset in code); ') + 'neon, night city, magenta/cyan; purple or blue gradients, glassmorphism; glossy 3D-render or generic vector clip-art / corporate flat-illustration look; modern objects (phones, screens, LEDs, modern cars, wind turbines, solar panels); emoji-like faces.',
  ].filter(Boolean).join('\n');
}

/** The style an asset is drawn and judged with: a mood (prompt `claude.mood`) adds inks, a direction and a rubric line. */
export function styleFor(style, asset) {
  const mood = asset?.claude?.mood && style.moods?.[asset.claude.mood];
  const st = mood ? { ...style, palette: { ...style.palette, ...mood.inks }, mood: { name: asset.claude.mood, ...mood } } : style;
  return asset?.claude?.lettering ? { ...st, lettering: true } : st;
}

const SVG_RULES = (vw, vh, extra = '') => [
  `Output ONE self-contained SVG and nothing else (no prose, no markdown fence). Root: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}">.`,
  'Allowed: rect, circle, ellipse, polygon, polyline, path, line, g, defs, pattern, clipPath, mask, use (href="#id" only), linearGradient only where noted. Forbidden: <text>, <tspan>, <script>, <foreignObject>, <image>, <style> blocks with @import, any on* attribute, any external URL or href that is not "#id". No filters.',
  'Keep it under 120 KB: use <pattern> and <use> for repetition rather than thousands of elements. Coordinates rounded to 1 decimal.',
  extra,
].filter(Boolean).join('\n');

// ---------------------------------------------------------------- SVG extraction and validation
export function extractSvg(text) {
  const m = text.match(/<svg[\s\S]*<\/svg>/i);
  if (!m) throw new Error('no <svg> in reply');
  return m[0];
}

export function validateSvg(svg) {
  const problems = [];
  if (Buffer.byteLength(svg) > MAX_SVG_BYTES) problems.push(`too large (${(Buffer.byteLength(svg) / 1024).toFixed(0)} KB > ${MAX_SVG_BYTES / 1024} KB)`);
  if (/<\s*script/i.test(svg)) problems.push('contains <script>');
  if (/<\s*foreignObject/i.test(svg)) problems.push('contains <foreignObject>');
  if (/<\s*image\b/i.test(svg)) problems.push('contains <image>');
  if (/<\s*(text|tspan|textPath)\b/i.test(svg)) problems.push('contains text elements');
  if (/\son[a-z]+\s*=/i.test(svg)) problems.push('contains an event-handler attribute');
  if (/@import/i.test(svg)) problems.push('contains @import');
  const hrefs = [...svg.matchAll(/(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
  if (hrefs.some((h) => !h.startsWith('#'))) problems.push('external href');
  if (/url\(\s*['"]?(?!#)/i.test(svg)) problems.push('external url()');
  if (!/viewBox\s*=/.test(svg)) problems.push('no viewBox');
  return problems;
}

/** Rasterise at exactly w x h (alpha kept). Throws on parse failure. */
export async function rasterise(svg, w, h) {
  const sized = svg.replace(/<svg\b([^>]*)>/i, (all, attrs) => `<svg${attrs.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '').replace(/\spreserveAspectRatio\s*=\s*["'][^"']*["']/i, '')} width="${w}" height="${h}" preserveAspectRatio="none">`);
  const { data, info } = await sharp(Buffer.from(sized), { density: 72, limitInputPixels: false })
    .resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== w || info.height !== h) throw new Error('rasterise size mismatch');
  const img = blank(w, h, [0, 0, 0], true);
  let opaque = 0;
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255;
    img.a[i] = a; if (a > 0.5) opaque++;
    // un-premultiply is not needed (sharp gives straight alpha); composite over salt for the opaque path later
    for (let c = 0; c < 3; c++) img.rgb[i * 3 + c] = data[i * 4 + c] / 255;
  }
  img.coverage = opaque / (w * h);
  return img;
}

// ---------------------------------------------------------------- the generate -> critique -> revise loop
function parseCritique(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('critic gave no JSON');
  const j = JSON.parse(m[0]);
  const score = Number(j.score);
  if (!(score >= 1 && score <= 10)) throw new Error('critic score out of range');
  return { score, verdict: String(j.verdict || ''), strengths: j.strengths || [], problems: j.problems || [], fix: String(j.fix || '') };
}

/** Score one finished PNG against the brief. Exported so procedural baselines can be scored the same way. */
export async function critique({ pngPath, asset, style, model, role = 'critic' }) {
  const prompt = [
    artDirection(style),
    '',
    `You are now the ART DIRECTOR reviewing a finished game asset. Use the Read tool to look at the image file: ${pngPath}`,
    `Asset: ${asset.category}/${asset.name}${asset.title ? ` ("${asset.title}")` : ''}. Shipped size ${asset.size.join('x')}. The brief was:`,
    asset.prompt,
    asset.claude?.brief ? `Layout constraints: ${asset.claude.brief}` : '',
    asset.claude?.texture === 'haze' ? 'Note: this asset has an alpha channel; transparent areas are shown flattened over plain zenith blue #6FA3C7 in this preview. Flat #6FA3C7 means transparent, not a painted sky.' : '',
    '',
    'Score it 1-10 as a shipped asset in this game (7 = good enough to ship, 9 = portfolio-grade). Judge: (1) fidelity to the brief and layout constraints, (2) palette and print feel (flat inks, paper, halftone, faded 1970s), (3) composition and silhouette strength at game scale, (4) craft: does it look like a deliberate illustration by a skilled designer, not clip-art or a placeholder, (5) any banned element (' + (style.lettering ? 'any lettering other than the one painted title, a misspelled or illegible title, a recognisable real person\'s face' : 'text or glyph-like marks') + ', neon, gradients, modern objects) caps the score at 4.',
    style.mood?.rubric || '',
    asset.claude?.rubric || '',
    'Reply with ONLY a JSON object: {"score": <int 1-10>, "verdict": "<one sentence>", "strengths": ["..."], "problems": ["..."], "fix": "<concrete instructions for the illustrator to revise the SVG, max 80 words>"}',
  ].filter((x) => x !== '').join('\n');
  const res = await runClaude({ prompt, model, tools: 'Read', addDir: path.dirname(pngPath), role, timeoutMs: 12 * 60_000 });
  return { ...parseCritique(res.text), model: res.model, ms: res.ms, costUsd: res.costUsd };
}

async function previewPng(img, file, maxW = 1280) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { toSharp } = await import('../lib/raster.mjs');
  const w = Math.min(maxW, img.w), h = Math.round(img.h * (w / img.w));
  const s = toSharp(img).resize(w, Math.max(64, h), { fit: 'fill' });
  await (img.a ? s.flatten({ background: '#6FA3C7' }) : s).png().toFile(file); // alpha shown over the zenith blue
  return file;
}

/**
 * Full loop for one asset.
 * render(svg) -> finished image (rasterise + texture + finish; supplied by generate.mjs so the critic sees exactly what ships)
 * Returns { img, svg, provider, model, attempts: [...], best }.
 */
export async function generate({ asset, style, render, workDir, maxAttempts = 3, threshold = 7, model = 'opus', criticModel = 'opus', baseSvg = null, log = console.log }) {
  const [vw, vh] = asset.claude?.viewBox || asset.size;
  const system = artDirection(style);
  const attempts = [];
  let best = null;
  for (let n = 1; n <= maxAttempts; n++) {
    const revising = best && best.critique;
    const prompt = [
      `ASSET: ${asset.category}/${asset.name}${asset.title ? ` ("${asset.title}")` : ''}. Final size ${asset.size.join('x')} (aspect ${asset.aspect}).`,
      `BRIEF: ${asset.prompt}`,
      asset.claude?.brief ? `LAYOUT CONSTRAINTS: ${asset.claude.brief}` : '',
      asset.claude?.texture === 'mosaic' ? 'This design is re-laid afterwards as a ceramic mosaic of about 84 tiles across, each tile one colour: use bold flat shapes, nothing thinner than 1/60 of the width, strong outlines in shadowTeal, no halftone. Do NOT draw tiles, grout, cracks or missing tiles yourself: the tile pass adds them. Draw the clean design the mosaicist would work from.' : '',
      asset.claude?.texture === 'haze' ? 'This band is NOT colour-separated: soft tonal layers of haze are wanted here (linearGradient allowed for aerial perspective, in haze/bone/skyEnamel/taupe tones only).' : '',
      baseSvg && !revising ? `EDIT PASS: below is the SVG of the companion asset. Keep its composition, viewpoint, every coordinate of unchanged elements and the bottom band exactly; change only what the brief says changed.\n${baseSvg}` : '',
      revising ? `REVISION ${n}: your previous SVG (below) scored ${best.critique.score}/10 from the art director. Problems: ${best.critique.problems.join('; ')}. Fix instructions: ${best.critique.fix}\nRevise it (you may restructure freely) to address every point while keeping what worked: ${best.critique.strengths.join('; ')}.\nPrevious SVG:\n${best.svg}` : '',
      SVG_RULES(vw, vh, asset.claude?.svgRules),
    ].filter(Boolean).join('\n\n');

    const a = { attempt: n, mode: revising ? 'revise' : baseSvg ? 'edit' : 'author', model: null, score: null };
    attempts.push(a);
    let svg;
    try {
      const res = await runClaude({ prompt, system, model, role: `author ${asset.name}#${n}` });
      a.model = res.model; a.authorMs = res.ms; a.costUsd = res.costUsd;
      svg = extractSvg(res.text);
      const problems = validateSvg(svg);
      if (problems.length) throw new Error(`invalid SVG: ${problems.join(', ')}`);
      a.svgBytes = Buffer.byteLength(svg);
    } catch (e) { a.error = e.message; log(`    ${asset.name} #${n}: ${e.message}`); continue; }

    let img;
    try { img = await render(svg); } catch (e) { a.error = `render: ${e.message}`; log(`    ${asset.name} #${n}: render failed: ${e.message}`); continue; }
    const png = await previewPng(img, path.join(workDir, `${asset.name}-${n}.png`));
    fs.writeFileSync(path.join(workDir, `${asset.name}-${n}.svg`), svg);
    a.preview = png;
    try {
      const c = await critique({ pngPath: png, asset, style, model: criticModel, role: `critic ${asset.name}#${n}` });
      a.score = c.score; a.critique = { verdict: c.verdict, strengths: c.strengths, problems: c.problems, fix: c.fix, model: c.model };
      log(`    ${asset.name} #${n}: ${c.score}/10 — ${c.verdict}`);
    } catch (e) { a.error = `critic: ${e.message}`; log(`    ${asset.name} #${n}: critic failed: ${e.message}`); a.score = 0; }
    const cand = { n, svg, img, critique: a.critique ? { ...a.critique, score: a.score } : null, score: a.score, model: a.model };
    if (!best || cand.score > best.score) best = cand;
    if (a.score >= threshold) break;
  }
  if (!best) throw new Error(`claude: no valid SVG after ${maxAttempts} attempts (${attempts.map((x) => x.error).join(' | ')})`);
  return {
    img: best.img, svg: best.svg, provider: 'claude', model: best.model, bestAttempt: best.n, bestScore: best.score,
    attempts: attempts.map(({ preview, ...rest }) => rest),
  };
}
