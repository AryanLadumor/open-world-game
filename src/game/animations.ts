import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { reactionClips } from '../shared/melee';
import {
  EXTRA_ANIMATION_PATHS,
  KICKS,
  MOVING_PUNCHES,
  SPECIAL_ATTACKS,
  STANDING_PUNCHES,
  STANDING_UP_ANIMATION_PATH,
  VEHICLE_CLIPS,
} from './config';

export interface CharacterAnimationSet {
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  attackActions: Record<string, THREE.AnimationAction>;
}

export const TRANSITION_CLIPS_LIST = ['StartWalking', 'StopWalking', 'RunToStop'] as const;

const UPPER_BODY_BONES =
  /^mixamorig(?:Spine|Neck|Head|Left(?:Shoulder|Arm|ForeArm|Hand)|Right(?:Shoulder|Arm|ForeArm|Hand))/;
const ARM_BONES = /^mixamorig(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand)/;

function findHipTrack(
  clip: THREE.AnimationClip | undefined,
  property: 'position' | 'quaternion',
): THREE.KeyframeTrack | undefined {
  return clip?.tracks.find(
    (track) => /^mixamorigHips(?:_\d+)?\./.test(track.name) && track.name.endsWith(`.${property}`),
  );
}

// Removes baked horizontal travel from locomotion/action clips so code controls movement.
export function normalizeRemyClips(clips: THREE.AnimationClip[]): void {
  const idleHipPos = findHipTrack(
    clips.find((clip) => clip.name === 'Idle'),
    'position',
  );
  if (!idleHipPos) throw new Error('Remy idle hip track was not found');
  const restPos = idleHipPos.values.slice(0, 3);

  for (const clip of clips) {
    if (reactionClips.includes(clip.name) || VEHICLE_CLIPS.includes(clip.name)) continue;

    const hipPos = findHipTrack(clip, 'position');
    if (!hipPos) throw new Error(`Remy ${clip.name} hip track was not found`);

    if (clip.name !== 'Idle') {
      const values = hipPos.values;
      const first = values.slice(0, 3);
      const count = hipPos.times.length;
      const last = values.slice((count - 1) * 3, count * 3);
      const span = hipPos.times[count - 1] - hipPos.times[0];

      for (let i = 0; i < count; i++) {
        const progress = span > 0 ? (hipPos.times[i] - hipPos.times[0]) / span : 0;
        for (let axis = 0; axis < 3; axis++) {
          if (clip.name === 'MoveJump' && axis === 2) {
            values[i * 3 + axis] = restPos[axis];
            continue;
          }
          const drift = axis === 2 ? 0 : (last[axis] - first[axis]) * progress;
          values[i * 3 + axis] = restPos[axis] + values[i * 3 + axis] - first[axis] - drift;
        }
      }
    }

    if (clip.name === 'TurnLeft' || clip.name === 'TurnRight') {
      const hipRot = findHipTrack(clip, 'quaternion');
      if (hipRot) {
        const firstRot = hipRot.values.slice(0, 4);
        for (let i = 0; i < hipRot.times.length; i++) {
          hipRot.values.set(firstRot, i * 4);
        }
      }
    }

    clip.resetDuration();
  }
}

