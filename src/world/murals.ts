import * as THREE from 'three';
import { P } from '../core/palette';
import { globalUniforms, weathered } from '../render/weathered';
import type { CityCtx } from './city';
import { BoxBatch } from './kit';

/**
 * Mosaic murals on the slab towers' blank end walls (art direction §2.4.4): the landmarks.
 *
 * Colour comes from public/generated/murals/<name>.png when the image pipeline has produced it (listed in
 * public/generated/manifest.json); until then a procedural constructivist composition stands in.
 * The shader quantises the image into a grid of square tesserae with grout, gives each tile its own slight
 * tilt and glaze gloss, and drops a few tiles out. Sun glints travel across the wall as the camera moves.
 *
 * Written exception to the weathered() rule: glazed tile needs its own per-tessera normal and gloss, so the
 * murals use their own MeshStandardMaterial. They sit 20+ m above the tide line, and the shader adds its own
 * rain streaks and dust so they still belong to the same world.
 */

export const MURALS = ['the-diver', 'the-shoal', 'the-lighthouse', 'the-anchor', 'the-tide-clock', 'the-ferry-sun'] as const;
export type MuralName = (typeof MURALS)[number];

/** Where each mural ended up, for wayfinding (HUD bearing strip, mission text). */
export const MURAL_SITES: { name: string; x: number; y: number; z: number; normal: [number, number, number] }[] = [];

const TILE = 0.18; // metres per tessera

export function buildMurals(ctx: CityCtx) {
  let frames: BoxBatch = null as unknown as BoxBatch;
  for (const b of ctx.buildings) {
    if (b.kind !== 'slab' || !b.mural) continue;
    const ax = b.along === 'x';
    const T = ax ? b.d : b.w;
    const L = ax ? b.w : b.d;
    const w = T - 1.6;
    const h = Math.min(w * 16 / 9, b.h - 10);
    const top = b.h - 2.2;
    const tex = placeholder(b.mural.name);
    const mat = mosaicMaterial(tex, w, h, ax ? new THREE.Vector3(0, 0, -b.mural.end) : new THREE.Vector3(b.mural.end, 0, 0));
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    const off = L / 2 + 0.03;
    if (ax) { mesh.position.set(b.x + b.mural.end * off, top - h / 2, b.z); mesh.rotation.y = b.mural.end * Math.PI / 2; }
    else { mesh.position.set(b.x, top - h / 2, b.z + b.mural.end * off); mesh.rotation.y = b.mural.end > 0 ? 0 : Math.PI; }
    mesh.receiveShadow = true;
    mesh.name = `mural:${b.mural.name}`;
    ctx.group.add(mesh);
    // a thin concrete frame around the mosaic: the panel was set into the wall, not painted on
    const frameMat = mat.userData.frameMat as THREE.Material;
    frames ??= new BoxBatch(frameMat);
    for (const [fx, fy, fw, fh] of [[0, h / 2 + 0.15, w + 0.6, 0.3], [0, -h / 2 - 0.15, w + 0.6, 0.3], [-w / 2 - 0.15, 0, 0.3, h], [w / 2 + 0.15, 0, 0.3, h]]) {
      mesh.updateMatrix();
      frames.addLocal(mesh.matrix, fx, fy - fh / 2, 0, fw, fh, 0.25);
      void frameMat;
    }
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    MURAL_SITES.push({ name: b.mural.name, x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, normal: [n.x, n.y, n.z] });
    loadGenerated(b.mural.name, mat);
    // a lower frieze: a band of mosaic waves under the panel, so the end wall is never half dead
    const fh = Math.min(7, top - h - 9);
    if (fh > 2.5) {
      const fmat = mosaicMaterial(frieze(b.mural.name), w, fh, ax ? new THREE.Vector3(0, 0, -b.mural.end) : new THREE.Vector3(b.mural.end, 0, 0));
      const fm = new THREE.Mesh(new THREE.PlaneGeometry(w, fh), fmat);
      fm.position.copy(mesh.position);
      fm.rotation.copy(mesh.rotation);
      fm.position.y = top - h - 1.6 - fh / 2;
      fm.receiveShadow = true;
      ctx.group.add(fm);
      for (const [fx, fy, fw, ffh] of [[0, fh / 2 + 0.15, w + 0.6, 0.3], [0, -fh / 2 - 0.15, w + 0.6, 0.3]]) {
        fm.updateMatrix();
        frames.addLocal(fm.matrix, fx, fy - ffh / 2, 0, fw, ffh, 0.25);
      }
    }
  }
  if (frames) ctx.group.add(frames.build());
}

