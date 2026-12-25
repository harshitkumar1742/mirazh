import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { BoxCollider } from '../world/city';

export type Rapier = typeof RAPIER;

export async function initPhysics() {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  return { RAPIER, world };
}

export function addStatic(R: Rapier, world: RAPIER.World, cols: (BoxCollider & { rotX?: number })[]) {
  const body = world.createRigidBody(R.RigidBodyDesc.fixed());
  for (const c of cols) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(c.rotX ?? 0, c.rotY, 0));
    world.createCollider(
      R.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setTranslation(c.cx, c.cy, c.cz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(0.9),
      body,
    );
  }
}

export function addTrimesh(R: Rapier, world: RAPIER.World, mesh: THREE.Mesh) {
  const geo = mesh.geometry.index ? mesh.geometry : mesh.geometry;
  mesh.updateMatrixWorld();
  const pos = geo.attributes.position;
  const verts = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    verts.set([v.x, v.y, v.z], i * 3);
  }
  const idx = new Uint32Array(geo.index!.array);
  const body = world.createRigidBody(R.RigidBodyDesc.fixed());
  world.createCollider(R.ColliderDesc.trimesh(verts, idx).setFriction(0.9), body);
}
