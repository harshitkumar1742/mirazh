import * as THREE from 'three';
import { P } from '../core/palette';
import { globalUniforms } from '../render/weathered';

/**
 * Painted signage, typeset at runtime in Sofia Sans Extra Condensed (the signage face, art doc §2.7).
 * Written exception to weathered(): a sign is paint on a wall, a decal with no surface of its own; the
 * weathering (flaking, sun fade, a lighter ghost of an older sign) is painted into the canvas.
 * Text is typeset by code, never baked into generated images.
 */

const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const pending: (() => void)[] = [];
let fontReady = false;
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.load(`900 120px ${FONT}`).then(() => { fontReady = true; pending.splice(0).forEach((f) => f()); }).catch(() => {});
}

export interface SignOpts {
  /** text lines; the first line is the big one */
  lines: string[];
  w: number; h: number; // metres
  ink?: number; ground?: number | null; // letter colour, band colour (null = painted straight on the wall)
  fade?: number; // 0..1 sun fade and flaking
  /** warm self-glow after dusk and at night (0 = none) */
  glow?: number;
}

export function makeSign(o: SignOpts): THREE.Mesh {
  const PX = 64; // px per metre
  const cv = document.createElement('canvas');
  cv.width = Math.min(2048, Math.round(o.w * PX)); cv.height = Math.min(1024, Math.round(o.h * PX));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const draw = () => {
    const g = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    if (o.ground != null) { g.fillStyle = hex(o.ground); g.globalAlpha = 0.92; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    g.fillStyle = hex(o.ink ?? P.salt);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const n = o.lines.length;
    const big = n > 1 ? H * 0.6 : H * 0.82;
    let y = n > 1 ? H * 0.36 : H * 0.52;
    o.lines.forEach((line, i) => {
      const size = i === 0 ? big : H * 0.22;
      g.font = `${i === 0 ? 900 : 800} ${size}px ${FONT}`;
      // letter-spaced capitals, condensed to fit
      const spaced = line.toUpperCase().split('').join(String.fromCharCode(8202));
      const m = g.measureText(spaced).width;
      const sx = Math.min(1, (W * 0.92) / m);
      g.save(); g.translate(W / 2, y); g.scale(sx, 1); g.fillText(spaced, 0, 0); g.restore();
      y += i === 0 ? H * 0.42 : H * 0.24;
    });
    // flaking and sun fade: knock out speckles and soft patches with the wall showing through
    const fade = o.fade ?? 0.4;
    g.globalCompositeOperation = 'destination-out';
    let s = 1234;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < W * H * 0.0009 * fade; i++) {
      g.globalAlpha = 0.2 + r() * 0.8;
      g.beginPath(); g.arc(r() * W, r() * H, 1 + r() * 5 * fade, 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < 6 * fade; i++) {
      const gr = g.createRadialGradient(r() * W, r() * H, 0, r() * W, r() * H, H * (0.4 + r()));
      gr.addColorStop(0, `rgba(0,0,0,${0.35 * fade})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.globalAlpha = 1; g.fillRect(0, 0, W, H);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    tex.needsUpdate = true;
  };
  draw();
  if (!fontReady) pending.push(draw);
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
  if (o.glow) glowAtNight(mat, tex, o.glow);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.h), mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Make a textured material glow warmly after dusk and at night (shopfronts, marquees, boards, lanterns). */
export function glowAtNight(mat: THREE.MeshStandardMaterial, tex: THREE.Texture | null, k: number) {
  mat.emissive = new THREE.Color(0xffd6a0);
  if (tex) mat.emissiveMap = tex;
  mat.emissiveIntensity = k;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uDusk = globalUniforms.uDusk;
    sh.uniforms.uNight = globalUniforms.uNight;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uDusk; uniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= clamp(uDusk * 0.7 + uNight, 0.0, 1.4);');
  };
  mat.customProgramCacheKey = () => 'mz-glow';
}