function retargetMixamoFbxClip(
  clipName: string,
  fbxRoot: THREE.Object3D,
  targetRoot: THREE.Object3D,
  idleClip: THREE.AnimationClip,
  referenceFbxHipY?: number,
): THREE.AnimationClip | null {
  const sourceClip = fbxRoot.animations[0];
  if (!sourceClip) return null;

  const idleHipPos = findHipTrack(idleClip, 'position');
  if (!idleHipPos) return null;
  const idleHipTrackName = idleHipPos.name;
  const restHip = [idleHipPos.values[0], idleHipPos.values[1], idleHipPos.values[2]] as const;
  const targetHipHeight = Math.abs(restHip[2]);

  // Map target skeleton bones (stripped of Mixamo prefix / colon) to their rest quats & names.
  const targetBones = new Map<string, { trackBase: string; restQuat: THREE.Quaternion; parentQuatInv: THREE.Quaternion }>();
  targetRoot.traverse((node) => {
    if (!(node instanceof THREE.Bone)) return;
    const clean = node.name.replace(/^mixamorig\d*:?/, '');
    const trackBase = node.name.replace(/:/g, '');
    const parentQuatInv = node.parent
      ? node.parent.quaternion.clone().invert()
      : new THREE.Quaternion();
    targetBones.set(clean, { trackBase, restQuat: node.quaternion.clone(), parentQuatInv });
  });

  // Map source FBX bone rest quaternions for exact local rest-pose retargeting.
  const fbxRestQuats = new Map<string, THREE.Quaternion>();
  fbxRoot.traverse((node) => {
    if (!(node instanceof THREE.Bone)) return;
    const clean = node.name.replace(/^mixamorig\d*:?/, '');
    fbxRestQuats.set(clean, node.quaternion.clone());
  });

  const fbxHipPos = sourceClip.tracks.find((track) => /Hips\.position$/i.test(track.name));
  const fbxHipHeight = referenceFbxHipY ?? (fbxHipPos ? Math.max(1, Math.abs(fbxHipPos.values[1])) : 100);
  const hipRatio = targetHipHeight / fbxHipHeight;

  const targetHips = targetBones.get('Hips');
  if (!targetHips) return null;
  const armQuatInv = targetHips.parentQuatInv;

  const newTracks: THREE.KeyframeTrack[] = [];
  const tempQuat = new THREE.Quaternion();
  const prevQuat = new THREE.Quaternion();
  const outQuat = new THREE.Quaternion();

  for (const track of sourceClip.tracks) {
    const dotIdx = track.name.lastIndexOf('.');
    if (dotIdx === -1) continue;
    const rawBone = track.name.slice(0, dotIdx);
    const property = track.name.slice(dotIdx + 1);
    const clean = rawBone.replace(/^mixamorig\d*:?/, '');
    const targetInfo = targetBones.get(clean);
    if (!targetInfo) continue;

    if (property === 'quaternion') {
      const fbxRest = fbxRestQuats.get(clean);
      const offsetQuat =
        clean === 'Hips'
          ? armQuatInv
          : fbxRest
            ? targetInfo.restQuat.clone().multiply(fbxRest.clone().invert())
            : null;
      if (!offsetQuat) continue;

      const count = track.times.length;
      const values = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        tempQuat.set(
          track.values[i * 4],
          track.values[i * 4 + 1],
          track.values[i * 4 + 2],
          track.values[i * 4 + 3],
        );
        outQuat.copy(offsetQuat).multiply(tempQuat);
        // Keep consecutive quaternions in the same hemisphere so blending never flips 360°.
        if (i > 0 && prevQuat.dot(outQuat) < 0) {
          outQuat.set(-outQuat.x, -outQuat.y, -outQuat.z, -outQuat.w);
        }
        prevQuat.copy(outQuat);
        values[i * 4] = outQuat.x;
        values[i * 4 + 1] = outQuat.y;
        values[i * 4 + 2] = outQuat.z;
        values[i * 4 + 3] = outQuat.w;
      }
      newTracks.push(new THREE.QuaternionKeyframeTrack(`${targetInfo.trackBase}.quaternion`, track.times.slice(), values));
    } else if (property === 'position' && clean === 'Hips') {
      const count = track.times.length;
      const values = new Float32Array(count * 3);
      const baseFbxY = referenceFbxHipY ?? track.values[1];
      for (let i = 0; i < count; i++) {
        // Keep the hips centered in place; keep scaled vertical bounce relative to Idle.
        const dy = (track.values[i * 3 + 1] - baseFbxY) * hipRatio;
        values[i * 3] = restHip[0];
        values[i * 3 + 1] = restHip[1];
        values[i * 3 + 2] = restHip[2] - dy;
      }
      newTracks.push(new THREE.VectorKeyframeTrack(idleHipTrackName, track.times.slice(), values));
    }
  }

  if (newTracks.length === 0) return null;
  const clip = new THREE.AnimationClip(clipName, sourceClip.duration, newTracks);
  clip.resetDuration();
  return clip;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function sampleQuatTrack(
  track: THREE.KeyframeTrack,
  time: number,
  target: THREE.Quaternion,
): THREE.Quaternion {
  const times = track.times;
  const clamped = THREE.MathUtils.clamp(time, times[0], times[times.length - 1]);
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (times[mid] <= clamped) low = mid;
    else high = mid;
  }
  const span = times[high] - times[low];
  const alpha = span > 0 ? (clamped - times[low]) / span : 0;
  const qa = new THREE.Quaternion(
    track.values[low * 4],
    track.values[low * 4 + 1],
    track.values[low * 4 + 2],
    track.values[low * 4 + 3],
  );
  const qb = new THREE.Quaternion(
    track.values[high * 4],
    track.values[high * 4 + 1],
    track.values[high * 4 + 2],
    track.values[high * 4 + 3],
  );
  return target.copy(qa).slerp(qb, alpha);
}