let manifest: Promise<string | null> | null = null;
function loadGenerated(name: string, mat: THREE.MeshStandardMaterial) {
  manifest ??= fetch('/generated/manifest.json')
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.text() : null))
    .catch(() => null);
  manifest.then((txt) => {
    if (!txt) return;
    // accept any manifest shape: look for a path mentioning murals/<name>.(png|jpg|webp)
    const m = txt.match(new RegExp(`["']([^"']*murals/${name}\\.(?:png|jpe?g|webp))["']`));
    if (!m) return;
    let url = m[1];
    if (!url.startsWith('/') && !url.startsWith('http')) url = '/' + url.replace(/^public\//, '');
    if (!url.includes('/generated/')) url = '/generated/' + url.replace(/^\//, '');
    new THREE.TextureLoader().load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      mat.map?.dispose();
      mat.map = t;
      mat.needsUpdate = true;
    });
  });
}

// ------------------------------------------------------------------------------------------------
function mosaicMaterial(map: THREE.Texture, w: number, h: number, right: THREE.Vector3) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.35, metalness: 0, envMapIntensity: 1.4 });
  const uni = {
    uTiles: { value: new THREE.Vector2(Math.round(w / TILE), Math.round(h / TILE)) },
    uRight: { value: right },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni, { uDusk: globalUniforms.uDusk });
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec2 uTiles; uniform vec3 uRight; uniform float uDusk;
        float tHash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
          return mix(mix(tHash(i),tHash(i+vec2(1,0)),u.x), mix(tHash(i+vec2(0,1)),tHash(i+vec2(1,1)),u.x), u.y); }
        vec2 tId; vec2 tFr; float tGrout; float tMissing; float tH; float tNear;`,
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec2 g = vMapUv * uTiles;
          // hand-set rows: each row drifts a little sideways
          g.x += (tHash(vec2(floor(g.y), 7.0)) - 0.5) * 0.35;
          tId = floor(g); tFr = fract(g);
          tH = tHash(tId);
          vec2 e = min(tFr, 1.0 - tFr);
          float gw = 0.09 + 0.04 * tHash(tId + 3.1);
          // fade the grout (and the tile tilt) once a tessera is only a few pixels wide: no moiré at distance
          float px = max(fwidth(g.x), fwidth(g.y));
          float near = 1.0 - smoothstep(0.12, 0.4, px); tNear = near;
          tGrout = (1.0 - smoothstep(gw - 0.03, gw + 0.02, min(e.x, e.y))) * near;
          tMissing = step(0.982, tHash(tId * 1.37 + 11.0)) + step(0.9, tNoise(tId * 0.08 + 5.0)) * step(0.55, tHash(tId + 2.2));
          tMissing = clamp(tMissing, 0.0, 1.0);
          vec4 texel = texture2D(map, (tId + 0.5) / uTiles);
          vec3 c = texel.rgb * (0.93 + 0.14 * tHash(tId + 0.7));
          vec3 grout = vec3(0.70, 0.67, 0.61);
          vec3 bare = vec3(0.55, 0.52, 0.47) * (0.85 + 0.3 * tNoise(g * 0.7));
          c = mix(c, bare, tMissing);
          c = mix(c, grout, tGrout * (1.0 - tMissing * 0.6));
          c = mix(c, mix(c, grout, 0.18), 1.0 - near); // grout still lightens the wall overall at distance
          // weathering: rain streaks from the top, dust settling toward the bottom edge
          float streak = smoothstep(0.55, 0.95, tNoise(vec2(vMapUv.x * 38.0, 0.5))) * smoothstep(0.35, 1.0, vMapUv.y);
          c *= 1.0 - streak * 0.12;
          c = mix(c, vec3(0.87, 0.83, 0.76), smoothstep(0.12, 0.0, vMapUv.y) * 0.35);
          diffuseColor.rgb *= c;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(mix(0.1, 0.42, tHash(tId + 9.0)), 0.95, max(tGrout, tMissing)), 0.5, 1.0 - tNear);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 Tv = normalize((viewMatrix * vec4(uRight, 0.0)).xyz);
          vec3 Bv = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          vec2 tilt = vec2(tHash(tId + 1.9), tHash(tId + 4.3)) - 0.5;
          // tiles also bow slightly toward their edges so each one catches a highlight rim
          vec2 bow = (tFr - 0.5) * 0.25;
          normal = normalize(normal + (Tv * (tilt.x * 0.28 + bow.x) + Bv * (tilt.y * 0.28 + bow.y)) * (1.0 - tGrout) * mix(0.35, 1.0, tNear));
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Blue Salt: floodlit from below, warm, falling off up the wall
        totalEmissiveRadiance += diffuseColor.rgb * uDusk * (0.18 + 0.55 * smoothstep(0.75, 0.0, vMapUv.y)) * vec3(1.0, 0.82, 0.6);`,
      );
  };
  m.customProgramCacheKey = () => 'mz-mosaic';
  m.userData.frameMat = weathered({ color: P.bone, lines: 0.6, variation: 0.1 });
  return m;
}

