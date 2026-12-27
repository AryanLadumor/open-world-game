import * as THREE from 'three';
import { reactionClips } from '../shared/melee';
import { KICKS, MOVING_PUNCHES, STANDING_PUNCHES, VEHICLE_CLIPS } from './config';

export interface CharacterAnimationSet {
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  attackActions: Record<string, THREE.AnimationAction>;
}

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
        const progress = (hipPos.times[i] - hipPos.times[0]) / span;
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
    if (!MOVING_PUNCHES.includes(clip.name as (typeof MOVING_PUNCHES)[number])) {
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

  const runBackward = clips.find((clip) => clip.name === 'RunBackward');
  if (!runBackward) throw new Error('RunBackward clip was not found');
  const backward = runBackward.clone();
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
    ...STANDING_PUNCHES,
    ...KICKS,
    ...reactionClips.filter((name) => Boolean(actions[name])),
  ];
  for (const name of oneShotNames) {
    actions[name]?.setLoop(THREE.LoopOnce, 1);
    if (actions[name]) actions[name].clampWhenFinished = true;
  }

  return { mixer, actions, attackActions };
}
