// Codex CLI image provider. Uses Codex's built-in `image_gen` tool (feature flag `image_generation`, stable in
// codex-cli 0.153), which runs on the ChatGPT subscription the CLI is logged in with — no OPENAI_API_KEY.
// The built-in tool has no output-path argument: it writes into $CODEX_HOME/generated_images/<thread-id>/,
// so we run `codex exec --json`, read the thread id from the event stream, and copy the newest image out.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'codex';
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const GEN_DIR = path.join(CODEX_HOME, 'generated_images');
const IMG_RE = /\.(png|jpe?g|webp)$/i;

function listImages(dir, since) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listImages(p, since));
    else if (IMG_RE.test(e.name)) { const st = fs.statSync(p); if (st.mtimeMs >= since) out.push({ p, t: st.mtimeMs }); }
  }
  return out.sort((a, b) => b.t - a.t);
}

/** Map an aspect ratio to the closest size the built-in tool supports. */
function shapeWord(aspect) {
  const [a, b] = aspect.split(':').map(Number); const r = a / b;
  if (r > 1.2) return 'landscape (1536x1024)';
  if (r < 0.83) return 'portrait (1024x1536)';
  return 'square (1024x1024)';
}

export function describe() {
  return { provider: 'codex', model: 'gpt-image (Codex CLI built-in image_gen, ChatGPT subscription)' };
}

export async function generate({ prompt, aspect = '1:1', refs = [], outRaw, timeoutMs = 6 * 60_000, log = console.log }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mirazh-codex-'));
  const instructions = [
    'Use your built-in image_gen tool exactly once to generate ONE image. Do not write code, do not use any CLI or API script, do not ask questions.',
    `Image shape: ${shapeWord(aspect)}. Target aspect ratio ${aspect}.`,
    refs.length ? `The attached images are STYLE REFERENCES ONLY (palette, film stock, grain, mood). Do not copy their subject or composition.` : '',
    'The image must contain no text, letters, numbers, signage glyphs, logos, signatures or watermarks.',
    'Image prompt:',
    prompt,
    'After the image is generated, reply with only the word DONE.',
  ].filter(Boolean).join('\n');

  const args = ['exec', '--json', '--skip-git-repo-check', '--enable', 'image_generation', '-s', 'read-only', '-C', work];
  for (const r of refs) args.push('-i', r);
  args.push('-');
  const started = Date.now() - 1000;

  const { threadId, errors } = await new Promise((resolve, reject) => {
    const child = spawn('codex', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', threadId = null; const errors = [];
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('codex exec timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => {
      buf += d; let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'thread.started') threadId = ev.thread_id;
          if (ev.type === 'error' || ev.type === 'turn.failed') errors.push(ev.message || ev.error?.message);
        } catch { /* non-JSON line */ }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', () => { clearTimeout(timer); resolve({ threadId, errors }); });
    child.stdin.end(instructions);
  });

  if (errors.length) {
    const msg = errors.filter(Boolean).join(' | ');
    if (/refresh|sign in|log ?in|unauthori/i.test(msg)) throw new Error(`Codex is not authenticated (${msg}). Run \`codex login\` (ChatGPT account) and retry.`);
    throw new Error(`codex exec failed: ${msg}`);
  }
  const candidates = [
    ...(threadId ? listImages(path.join(GEN_DIR, threadId), started) : []),
    ...listImages(GEN_DIR, started),
    ...listImages(work, started),
  ];
  if (!candidates.length) throw new Error(`codex finished (thread ${threadId}) but no image appeared in ${GEN_DIR}`);
  fs.mkdirSync(path.dirname(outRaw), { recursive: true });
  const ext = path.extname(candidates[0].p);
  const dest = outRaw.replace(/\.[a-z]+$/i, ext);
  fs.copyFileSync(candidates[0].p, dest);
  log(`    codex thread ${threadId} -> ${dest}`);
  return { rawFile: dest, ...describe(), providerRef: threadId };
}