/** the frieze under each mural: waves, a row of fish and a sun band in the panel's palette */
function frieze(name: string): THREE.Texture {
  const W = 512, H = 224;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  let s = name.length * 977;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const hx = (c: number) => '#' + c.toString(16).padStart(6, '0');
  const bands = [P.salt, P.skyEnamel, P.cobalt, P.mint, P.salt];
  g.fillStyle = hx(P.salt); g.fillRect(0, 0, W, H);
  for (let k = 0; k < 4; k++) {
    g.fillStyle = hx(bands[(k + name.length) % bands.length]);
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, 60 + k * 40 + Math.sin(x / 38 + k * 1.3) * 14);
    g.lineTo(W, H); g.closePath(); g.fill();
  }
  // a row of geometric fish swimming one way
  for (let i = 0; i < 7; i++) {
    const x = 30 + i * 70 + r() * 10, y = 40 + r() * 20;
    g.fillStyle = hx(i % 2 ? P.sulfur : P.oxide);
    g.beginPath(); g.moveTo(x - 18, y); g.lineTo(x, y - 8); g.lineTo(x + 16, y); g.lineTo(x, y + 8); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(x - 18, y); g.lineTo(x - 28, y - 8); g.lineTo(x - 28, y + 8); g.closePath(); g.fill();
  }
  g.fillStyle = hx(P.ink); g.fillRect(0, 0, W, 6); g.fillRect(0, H - 6, W, 6);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------------------------------------
