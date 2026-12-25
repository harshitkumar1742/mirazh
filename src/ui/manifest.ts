/**
 * Reads public/generated/manifest.json (written by the asset pipeline) and
 * normalises it. Tolerant of shape: an array, { assets: [...] }, { items: [...] }
 * or an id-keyed object. Everything degrades to "no assets" if missing.
 */
export interface Asset {
  id: string;
  kind: string;
  title: string;
  src: string; // URL usable in <img>
  prompt: string;
  model: string;
  date: string;
  seed?: string | number;
  notes?: string;
  raw: Record<string, unknown>;
}

const BASE = '/generated/';
let cache: Promise<Asset[]> | null = null;

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function toSrc(p: string) {
  if (!p) return '';
  if (/^(https?:|data:|\/)/.test(p)) {
    // paths relative to repo root ("public/generated/x.png") -> served URL
    return p.replace(/^\/?public\//, '/');
  }
  if (p.startsWith('public/')) return '/' + p.slice(7);
  if (p.startsWith('generated/')) return '/' + p;
  return BASE + p;
}

function norm(id: string, o: Record<string, unknown>): Asset | null {
  const pick = (...k: string[]) => { for (const key of k) { const v = str(o[key]); if (v) return v; } return ''; };
  let path = pick('src', 'path', 'file', 'output', 'url', 'image', 'out', 'target');
  if (!path && Array.isArray(o.outputs) && o.outputs.length) path = str(o.outputs[0]);
  if (!path && Array.isArray(o.files) && o.files.length) path = str(o.files[0]);
  const realId = pick('id', 'name', 'slug') || id;
  if (!path && !realId) return null;
  if (/^assets\//.test(path)) return null; // repo-only anchors are not served
  const kind = pick('kind', 'category', 'family', 'type', 'group') || guessKind(realId + ' ' + path);
  const params = (o.params ?? o.parameters ?? {}) as Record<string, unknown>;
  return {
    id: realId,
    kind,
    title: pick('title', 'label', 'caption') || titleFrom(realId),
    src: toSrc(path) + (o.bytes || o.date ? `${toSrc(path).includes('?') ? '&' : '?'}v=${encodeURIComponent(String(o.bytes ?? o.date))}` : ''), // cache-bust when an asset is regenerated
    prompt: pick('prompt', 'resolvedPrompt', 'resolved_prompt', 'fullPrompt', 'full_prompt', 'description'),
    model: [pick('model', 'modelId', 'model_id', 'generator', 'tool'), pick('provider')].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ') || 'unrecorded',
    date: pick('date', 'timestamp', 'created', 'createdAt', 'created_at', 'generatedAt', 'generated_at', 'time'),
    seed: (o.seed as string | number | undefined) ?? (params.seed as string | number | undefined) ?? ((o.procedural as Record<string, unknown> | null)?.seed as number | undefined),
    notes: pick('notes', 'note', 'processing') || (o.postProcess && typeof o.postProcess === 'object' ? Object.entries(o.postProcess as Record<string, unknown>).filter(([, v]) => v != null).map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : ''),
    raw: o,
  };
}

function guessKind(s: string) {
  const t = s.toLowerCase();
  for (const k of ['portrait', 'poster', 'mural', 'chart', 'facade', 'texture', 'sky', 'horizon', 'keyart', 'menu', 'decal', 'sign']) if (t.includes(k)) return k;
  return 'plate';
}

function titleFrom(id: string) {
  return id.replace(/[-_./]+/g, ' ').replace(/\b(png|jpg|jpeg|webp)\b/g, '').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function loadManifest(): Promise<Asset[]> {
  if (cache) return cache;
  cache = fetch(BASE + 'manifest.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: unknown) => {
      if (!j) return [];
      let list: [string, Record<string, unknown>][] = [];
      const obj = j as Record<string, unknown>;
      const arr = Array.isArray(j) ? j : Array.isArray(obj.assets) ? obj.assets : Array.isArray(obj.items) ? obj.items : Array.isArray(obj.entries) ? obj.entries : null;
      if (arr) list = (arr as Record<string, unknown>[]).map((o, i) => [String(i), o]);
      else {
        const src = (obj.assets && typeof obj.assets === 'object' ? obj.assets : obj) as Record<string, unknown>;
        list = Object.entries(src).filter(([, v]) => v && typeof v === 'object') as [string, Record<string, unknown>][];
      }
      return list.map(([k, o]) => norm(k, o)).filter((a): a is Asset => !!a && /\.(png|jpe?g|webp|avif|gif)(\?|$)/i.test(a.src));
    })
    .catch(() => []);
  return cache;
}

/** First asset whose id/kind/path matches every word group (any of the alternatives). */
export function find(assets: Asset[], ...groups: string[][]): Asset | undefined {
  return assets.find((a) => {
    const hay = `${a.id} ${a.kind} ${a.src} ${a.title}`.toLowerCase();
    return groups.every((g) => g.some((w) => hay.includes(w)));
  });
}

/** Resolve an image URL to a loaded HTMLImageElement, or null if it 404s. */
export function loadImage(src: string | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((res) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

/** Best portrait for a speaker: explicit path, then a manifest match, else null. */
const PORTRAIT_ALIAS: Record<string, string[]> = {
  pilot: ['harbour-pilot', 'pilot'], chairman: ['syndicate-boss', 'chairman', 'boss'], captain: ['authority-captain', 'captain'],
  mechanic: ['mechanic'], fixer: ['fixer'], protagonist: ['protagonist'],
};
export async function portraitFor(speaker?: string, explicit?: string): Promise<string | null> {
  if (explicit) {
    if (/[/.]/.test(explicit)) {
      const src = toSrc(explicit);
      if (await loadImage(src)) return src;
    } else {
      // a cast id ("pilot"): resolve through the manifest, with aliases to the delivered file names
      const assets = await loadManifest();
      const names = PORTRAIT_ALIAS[explicit.toLowerCase()] ?? [explicit.toLowerCase()];
      for (const n of names) {
        const a = assets.find((x) => /portrait/i.test(`${x.kind} ${x.src}`) && x.id.toLowerCase() === n);
        if (a && isStandIn(a)) return null; // a procedural silhouette is a stand-in: show no photograph rather than a placeholder
        if (a && (await loadImage(a.src))) return a.src;
      }
    }
  }
  if (!speaker) return null;
  const assets = await loadManifest();
  const keys = speaker.toLowerCase().split(/[^a-z0-9]+/).filter((k) => k.length > 2 && k !== 'the');
  const a = assets.find((x) => {
    if (!/portrait/i.test(`${x.kind} ${x.id} ${x.src}`)) return false;
    const hay = `${x.id} ${x.title} ${x.src} ${JSON.stringify((x.raw.meta as unknown) ?? '')} ${JSON.stringify((x.raw.procedural as unknown) ?? '')}`.toLowerCase();
    return keys.some((k) => hay.includes(k));
  });
  if (a && isStandIn(a)) return null;
  if (a && (await loadImage(a.src))) return a.src;
  return null;
}

/** Procedural stand-ins (silhouette dossiers) read as placeholders on a document; skip them. */
function isStandIn(a: Asset) {
  return String(a.raw.provider ?? '').toLowerCase() === 'procedural';
}