function sampleHipY(track: THREE.KeyframeTrack, time: number): number {
  const times = track.times;
  const clamped = THREE.MathUtils.clamp(time, times[0], times[times.length - 1]);
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (times[mid] <= clamped) low = mid;
    else high = mid;
  }
  const span = times[high] - times[low];
  const alpha = span > 0 ? (clamped - times[low]) / span : 0;
  return THREE.MathUtils.lerp(track.values[low * 3 + 1], track.values[high * 3 + 1], alpha);
}

/**
 * Stitches KickToTheGroin and StandingUp (raw FBX space) into a single seamless clip:
 * 1) Rotates KickToTheGroin start to face straight forward (+Z).
 * 2) Aligns StandingUp's ground torso direction to KickToTheGroin's end pose so the
 *    body stays pinned on the street with no spinning/teleporting at the seam.
 * 3) Smoothly blends all bones across a 0.55 s ground overlap.
 * 4) Unwinds the yaw offset back to 0° while rising so the end matches Idle facing.
 */
function stitchGroinAndStandUp(groinFbx: THREE.Object3D, standFbx: THREE.Object3D): THREE.AnimationClip | null {
  const groinClip = groinFbx.animations[0];
  const standClip = standFbx.animations[0];
  if (!groinClip || !standClip) return null;

  const groinHipPos = groinClip.tracks.find((t) => /Hips\.position$/i.test(t.name));
  const groinHipRot = groinClip.tracks.find((t) => /Hips\.quaternion$/i.test(t.name));
  const standHipPos = standClip.tracks.find((t) => /Hips\.position$/i.test(t.name));
  const standHipRot = standClip.tracks.find((t) => /Hips\.quaternion$/i.test(t.name));
  if (!groinHipPos || !groinHipRot || !standHipPos || !standHipRot) return null;

  const gDur = groinClip.duration; // ~3.467 s
  const overlap = 0.55;
  const standStart = 0.6;
  const standEnd = Math.min(standClip.duration, 4.4);
  const standSpan = standEnd - standStart; // ~3.80 s
  const blendStart = gDur - overlap;
  const totalDur = blendStart + standSpan; // ~6.717 s
  const fps = 30;
  const frameCount = Math.round(totalDur * fps) + 1;

  // Normalize KickToTheGroin to start facing +Z.
  const qG0 = sampleQuatTrack(groinHipRot, 0, new THREE.Quaternion());
  const g0Fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(qG0);
  const gYawFix = -Math.atan2(g0Fwd.x, g0Fwd.z);
  const qGYaw = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, gYawFix);

  // Align StandingUp's ground torso direction (horizontal Hips up vector) to KickToTheGroin's end.
  const qGEnd = qGYaw.clone().multiply(sampleQuatTrack(groinHipRot, gDur, new THREE.Quaternion()));
  const gEndUp = new THREE.Vector3(0, 1, 0).applyQuaternion(qGEnd);
  const qS0 = sampleQuatTrack(standHipRot, standStart, new THREE.Quaternion());
  const s0Up = new THREE.Vector3(0, 1, 0).applyQuaternion(qS0);
  let sYawAlign = Math.atan2(gEndUp.x, gEndUp.z) - Math.atan2(s0Up.x, s0Up.z);
  while (sYawAlign > Math.PI) sYawAlign -= Math.PI * 2;
  while (sYawAlign < -Math.PI) sYawAlign += Math.PI * 2;

  const groinQuatByBone = new Map<string, THREE.KeyframeTrack>();
  const standQuatByBone = new Map<string, THREE.KeyframeTrack>();
  const boneNames = new Map<string, string>();

  for (const track of groinClip.tracks) {
    if (!track.name.endsWith('.quaternion')) continue;
    const raw = track.name.slice(0, -'.quaternion'.length);
    const clean = raw.replace(/^mixamorig\d*:?/, '');
    groinQuatByBone.set(clean, track);
    boneNames.set(clean, raw);
  }
  for (const track of standClip.tracks) {
    if (!track.name.endsWith('.quaternion')) continue;
    const raw = track.name.slice(0, -'.quaternion'.length);
    const clean = raw.replace(/^mixamorig\d*:?/, '');
    standQuatByBone.set(clean, track);
    if (!boneNames.has(clean)) boneNames.set(clean, raw);
  }

  const times = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) times[i] = Math.min(totalDur, i / fps);

  const outTracks: THREE.KeyframeTrack[] = [];
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion();
  const qOut = new THREE.Quaternion();
  const qPrev = new THREE.Quaternion();

  for (const [clean, rawName] of boneNames) {
    const gTrack = groinQuatByBone.get(clean);
    const sTrack = standQuatByBone.get(clean);
    if (!gTrack && !sTrack) continue;
    const isHips = clean === 'Hips';
    const values = new Float32Array(frameCount * 4);

    for (let i = 0; i < frameCount; i++) {
      const t = times[i];
      if (t <= blendStart) {
        sampleQuatTrack(gTrack ?? sTrack!, t, qOut);
        if (isHips && gTrack) qOut.premultiply(qGYaw);
      } else if (t < gDur) {
        const alpha = THREE.MathUtils.smoothstep(t, blendStart, gDur);
        const sTime = standStart + (t - blendStart);
        sampleQuatTrack(gTrack ?? sTrack!, t, qa);
        sampleQuatTrack(sTrack ?? gTrack!, sTime, qb);
        if (isHips) {
          if (gTrack) qa.premultiply(qGYaw);
          if (sTrack) {
            qYaw.setFromAxisAngle(Y_AXIS, sYawAlign);
            qb.premultiply(qYaw);
          }
        }
        qOut.copy(qa).slerp(qb, alpha);
      } else {
        const localStandT = t - blendStart;
        const sTime = standStart + localStandT;
        sampleQuatTrack(sTrack ?? gTrack!, sTime, qOut);
        if (isHips && sTrack) {
          // Stay pinned on the ground early, then smoothly turn forward (+Z) while standing up.
          const unwind = THREE.MathUtils.smoothstep(localStandT, 1.0, 3.4);
          qYaw.setFromAxisAngle(Y_AXIS, sYawAlign * (1 - unwind));
          qOut.premultiply(qYaw);
        }
      }

      if (i > 0 && qPrev.dot(qOut) < 0) {
        qOut.set(-qOut.x, -qOut.y, -qOut.z, -qOut.w);
      }
      qPrev.copy(qOut);
      values[i * 4] = qOut.x;
      values[i * 4 + 1] = qOut.y;
      values[i * 4 + 2] = qOut.z;
      values[i * 4 + 3] = qOut.w;
    }

    outTracks.push(new THREE.QuaternionKeyframeTrack(`${rawName}.quaternion`, times.slice(), values));
  }

  // Stitch vertical hip height smoothly across the seam (horizontal travel is locked in retarget).
  const hipValues = new Float32Array(frameCount * 3);
  for (let i = 0; i < frameCount; i++) {
    const t = times[i];
    let y: number;
    if (t <= blendStart) {
      y = sampleHipY(groinHipPos, t);
    } else if (t < gDur) {
      const alpha = THREE.MathUtils.smoothstep(t, blendStart, gDur);
      y = THREE.MathUtils.lerp(sampleHipY(groinHipPos, t), sampleHipY(standHipPos, standStart + (t - blendStart)), alpha);
    } else {
      y = sampleHipY(standHipPos, standStart + (t - blendStart));
    }
    hipValues[i * 3 + 1] = y;
  }
  outTracks.push(new THREE.VectorKeyframeTrack(groinHipPos.name, times.slice(), hipValues));

  const stitched = new THREE.AnimationClip('KickToTheGroin', totalDur, outTracks);
  stitched.resetDuration();
  return stitched;
}

