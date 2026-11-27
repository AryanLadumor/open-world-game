// Times are in clip seconds, before the animation mixer's speed multiplier.
export const strikes = Object.freeze({
  CrossPunch: { limb: 'RightHandMiddle2', start: .97, end: 1.27, radius: .075, reach: 1.02 },
  Uppercut: { limb: 'LeftHandMiddle2', start: .40, end: .60, radius: .075, reach: .85 },
  MovePunchA: { limb: 'LeftHandMiddle2', start: .47, end: .67, radius: .075, reach: .96 },
  MovePunchB: { limb: 'RightHandMiddle2', start: .27, end: .50, radius: .075, reach: .96 },
  MovePunchC: { limb: 'LeftHandMiddle2', start: .45, end: .65, radius: .075, reach: .96 },
  Kick: { limb: 'LeftToeBase', start: 1.10, end: 1.43, radius: .10, reach: 1.03, kick: true },
  RoundhouseKick: { limb: 'RightToeBase', start: .90, end: 1.33, radius: .10, reach: 1.48, kick: true },
});

export const reactions = Object.freeze({
  head: { clip: 'HeadHit', label: 'Head hit', stun: 310, durationMs: 1167, impulse: 1.15 },
  body: { clip: 'BodyHit', label: 'Chest hit', stun: 230, durationMs: 1333, impulse: .95 },
  stomach: { clip: 'BigKidneyHit', label: 'Stomach hit', stun: 230, durationMs: 1600, impulse: .95 },
  leg: { clip: 'LegHit', label: 'Leg hit', stun: 260, impulse: .7 },
});

// The baked clip includes the fall, ground hold, transition, and stand-up.
export const knockdown = Object.freeze({ clip: 'Knockdown', label: 'Knocked down', stun: 310, durationMs: 5397, impulse: 1.15 });
export const backHeadHit = Object.freeze({ clip: 'BackHeadHit', label: 'Hit from behind', stun: 310, durationMs: 3667 });
export const reactionClips = [...Object.values(reactions), knockdown, backHeadHit].map(reaction => reaction.clip);

export function reactionForHit(zone, strike, rearImpact = false) {
  if (rearImpact && (zone === 'head' || strikes[strike]?.kick)) return backHeadHit;
  return strikes[strike]?.kick && (zone === 'leg' || zone === 'stomach') ? knockdown : reactions[zone];
}

// Forward travel sampled from the FBX at eleven equally spaced times.
const backHeadTravel = [0, .85, 1.6, 2.21, 2.59, 2.74, 2.82, 2.83, 2.84, 2.85, 2.85];
export function backHeadDistance(time) {
  const frame = Math.max(0, Math.min(10, time * 30 / 11));
  const low = Math.floor(frame);
  const high = Math.min(low + 1, 10);
  return backHeadTravel[low] + (backHeadTravel[high] - backHeadTravel[low]) * (frame - low);
}

const hitVolumes = [
  ['head', 'Head', 'HeadTop_End', .085],
  ['body', 'Spine1', 'Spine2', .15],
  ['stomach', 'Hips', 'Spine1', .15],
  ['leg', 'LeftUpLeg', 'LeftLeg', .085],
  ['leg', 'RightUpLeg', 'RightLeg', .085],
  ['leg', 'LeftLeg', 'LeftFoot', .065],
  ['leg', 'RightLeg', 'RightFoot', .065],
  ['leg', 'LeftFoot', 'LeftToeBase', .065],
  ['leg', 'RightFoot', 'RightToeBase', .065],
];

export function meleeRig(root) {
  const bones = new Map();
  root.traverse(node => {
    if (node.isBone) bones.set(node.name.replace(/^mixamorig:?/, ''), node);
  });
  return {
    bones,
    volumes: hitVolumes.map(([zone, start, end, radius]) => ({
      zone, start: bones.get(start), end: bones.get(end), radius,
    })).filter(volume => volume.start && volume.end),
  };
}

function distanceToSegmentSquared(x, y, z, a, b) {
  // Object3D matrices store the world-space bone positions in the last column.
  const dx = b[12] - a[12];
  const dy = b[13] - a[13];
  const dz = b[14] - a[14];
  const px = x - a[12];
  const py = y - a[13];
  const pz = z - a[14];
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t = lengthSquared ? Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / lengthSquared)) : 0;
  return (px - t * dx) ** 2 + (py - t * dy) ** 2 + (pz - t * dz) ** 2;
}

// Test the limb's travel between rendered poses so it cannot skip a hit volume.
export function sweepHit(from, to, radius, volumes) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / .025));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + dx * t;
    const y = from.y + dy * t;
    const z = from.z + dz * t;
    let best;
    let bestScore = 1;
    for (const volume of volumes) {
      const distance = distanceToSegmentSquared(x, y, z, volume.start.matrixWorld.elements, volume.end.matrixWorld.elements);
      const score = distance / (radius + volume.radius) ** 2;
      if (score < bestScore) {
        best = volume;
        bestScore = score;
      }
    }
    if (best) return { zone: best.zone, x, y, z };
  }
  return null;
}
