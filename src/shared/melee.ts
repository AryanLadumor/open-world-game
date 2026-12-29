import type { ReactionZone, StrikeClip } from './types.js';

export interface StrikeConfig {
  limb: string;
  secondaryLimb?: string;
  start: number;
  end: number;
  radius: number;
  reach: number;
  kick?: boolean;
}

export interface ReactionConfig {
  clip: string;
  label: string;
  stun: number;
  durationMs?: number;
  impulse?: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface BoneLike {
  isBone?: boolean;
  name: string;
  matrixWorld: { elements: ArrayLike<number> };
}

export interface Object3DLike {
  traverse(callback: (node: BoneLike) => void): void;
}

export interface HitVolume {
  zone: ReactionZone;
  start: BoneLike;
  end: BoneLike;
  radius: number;
}

export interface MeleeRig<TBone extends BoneLike = BoneLike> {
  bones: Map<string, TBone>;
  volumes: HitVolume[];
}

export interface SweepContact {
  zone: ReactionZone;
  x: number;
  y: number;
  z: number;
}

// Times are in clip seconds, before the animation mixer's speed multiplier.
export const strikes: Readonly<Record<StrikeClip, StrikeConfig>> = Object.freeze({
  CrossPunch: { limb: 'RightHandMiddle2', start: 0.97, end: 1.27, radius: 0.075, reach: 1.02 },
  Uppercut: { limb: 'LeftHandMiddle2', start: 0.40, end: 0.60, radius: 0.075, reach: 0.85 },
  MovePunchA: { limb: 'LeftHandMiddle2', start: 0.47, end: 0.67, radius: 0.075, reach: 0.96 },
  MovePunchB: { limb: 'RightHandMiddle2', start: 0.27, end: 0.50, radius: 0.075, reach: 0.96 },
  MovePunchC: { limb: 'LeftHandMiddle2', start: 0.45, end: 0.65, radius: 0.075, reach: 0.96 },
  Kick: { limb: 'LeftToeBase', start: 1.10, end: 1.43, radius: 0.10, reach: 1.03, kick: true },
  RoundhouseKick: { limb: 'RightToeBase', start: 0.90, end: 1.33, radius: 0.10, reach: 1.48, kick: true },
  FlyingKneePunch: {
    limb: 'RightLeg',
    secondaryLimb: 'LeftHandMiddle2',
    start: 0.70,
    end: 1.70,
    radius: 0.14,
    reach: 1.65,
    kick: true,
  },
});

export const reactions: Readonly<Record<ReactionZone, ReactionConfig>> = Object.freeze({
  head: { clip: 'HeadHit', label: 'Head hit', stun: 310, durationMs: 1167, impulse: 1.15 },
  body: { clip: 'BodyHit', label: 'Chest hit', stun: 230, durationMs: 1333, impulse: 0.95 },
  stomach: { clip: 'BigKidneyHit', label: 'Stomach hit', stun: 230, durationMs: 1600, impulse: 0.95 },
  leg: { clip: 'LegHit', label: 'Leg hit', stun: 260, impulse: 0.7 },
});

// The baked clip includes the fall, ground hold, transition, and stand-up.
export const knockdown: Readonly<ReactionConfig> = Object.freeze({
  clip: 'Knockdown',
  label: 'Knocked down',
  stun: 310,
  durationMs: 5397,
  impulse: 1.15,
});

// Includes fall, ground pain hold, and aligned stand-up animation stitched from StandingUp.fbx.
export const kickToTheGroin: Readonly<ReactionConfig> = Object.freeze({
  clip: 'KickToTheGroin',
  label: 'Groin hit',
  stun: 310,
  durationMs: 6717,
  impulse: 0.85,
});

export const backHeadHit: Readonly<ReactionConfig> = Object.freeze({
  clip: 'BackHeadHit',
  label: 'Hit from behind',
  stun: 310,
  durationMs: 3667,
});

export const reactionClips: readonly string[] = [
  ...Object.values(reactions),
  knockdown,
  kickToTheGroin,
  backHeadHit,
].map((reaction) => reaction.clip);

export function reactionForHit(
  zone: ReactionZone,
  strike: StrikeClip,
  rearImpact = false,
): ReactionConfig {
  if (rearImpact && (zone === 'head' || strikes[strike]?.kick)) return backHeadHit;
  // Flying Knee Punch uses the full fall-down Knockdown reaction.
  if (strike === 'FlyingKneePunch') return knockdown;
  // Normal kicks to the stomach / lower torso / legs trigger Kick To The Groin.
  if (strikes[strike]?.kick && (zone === 'stomach' || zone === 'leg')) return kickToTheGroin;
  return reactions[zone];
}

// Forward travel sampled from FlyingKneePunch.fbx at eleven equally spaced times (in game units).
const flyingKneeTravel = [0, 0.632, 1.266, 1.619, 1.965, 2.204, 2.441, 2.65, 2.634, 2.639, 2.986];
const flyingKneeDuration = 2.667;

export function flyingKneeDistance(time: number): number {
  const frame = Math.max(0, Math.min(10, (time / flyingKneeDuration) * 10));
  const low = Math.floor(frame);
  const high = Math.min(low + 1, 10);
  return flyingKneeTravel[low] + (flyingKneeTravel[high] - flyingKneeTravel[low]) * (frame - low);
}

// Forward travel sampled from the FBX at eleven equally spaced times.
const backHeadTravel = [0, 0.85, 1.6, 2.21, 2.59, 2.74, 2.82, 2.83, 2.84, 2.85, 2.85];

export function backHeadDistance(time: number): number {
  const frame = Math.max(0, Math.min(10, (time * 30) / 11));
  const low = Math.floor(frame);
  const high = Math.min(low + 1, 10);
  return backHeadTravel[low] + (backHeadTravel[high] - backHeadTravel[low]) * (frame - low);
}

const hitVolumes: ReadonlyArray<[ReactionZone, string, string, number]> = [
  ['head', 'Head', 'HeadTop_End', 0.085],
  ['body', 'Spine1', 'Spine2', 0.15],
  ['stomach', 'Hips', 'Spine1', 0.15],
  ['leg', 'LeftUpLeg', 'LeftLeg', 0.085],
  ['leg', 'RightUpLeg', 'RightLeg', 0.085],
  ['leg', 'LeftLeg', 'LeftFoot', 0.065],
  ['leg', 'RightLeg', 'RightFoot', 0.065],
  ['leg', 'LeftFoot', 'LeftToeBase', 0.065],
  ['leg', 'RightFoot', 'RightToeBase', 0.065],
];

export function meleeRig<TBone extends BoneLike = BoneLike>(root: Object3DLike): MeleeRig<TBone> {
  const bones = new Map<string, TBone>();
  root.traverse((node) => {
    if (node.isBone) bones.set(node.name.replace(/^mixamorig:?/, ''), node as TBone);
  });
  const volumes: HitVolume[] = [];
  for (const [zone, startName, endName, radius] of hitVolumes) {
    const start = bones.get(startName);
    const end = bones.get(endName);
    if (start && end) volumes.push({ zone, start, end, radius });
  }
  return { bones, volumes };
}

function distanceToSegmentSquared(
  x: number,
  y: number,
  z: number,
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number {
  // Object3D matrices store the world-space bone positions in the last column.
  const dx = b[12] - a[12];
  const dy = b[13] - a[13];
  const dz = b[14] - a[14];
  const px = x - a[12];
  const py = y - a[13];
  const pz = z - a[14];
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t = lengthSquared
    ? Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / lengthSquared))
    : 0;
  return (px - t * dx) ** 2 + (py - t * dy) ** 2 + (pz - t * dz) ** 2;
}

// Test the limb's travel between rendered poses so it cannot skip a hit volume.
export function sweepHit(
  from: Vec3Like,
  to: Vec3Like,
  radius: number,
  volumes: readonly HitVolume[],
): SweepContact | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / 0.025));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + dx * t;
    const y = from.y + dy * t;
    const z = from.z + dz * t;
    let best: HitVolume | undefined;
    let bestScore = 1;
    for (const volume of volumes) {
      const distance = distanceToSegmentSquared(
        x,
        y,
        z,
        volume.start.matrixWorld.elements,
        volume.end.matrixWorld.elements,
      );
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