export async function loadExtraMixamoClips(
  targetRoot: THREE.Object3D,
  baseClips: THREE.AnimationClip[],
): Promise<THREE.AnimationClip[]> {
  const idleClip = baseClips.find((clip) => clip.name === 'Idle');
  if (!idleClip) return [];

  const loader = new FBXLoader();
  const entries = Object.entries(EXTRA_ANIMATION_PATHS) as Array<[string, string]>;
  const [rawLoaded, standingUpFbx] = await Promise.all([
    Promise.all(
      entries.map(async ([clipName, url]) => {
        try {
          const fbx = await loader.loadAsync(url);
          return { clipName, fbx };
        } catch (error) {
          console.warn(`Could not load extra animation ${clipName}`, error);
          return null;
        }
      }),
    ),
    loader.loadAsync(STANDING_UP_ANIMATION_PATH).catch((error) => {
      console.warn('Could not load extra animation StandingUp', error);
      return null;
    }),
  ]);

  // Anchor vertical hip height to StartWalking's standing first frame across all clips.
  const startEntry = rawLoaded.find((item) => item?.clipName === 'StartWalking');
  const startHipPos = startEntry?.fbx.animations[0]?.tracks.find((track) =>
    /Hips\.position$/i.test(track.name),
  );
  const referenceFbxHipY = startHipPos ? Math.max(1, Math.abs(startHipPos.values[1])) : undefined;

  const clips: THREE.AnimationClip[] = [];
  for (const item of rawLoaded) {
    if (!item) continue;
    let sourceFbx = item.fbx;
    if (item.clipName === 'KickToTheGroin' && standingUpFbx) {
      const stitched = stitchGroinAndStandUp(item.fbx, standingUpFbx);
      if (stitched) {
        sourceFbx = item.fbx.clone(false);
        sourceFbx.animations = [stitched];
        // Re-attach original bone hierarchy so retargetMixamoFbxClip reads FBX rest quaternions.
        sourceFbx.children = item.fbx.children;
      }
    }
    const clip = retargetMixamoFbxClip(
      item.clipName,
      sourceFbx,
      targetRoot,
      idleClip,
      referenceFbxHipY,
    );
    if (clip) clips.push(clip);
  }
  return clips;
}

