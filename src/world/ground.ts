import * as THREE from 'three';
import { P } from '../core/palette';
import { weathered } from '../render/weathered';
import { BoxBatch } from './kit';
import { seabedHeight } from './terrain';

/**
 * Grounding: nothing on the Floor just rests on it. Every hull, boat, wreck and marker gets a soft dark
 * contact pool under it and a drift of sand piled against one side (the lee of the south-west wind).
 * Two instanced draw calls for the whole world.
 */

let drift: BoxBatch | null = null;
let ao: BoxBatch | null = null;

function batches() {
  if (!drift) {
    // a low dome, flattened: the drift's long axis is local x
    const g = new THREE.SphereGeometry(0.5, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    drift = new BoxBatch(weathered({ color: new THREE.Color(P.bone).lerp(new THREE.Color(P.salt), 0.45).getHex(), roughness: 1, variation: 0.25, tide: 0, dust: 1 }), true, g);
  }
  if (!ao) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d')!;
    const gr = c.createRadialGradient(64, 64, 6, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
    // written exception to weathered(): a contact-shadow decal, no surface of its own
    const m = new THREE.MeshBasicMaterial({ color: 0x3a3a34, alphaMap: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, opacity: 0.55 });
    ao = new BoxBatch(m, false, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  }
  return { drift, ao };
}

/**
 * Ground an object of footprint len × width (local x along yaw) at x,z: contact pool + a sand drift against
 * its lee side. side = +1/−1 picks which long side gets the drift.
 */
export function groundObject(x: number, z: number, len: number, width: number, yaw: number, height = 1, side = 1) {
  const b = batches();
  const g = seabedHeight(x, z);
  b.ao.add(x, g + 0.06, z, len * 1.35, 1, width * 1.9, yaw);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const off = side * width * 0.55;
  const dx = x + s * off, dz = z + c * off;
  b.drift.add(dx, seabedHeight(dx, dz) - 0.05, dz, len * 0.85, Math.min(height * 0.55, 2.6), width * 0.8, yaw);
}

/** Build whatever has been queued into a group (call once per builder that queued). */
export function flushGround(group: THREE.Object3D) {
  if (drift?.count) group.add(drift.build());
  if (ao?.count) group.add(ao.build());
  drift = null; ao = null;
}