// Procedural placeholders: flat constructivist compositions in the palette. No text, ever.
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
function placeholder(name: string): THREE.Texture {
  const W = 360, H = 640;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const fill = (c: number) => { g.fillStyle = hex(c); };
  const circle = (x: number, y: number, r: number, c: number) => { fill(c); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  const poly = (pts: number[], c: number) => { fill(c); g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); g.fill(); };
  const fish = (x: number, y: number, s: number, a: number, c: number) => {
    g.save(); g.translate(x, y); g.rotate(a); g.scale(s, s);
    poly([-20, 0, 0, -9, 18, 0, 0, 9], c); poly([-20, 0, -30, -9, -30, 9], c);
    circle(9, -2, 2, P.ink); g.restore();
  };
  name = ({ 'the-shoal': 'sturgeon', 'the-ferry-sun': 'salt-harvest', 'the-anchor': 'net-mender', 'the-tide-clock': 'tide-keeper', 'the-lighthouse': 'tide-keeper' } as Record<string, string>)[name] ?? name;
  if (name === 'the-diver') {
    fill(P.cobalt); g.fillRect(0, 0, W, H);
    for (let r = 300, k = 0; r > 20; r -= 26, k++) circle(W / 2, H + 40, r, k % 2 ? P.cobalt : P.skyEnamel);
    circle(W * 0.2, 90, 62, P.salt);
    circle(W * 0.2, 90, 46, P.sulfur);
    // diver: plunging head-down, arms forward, legs together
    g.save(); g.translate(W * 0.5, H * 0.47); g.rotate(0.16);
    poly([-30, -40, 30, -40, 24, 70, -24, 70], P.sulfur); // torso
    poly([-30, -40, -6, -40, -20, -200, -38, -196], P.sulfur); // left leg
    poly([6, -40, 30, -40, 34, -198, 16, -200], P.sulfur); // right leg
    poly([-38, -196, -20, -200, -22, -236, -46, -222], P.salt); // feet
    poly([16, -200, 34, -198, 44, -224, 18, -236], P.salt);
    circle(0, 96, 24, P.apricot); // head
    poly([-24, 60, -12, 64, -6, 200, -16, 200], P.sulfur); // arms reaching down, hands together
    poly([24, 60, 12, 64, 6, 200, 16, 200], P.sulfur);
    poly([-16, 200, 16, 200, 0, 226], P.apricot);
    g.restore();
    for (const [x, y, s, a, c] of [[70, 300, 1.4, 0.4, P.mint], [300, 380, 1.1, 2.6, P.salt], [80, 470, 1.0, -0.3, P.sulfur], [280, 250, 0.8, 3.0, P.mint], [120, 180, 0.9, 0.2, P.salt]] as number[][]) fish(x, y, s, a, c);
  } else if (name === 'sturgeon') {
    fill(P.skyEnamel); g.fillRect(0, 0, W, H);
    circle(W * 0.5, 150, 120, P.sulfur);
    for (let k = 0; k < 6; k++) { fill(k % 2 ? P.mint : P.salt); g.fillRect(0, H - 90 + k * 15, W, 8); }
    g.save(); g.translate(W / 2, H * 0.48);
    fill(P.cobalt); g.beginPath(); g.ellipse(0, 0, 70, 250, 0, 0, Math.PI * 2); g.fill();
    poly([-60, 210, 60, 210, 90, 300, 0, 250, -90, 300], P.cobalt); // tail
    poly([-8, -250, 8, -250, 0, -300], P.cobalt); // snout
    for (let y = -190; y < 200; y += 34) { poly([0, y - 14, 14, y, 0, y + 14, -14, y], P.salt); poly([-44, y + 3, -34, y + 13, -44, y + 23, -54, y + 13], P.skyEnamel); poly([44, y + 3, 54, y + 13, 44, y + 23, 34, y + 13], P.skyEnamel); }
    circle(-26, -190, 7, P.salt);
    g.restore();
  } else if (name === 'salt-harvest') {
    fill(P.mint); g.fillRect(0, 0, W, H);
    circle(W / 2, 0, 170, P.sulfur);
    g.save(); g.translate(W / 2, 0);
    for (let k = 0; k < 12; k++) { g.rotate(Math.PI / 12); fill(P.salt); g.globalAlpha = 0.35; g.fillRect(-4, 170, 8, 120); g.globalAlpha = 1; }
    g.restore();
    for (let row = 0; row < 4; row++) for (let k = -1; k < 5; k++) {
      const x = k * 90 + (row % 2) * 45, y = H - 40 - row * 62;
      poly([x - 40, y, x + 40, y, x, y - 70], row % 2 ? P.salt : P.bone);
    }
    // the harvester: head, long apron, rake
    circle(150, 250, 20, P.oxide);
    poly([128, 272, 172, 272, 190, 420, 110, 420], P.apricot);
    poly([108, 420, 136, 420, 136, 440, 108, 440], P.ink);
    poly([164, 420, 192, 420, 192, 440, 164, 440], P.ink);
    g.save(); g.translate(185, 300); g.rotate(-0.5); fill(P.ink); g.fillRect(-3, -10, 6, 230); g.fillRect(-30, 216, 60, 8); g.restore();
  } else if (name === 'net-mender') {
    fill(P.apricot); g.fillRect(0, 0, W, H);
    fill(P.salt); g.fillRect(0, 0, W, 150);
    circle(70, 80, 40, P.oxide);
    g.strokeStyle = hex(P.cobalt); g.lineWidth = 5;
    for (let k = -20; k < 30; k++) {
      g.beginPath(); g.moveTo(k * 34, 200); g.lineTo(k * 34 + 440, H); g.stroke();
      g.beginPath(); g.moveTo(k * 34, 200); g.lineTo(k * 34 - 440, H); g.stroke();
    }
    for (let k = 0; k < 7; k++) circle(30 + k * 50, 200 + (k % 2) * 10, 11, P.sulfur);
    // seated mender: a cobalt arc and a head
    g.save(); g.translate(W * 0.62, 330);
    fill(P.cobalt); g.beginPath(); g.arc(0, 80, 90, Math.PI, 0); g.fill();
    circle(0, -40, 30, P.mint);
    g.restore();
    fish(90, 470, 1.6, 0.2, P.salt); fish(250, 560, 1.2, -0.2, P.salt);
  } else {
    // tide-keeper: a figure holding up a lamp over a sea that is no longer there
    fill(P.cobalt); g.fillRect(0, 0, W, H * 0.55);
    fill(P.salt); g.fillRect(0, H * 0.55, W, H * 0.45);
    for (let k = 0; k < 5; k++) { fill(P.skyEnamel); g.fillRect(0, H * 0.55 - 16 - k * 22, W, 6); }
    g.save(); g.translate(W / 2, 120);
    for (let k = 0; k < 16; k++) { g.rotate(Math.PI / 8); fill(P.sulfur); g.fillRect(-3, 40, 6, 70); }
    g.restore();
    circle(W / 2, 120, 34, P.sulfur);
    poly([W / 2 - 10, 150, W / 2 + 10, 150, W / 2 + 6, 250, W / 2 - 6, 250], P.salt); // raised arm
    circle(W / 2, 270, 24, P.apricot);
    poly([W / 2 - 30, 298, W / 2 + 30, 298, W / 2 + 80, 600, W / 2 - 80, 600], P.mint);
    for (let k = 0; k < 4; k++) { fill(P.ink); g.globalAlpha = 0.18; g.fillRect(W / 2 - 70 + k * 40, 360, 6, 230); g.globalAlpha = 1; }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}