function buildPassengerAction(
  mixer: THREE.AnimationMixer,
  clips: THREE.AnimationClip[],
): THREE.AnimationAction {
  const driving = clips.find((clip) => clip.name === 'Driving');
  const idle = clips.find((clip) => clip.name === 'Idle');
  if (!driving || !idle) {
    throw new Error('Driving and Idle clips are required to build Passenger pose');
  }

  // Keep the seated lower body and let the passenger's arms rest.
  const tracks = driving.tracks.filter((track) => !ARM_BONES.test(track.name));
  for (const track of idle.tracks.filter((item) => ARM_BONES.test(item.name))) {
    const relaxed = track.clone();
    relaxed.times = relaxed.times.slice(0, 1);
    relaxed.values = relaxed.values.slice(0, track.getValueSize());
    tracks.push(relaxed);
  }
  return mixer.clipAction(new THREE.AnimationClip('Passenger', driving.duration, tracks));
}

export function createCharacterAnimations(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
): CharacterAnimationSet {
  const mixer = new THREE.AnimationMixer(root);
  const actions: Record<string, THREE.AnimationAction> = {};
  const attackActions: Record<string, THREE.AnimationAction> = {};

  for (const clip of clips) {
    if (
      !MOVING_PUNCHES.includes(clip.name as (typeof MOVING_PUNCHES)[number]) &&
      clip.name !== 'WalkingBackward'
    ) {
      actions[clip.name] = mixer.clipAction(clip);
    }
  }

  actions.Passenger = buildPassengerAction(mixer, clips);

  for (const side of ['Left', 'Right'] as const) {
    const baseRun = clips.find((clip) => clip.name === `Run${side}`);
    if (!baseRun) continue;
    const strafe = baseRun.clone();
    strafe.name = `Strafe${side}`;
    actions[strafe.name] = mixer.clipAction(strafe);
  }

  // Use the dedicated Mixamo WalkingBackward clip when loaded; otherwise fall back to RunBackward.
  const dedicatedBackward = clips.find((clip) => clip.name === 'WalkingBackward');
  const runBackward = clips.find((clip) => clip.name === 'RunBackward');
  if (!dedicatedBackward && !runBackward) throw new Error('Backward clip was not found');
  const backward = (dedicatedBackward ?? runBackward!).clone();
  backward.name = 'Backward';
  actions.Backward = mixer.clipAction(backward);

  for (const name of [
    'Walk',
    'Run',
    'WalkLeft',
    'WalkRight',
    'RunLeft',
    'RunRight',
    'Backward',
    'RunBackward',
  ]) {
    const source = name === 'Backward' ? backward : clips.find((clip) => clip.name === name);
    if (!source) continue;
    const lower = new THREE.AnimationClip(
      `Lower${name}`,
      source.duration,
      source.tracks.filter((track) => !UPPER_BODY_BONES.test(track.name)).map((t) => t.clone()),
    );
    actions[lower.name] = mixer.clipAction(lower);
  }

  for (const name of MOVING_PUNCHES) {
    const source = clips.find((clip) => clip.name === name);
    if (!source) continue;
    const upper = new THREE.AnimationClip(
      `${name}Upper`,
      source.duration,
      source.tracks.filter((track) => UPPER_BODY_BONES.test(track.name)).map((t) => t.clone()),
    );
    const action = mixer.clipAction(upper);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    attackActions[name] = action;
  }

  const oneShotNames = [
    'MoveJump',
    'EnteringCar',
    'ExitingCar',
    ...TRANSITION_CLIPS_LIST,
    ...STANDING_PUNCHES,
    ...KICKS,
    ...SPECIAL_ATTACKS,
    ...reactionClips.filter((name) => Boolean(actions[name])),
  ];
  for (const name of oneShotNames) {
    if (actions[name]) {
      actions[name].setLoop(THREE.LoopOnce, 1);
      actions[name].clampWhenFinished = true;
    }
  }

  return { mixer, actions, attackActions };
}
