/** Fixed hero shots (art direction §5) — iterated like stills by the critic loop. */
export interface Shot {
  t: number;
  car?: [number, number, number, number]; // x, y, z, yaw degrees
  cam?: { pos: [number, number, number]; look: [number, number, number] };
}

export const SHOTS: Record<string, Shot> = {
  // 1. The Mirage Run — Long Gold on the seabed: low and behind the mint sedan, the crusted rim of a brine pool
  //    on the left with a beached rowboat, an anchor and chain, a stranded freighter and three more on the horizon
  mirage: { t: 0.56, car: [-235, -5.5, 382, -95], cam: { pos: [-232, -3.9, 352], look: [-206, -5.6, 470] } },
  // 2. The Diver — Mikro at Long Gold: the 16-storey egg-crate slab with its mosaic end wall over the Old Port sheds,
  //    raking light and long shadows across the junction, Heron lamps, courtyard parking, the car small in frame
  mikro: { t: 0.6, car: [-190, 0.5, -246, 0], cam: { pos: [-150, 26, -192], look: [-236, 21, -284] } },
  // 3. The Tide Line — Old Port at White Noon from the Floor: trawler on keel blocks, mooring dolphins, sea wall and
  //    gantry cranes, one salt band across all of them; foreground: an anchor and its chain, a net, crates, a
  //    rowboat; the car small in frame
  tideline: { t: 0.5, car: [-228, -5.5, 66, 200], cam: { pos: [-258, 2.0, 104], look: [-214, 5.5, 44] } },
  // 4. The Sea Wall — from the Floor: a beached navigation marker in the foreground, buttressed wall and stairs,
  //    sanatorium terraces and the mural towers (Sturgeon, Salt Harvest) on the skyline
  seawall: { t: 0.55, car: [78, -7.6, 177, 155], cam: { pos: [84, -4.9, 200], look: [30, 7, -150] } },
  // 5. Blue Salt — dusk from the east end of the Corniche: the inland lighthouse lit, its floodlit mosaic twin
  //    behind it, a fifth of the terrace windows lit, Heron lamps along the coast road
  dusk: { t: 0.93, car: [322, 0.5, -17, 180], cam: { pos: [352, 3.2, -4], look: [228, 23, -190] } },
  // Moon Salt (night, t = 1.15): the Corniche under its Tide Day lanterns, the Floor under the moon with the
  // city's lit windows on the skyline, and the ferry office board still announcing departures
  'night-corniche': { t: 1.15, car: [96, 0.5, -17, 180], cam: { pos: [70, 2.6, -9], look: [140, 3.5, -25] } },
  'night-floor': { t: 1.15, car: [34, -6, 226, 100], cam: { pos: [48, -4.6, 262], look: [0, 9, -120] } },
  'night-ferry': { t: 1.15, car: [-112, 0.5, -17, 180], cam: { pos: [-118, 2.4, -14], look: [-132, 2.2, -3] } },
  // gameplay chase camera (no override)
  chase: { t: 0.5, car: [4, 1, -70, -90] },
};

// Debug free camera for the art loop: ?shot=custom&cam=px,py,pz,lx,ly,lz&t=0.55[&car=x,y,z,yaw]
if (typeof location !== 'undefined') {
  const q = new URLSearchParams(location.search);
  const cam = q.get('cam')?.split(',').map(Number);
  if (cam && cam.length === 6) {
    const car = q.get('car')?.split(',').map(Number) as [number, number, number, number] | undefined;
    SHOTS.custom = {
      t: q.has('t') ? parseFloat(q.get('t')!) : 0.55,
      car: car ?? [0, 1, -1000, 0],
      cam: { pos: [cam[0], cam[1], cam[2]], look: [cam[3], cam[4], cam[5]] },
    };
  }
}
