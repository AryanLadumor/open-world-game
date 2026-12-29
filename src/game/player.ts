import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { flyingKneeDistance, meleeRig, reactionClips, type MeleeRig } from '../shared/melee';
import type { PeerInfo, PlayerSlot, SeatId, StrikeClip } from '../shared/types';
import {
  TRANSITION_CLIPS_LIST,
  createCharacterAnimations,
  loadExtraMixamoClips,
  normalizeRemyClips,
  type CharacterAnimationSet,
} from './animations';
import {
  ASSET_PATHS,
  CLIP_SPEEDS,
  KICKS,
  MOVEMENT_CONFIG,
  MOVING_PUNCHES,
  NATURAL_CLIP_SPEEDS,
  PLAYER_HEIGHT,
  SPECIAL_ATTACKS,
  STANDING_PUNCHES,
  STATE_LABELS,
  TRANSITION_CLIPS,
} from './config';
import type { InputController } from './input';
import { LocomotionController, matchClipTimeScale } from './locomotion';
import type { World } from './world';

export interface RemotePeer extends CharacterAnimationSet {
  group: THREE.Group;
  label: THREE.Sprite;
  meleeRig: MeleeRig<THREE.Bone>;
  target: THREE.Vector3;
  yaw: number;
  seat: SeatId | null;
  baseAction: THREE.AnimationAction | null;
  overlayAction: THREE.AnimationAction | null;
  reactionId: string | null;
}

const LOCOMOTION_REGEX = /^(Lower)?(Walk|Run|Strafe|Backward)(Left|Right|Backward)?$/;
const TRANSITION_SET: ReadonlySet<string> = new Set(TRANSITION_CLIPS_LIST);

function createPlayerLabel(slot: PlayerSlot): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#193d3b';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 36px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Player ${slot}`, 128, 32);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
  sprite.position.y = 1.64;
  sprite.scale.set(0.95, 0.2375, 1);
  return sprite;
}

function applyRemoteAction(
  peer: RemotePeer,
  slotKey: 'baseAction' | 'overlayAction',
  nextAction: THREE.AnimationAction | undefined,
  clipName: string | null,
  clipTime: number,
  restart = false,
): void {
  const current = peer[slotKey];
  if (nextAction === current && !restart) return;
  const fade =
    clipName && reactionClips.includes(clipName)
      ? 0.09
      : slotKey === 'overlayAction' ||
          clipName?.startsWith('Lower') ||
          current?.getClip().name.startsWith('Lower')
        ? 0.12
        : 0.22;

  if (nextAction && clipName) {
    nextAction
      .reset()
      .setEffectiveWeight(1)
      .setEffectiveTimeScale(CLIP_SPEEDS[clipName] ?? 1)
      .play();
    nextAction.time = THREE.MathUtils.clamp(clipTime, 0, nextAction.getClip().duration);
    nextAction.fadeIn(fade);
  }
  if (current && current !== nextAction) {
    current.fadeOut(fade);
  }
  peer[slotKey] = nextAction ?? null;
}

export class PlayerSystem {
  group: THREE.Group | null = null;
  mixer: THREE.AnimationMixer | null = null;
  actions: Record<string, THREE.AnimationAction> = {};
  attackActions: Record<string, THREE.AnimationAction> = {};
  baseAction: THREE.AnimationAction | null = null;
  overlayAction: THREE.AnimationAction | null = null;
  localMeleeRig: MeleeRig<THREE.Bone> | null = null;
  currentClip = 'Idle';
  groundY = 0;

  isJumping = false;
  isAttacking = false;
  isMovingAttack = false;
  activeAttackClip: StrikeClip | '' = '';
  slot: PlayerSlot | null = null;
  placedInSlot = false;

  readonly peers = new Map<string, RemotePeer>();
  readonly locomotion = new LocomotionController(MOVEMENT_CONFIG);

  private readonly stateLabel = document.getElementById('state');
  private readonly forward = new THREE.Vector3();
  private readonly sideAxis = new THREE.Vector3();
  private readonly desiredDir = new THREE.Vector3();
  private readonly lungeStep = new THREE.Vector3();

  private remyTemplate: THREE.Object3D | null = null;
  private animations: THREE.AnimationClip[] = [];
  private lastKick: StrikeClip | '' = '';
  private lastWasPureForward = false;
  private lastWasRunning = false;
  private lungeActive = false;
  private lungeDistance = 0;
  private jumpElapsed = 0;
  private jumpDuration = 1;
  private jumpHeight = 0;

  constructor(
    private readonly world: World,
    private readonly playerFacing: THREE.Group,
    private readonly input: InputController,
  ) {}

  load(
    onReactionFinished: (action: THREE.AnimationAction) => boolean,
    onReady: () => void,
  ): void {
    new GLTFLoader().load(
      ASSET_PATHS.remy,
      async (gltf) => {
        const model = gltf.scene;
        const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
        const scale = PLAYER_HEIGHT / Math.max(size.y, 0.01);
        model.scale.setScalar(scale);
        model.updateMatrixWorld(true);

        const bounds = new THREE.Box3().setFromObject(model);
        const center = bounds.getCenter(new THREE.Vector3());
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y -= bounds.min.y;
        model.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.castShadow = true;
            node.receiveShadow = true;
          }
        });

        const root = new THREE.Group();
        this.playerFacing.add(model);
        root.add(this.playerFacing);
        this.group = root;
        this.localMeleeRig = meleeRig<THREE.Bone>(model);
        this.world.scene.add(root);

        normalizeRemyClips(gltf.animations);
        const extraClips = await loadExtraMixamoClips(model, gltf.animations);
        this.animations = [...gltf.animations, ...extraClips];
        this.remyTemplate = cloneSkinned(model);

        const animSet = createCharacterAnimations(model, this.animations);
        this.mixer = animSet.mixer;
        this.actions = animSet.actions;
        this.attackActions = animSet.attackActions;

        this.mixer.addEventListener('finished', (event) => {
          const finishedAction = event.action;
          if (onReactionFinished(finishedAction)) {
            this.setBaseAction(this.isJumping ? 'MoveJump' : this.getDesiredLocomotion());
            return;
          }
          if (finishedAction === this.actions.MoveJump) {
            this.isJumping = false;
            if (this.group) this.group.position.y = this.groundY;
          } else if (
            MOVING_PUNCHES.some((name) => finishedAction === this.attackActions[name]) ||
            [...STANDING_PUNCHES, ...KICKS, ...SPECIAL_ATTACKS].some(
              (name) => finishedAction === this.actions[name],
            )
          ) {
            if (!this.isAttacking) return;
            this.isAttacking = false;
            this.lungeActive = false;
            this.lungeDistance = 0;
            if (this.isMovingAttack) finishedAction.fadeOut(0.12);
            this.isMovingAttack = false;
          } else {
            return;
          }
          this.setBaseAction(this.getDesiredLocomotion());
        });

        this.baseAction = this.actions.Idle;
        this.baseAction.play();
        onReady();
      },
      undefined,
      (error) => {
        console.error(error);
        this.world.showError('The 3D model could not load. Please refresh the page.');
      },
    );
  }

  resetMovement(): void {
    this.locomotion.reset();
    this.lastWasPureForward = false;
    this.lastWasRunning = false;
    this.lungeActive = false;
    this.lungeDistance = 0;
  }

  getDesiredLocomotion(): string {
    const left = this.input.isActionHeld('left');
    const right = this.input.isActionHeld('right');
    const forward = this.input.isActionHeld('forward');
    const backward = this.input.isActionHeld('backward');
    const running = this.input.isRunHeld();
    const side = left === right ? '' : left ? 'Left' : 'Right';

    if (backward && !forward) return running ? 'RunBackward' : 'Backward';
    if ((forward && !backward) || side) return (running ? 'Run' : 'Walk') + side;
    if (performance.now() < this.input.turnAnimUntil) {
      return this.input.turnDirection > 0 ? 'TurnLeft' : 'TurnRight';
    }
    return 'Idle';
  }

  setBaseAction(name: string, restart = false, startTime = 0, customFade?: number): void {
    const next = this.actions[name];
    if ((this.currentClip === name && !restart) || !next) return;

    const matchPhase = LOCOMOTION_REGEX.test(name) && LOCOMOTION_REGEX.test(this.currentClip);
    const phase =
      matchPhase && this.baseAction
        ? (this.baseAction.time % this.baseAction.getClip().duration) /
          this.baseAction.getClip().duration
        : 0;

    next
      .reset()
      .setEffectiveWeight(1)
      .setEffectiveTimeScale(CLIP_SPEEDS[name] ?? 1)
      .play();
    if (matchPhase) {
      next.time = phase * next.getClip().duration;
    } else if (startTime > 0) {
      next.time = THREE.MathUtils.clamp(startTime, 0, next.getClip().duration);
    }

    if (this.baseAction && this.baseAction !== next) {
      const fade =
        customFade ??
        (reactionClips.includes(name)
          ? 0.09
          : name.startsWith('Lower') || this.currentClip.startsWith('Lower')
            ? 0.12
            : TRANSITION_SET.has(name) || TRANSITION_SET.has(this.currentClip)
              ? 0.2
              : 0.24);
      this.baseAction.crossFadeTo(next, fade, false);
    }

    this.baseAction = next;
    this.currentClip = name;
    if (this.stateLabel && STATE_LABELS[name]) {
      this.stateLabel.textContent = STATE_LABELS[name];
    }
  }

  startJump(): void {
    if (this.isAttacking) this.cancelAttack();
    if (!this.group || !this.world.mapLoaded || this.isJumping || this.isAttacking) return;
    this.isJumping = true;
    this.jumpElapsed = 0;
    this.jumpDuration = this.actions.MoveJump.getClip().duration / CLIP_SPEEDS.MoveJump;
    this.jumpHeight = MOVEMENT_CONFIG.jumpHeight;
    this.setBaseAction('MoveJump');
  }

  startPunch(beginMelee: (clip: StrikeClip) => void): void {
    const moving =
      this.input.isActionHeld('forward') !== this.input.isActionHeld('backward') ||
      this.input.isActionHeld('left') !== this.input.isActionHeld('right');
    this.isMovingAttack = moving;
    const pool = (moving ? MOVING_PUNCHES : STANDING_PUNCHES).filter(
      (name) => name !== this.activeAttackClip,
    );
    const clip = pool[Math.floor(Math.random() * pool.length)];
    this.activeAttackClip = clip;
    this.isAttacking = true;
    beginMelee(clip);

    if (moving) {
      this.setBaseAction(`Lower${this.getDesiredLocomotion()}`);
      this.overlayAction = this.attackActions[clip];
      this.overlayAction
        .reset()
        .setEffectiveWeight(1)
        .setEffectiveTimeScale(CLIP_SPEEDS[clip] ?? 1)
        .fadeIn(0.12)
        .play();
      if (this.stateLabel) this.stateLabel.textContent = 'Moving punch';
    } else {
      this.setBaseAction(clip);
    }
  }

  startKick(beginMelee: (clip: StrikeClip) => void): void {
    if (
      this.input.isActionHeld('forward') ||
      this.input.isActionHeld('backward') ||
      this.input.isActionHeld('left') ||
      this.input.isActionHeld('right')
    ) {
      return;
    }
    const pool = KICKS.filter((name) => name !== this.lastKick);
    const clip = pool[Math.floor(Math.random() * pool.length)];
    this.lastKick = clip;
    this.isAttacking = true;
    this.isMovingAttack = false;
    beginMelee(clip);
    this.setBaseAction(clip);
  }

  startSpecialAttack(beginMelee: (clip: StrikeClip) => void): void {
    // Only activates when running straight forward (Forward + Run + Special key).
    const forward = this.input.isActionHeld('forward') && !this.input.isActionHeld('backward');
    const strafe = this.input.isActionHeld('left') || this.input.isActionHeld('right');
    if (!forward || strafe || !this.input.isRunHeld() || !this.actions.FlyingKneePunch) return;

    this.locomotion.reset();
    this.activeAttackClip = 'FlyingKneePunch';
    this.isAttacking = true;
    this.isMovingAttack = false;
    this.lungeActive = true;
    this.lungeDistance = 0;
    beginMelee('FlyingKneePunch');
    this.setBaseAction('FlyingKneePunch', true, 0, 0.14);
  }

  cancelAttack(): void {
    if (!this.isAttacking) return;
    this.isAttacking = false;
    this.lungeActive = false;
    this.lungeDistance = 0;
    if (this.isMovingAttack) this.overlayAction?.fadeOut(0.12);
    this.isMovingAttack = false;
    this.setBaseAction(this.getDesiredLocomotion());
  }

  placeForNetworkSlot(): void {
    if (this.placedInSlot || !this.slot || !this.group || !this.world.mapLoaded) return;
    if (this.slot === 2) {
      const ground = this.world.findGroundHeight(0, 2.5, 0);
      if (ground !== undefined) {
        this.group.position.set(0, ground, 2.5);
        this.groundY = ground;
      }
    }
    this.placedInSlot = true;
  }

  private updateLocomotionClip(
    hasInput: boolean,
    isPureForwardWalk: boolean,
    running: boolean,
    desired: string,
    currentSpeed: number,
  ): void {
    const clipTime = this.baseAction?.time ?? 0;

    if (hasInput) {
      const isPureForward = isPureForwardWalk || (running && desired === 'Run');
      this.lastWasPureForward = isPureForward;
      this.lastWasRunning = running && desired === 'Run';

      if (this.currentClip === 'StartWalking') {
        if (isPureForwardWalk && clipTime < TRANSITION_CLIPS.startWalkExit) {
          return;
        }
        this.setBaseAction(desired, false, 0, 0.24);
        return;
      }

      if (
        isPureForwardWalk &&
        this.actions.StartWalking &&
        currentSpeed < 0.45 &&
        (this.currentClip === 'Idle' ||
          this.currentClip === 'TurnLeft' ||
          this.currentClip === 'TurnRight' ||
          this.currentClip === 'StopWalking' ||
          this.currentClip === 'RunToStop')
      ) {
        this.setBaseAction('StartWalking', false, TRANSITION_CLIPS.startWalkEntry, 0.18);
        return;
      }

      this.setBaseAction(desired);
      return;
    }

    // No movement keys held: play smooth stopping transition clips where appropriate.
    if (this.currentClip === 'StartWalking') {
      if (clipTime >= 0.85 && this.actions.StopWalking) {
        this.setBaseAction('StopWalking', false, TRANSITION_CLIPS.stopWalkEntry, 0.2);
      } else {
        this.setBaseAction(desired, false, 0, 0.22);
      }
      return;
    }

    if (this.currentClip === 'RunToStop') {
      if (clipTime >= TRANSITION_CLIPS.runToStopExit) {
        this.setBaseAction('Idle', false, 0, 0.26);
      }
      return;
    }

    if (this.currentClip === 'StopWalking') {
      if (clipTime >= TRANSITION_CLIPS.stopWalkExit) {
        this.setBaseAction('Idle', false, 0, 0.25);
      }
      return;
    }

    if (
      (this.currentClip === 'Run' || (this.lastWasRunning && currentSpeed > 2.0)) &&
      this.lastWasPureForward &&
      this.actions.RunToStop
    ) {
      this.lastWasRunning = false;
      this.lastWasPureForward = false;
      this.setBaseAction('RunToStop', false, TRANSITION_CLIPS.runToStopEntry, 0.16);
      return;
    }

    if (
      this.currentClip === 'Walk' &&
      this.lastWasPureForward &&
      currentSpeed > 0.5 &&
      this.actions.StopWalking
    ) {
      this.lastWasPureForward = false;
      this.setBaseAction('StopWalking', false, TRANSITION_CLIPS.stopWalkEntry, 0.22);
      return;
    }

    this.lastWasPureForward = false;
    this.lastWasRunning = false;
    this.setBaseAction(desired);
  }

  updateOnFoot(delta: number, isStaggered: boolean): void {
    if (!this.group) return;
    const left = this.input.isActionHeld('left');
    const right = this.input.isActionHeld('right');
    const forward = this.input.isActionHeld('forward') && !this.input.isActionHeld('backward');
    const backward = this.input.isActionHeld('backward') && !this.input.isActionHeld('forward');
    const strafe = (left ? 1 : 0) - (right ? 1 : 0);
    const running = this.input.isRunHeld();
    const hasInput = Boolean(forward || backward || strafe);
    const isPureForwardWalk = forward && !backward && !strafe && !running;

    if (this.isAttacking && this.isMovingAttack && !hasInput) {
      this.cancelAttack();
    }

    if (isStaggered) {
      this.resetMovement();
    }

    if (this.isJumping) {
      this.jumpElapsed = Math.min(this.jumpElapsed + delta, this.jumpDuration);
    }
    const jumpProgress = this.jumpElapsed / this.jumpDuration;
    const jumpOffset = this.isJumping ? this.jumpHeight * Math.sin(Math.PI * jumpProgress) : 0;
    this.group.position.y = this.groundY + jumpOffset;

    let currentSpeed = this.locomotion.horizontalSpeed;
    if (this.lungeActive && this.isAttacking && this.currentClip === 'FlyingKneePunch' && this.baseAction) {
      if (this.world.mapLoaded && !isStaggered) {
        const traveled = flyingKneeDistance(this.baseAction.time);
        const stepDist = traveled - this.lungeDistance;
        this.lungeDistance = traveled;
        if (stepDist > 0) {
          this.forward.set(Math.sin(this.group.rotation.y), 0, Math.cos(this.group.rotation.y));
          this.lungeStep.copy(this.forward).multiplyScalar(stepDist);
          const nextX = this.group.position.x + this.lungeStep.x;
          const nextZ = this.group.position.z + this.lungeStep.z;
          const ground = this.world.findGroundHeight(nextX, nextZ, this.groundY);
          if (ground !== undefined && this.world.canStepHorizontally(this.group.position, this.lungeStep)) {
            this.group.position.x = nextX;
            this.group.position.z = nextZ;
            this.groundY = THREE.MathUtils.lerp(this.groundY, ground, Math.min(1, delta * 12));
            this.group.position.y = this.groundY + jumpOffset;
          }
        }
      }
      currentSpeed = 0;
    } else if (this.world.mapLoaded && !isStaggered) {
      this.forward.set(Math.sin(this.group.rotation.y), 0, Math.cos(this.group.rotation.y));
      this.sideAxis.set(Math.cos(this.group.rotation.y), 0, -Math.sin(this.group.rotation.y));
      this.desiredDir
        .set(0, 0, 0)
        .addScaledVector(this.forward, forward ? 1 : backward ? -1 : 0)
        .addScaledVector(this.sideAxis, strafe);

      const targetSpeed = hasInput
        ? this.locomotion.targetSpeedFor(Number(forward), Number(backward), strafe, running)
        : 0;

      const result = this.locomotion.step(
        delta,
        this.group.position,
        this.groundY,
        this.desiredDir,
        targetSpeed,
        running,
        hasInput,
        (origin, step) => this.world.canStepHorizontally(origin, step),
        (x, z, y) => this.world.findGroundHeight(x, z, y),
      );
      this.groundY = result.groundY;
      currentSpeed = result.speed;
      this.group.position.y = this.groundY + jumpOffset;
    }

    if (!this.isJumping && !isStaggered) {
      const desired = this.getDesiredLocomotion();
      if (this.isAttacking && this.isMovingAttack) {
        this.setBaseAction(`Lower${desired}`);
      } else if (!this.isAttacking) {
        this.updateLocomotionClip(hasInput, isPureForwardWalk, running, desired, currentSpeed);
      }
    }

    // Match leg playback speed to actual ground speed so feet stay planted on the street.
    if (this.baseAction && LOCOMOTION_REGEX.test(this.currentClip)) {
      const matched = matchClipTimeScale(
        this.currentClip,
        currentSpeed,
        NATURAL_CLIP_SPEEDS,
        CLIP_SPEEDS[this.currentClip] ?? 1,
      );
      this.baseAction.setEffectiveTimeScale(matched);
    }

    if (this.isJumping && this.jumpElapsed >= this.jumpDuration) {
      this.isJumping = false;
    }
  }

  syncPeers(peersList: PeerInfo[]): void {
    const activeIds = new Set(peersList.map((peer) => peer.id));
    for (const [id, peer] of this.peers) {
      if (!activeIds.has(id)) {
        peer.mixer.stopAllAction();
        peer.label.material.map?.dispose();
        peer.label.material.dispose();
        this.world.scene.remove(peer.group);
        this.peers.delete(id);
      }
    }

    if (!this.remyTemplate || !this.world.mapLoaded) return;
    for (const { id, slot, state } of peersList) {
      let peer = this.peers.get(id);
      if (!peer) {
        const model = cloneSkinned(this.remyTemplate);
        const group = new THREE.Group();
        const label = createPlayerLabel(slot);
        group.add(model, label);
        group.position.fromArray(state.position);
        group.rotation.y = state.yaw;
        this.world.scene.add(group);
        peer = {
          group,
          label,
          ...createCharacterAnimations(model, this.animations),
          meleeRig: meleeRig<THREE.Bone>(model),
          target: new THREE.Vector3(),
          yaw: state.yaw,
          seat: state.seat,
          baseAction: null,
          overlayAction: null,
          reactionId: null,
        };
        this.peers.set(id, peer);
      }

      peer.seat = state.seat;
      peer.target.fromArray(state.position);
      peer.yaw = state.yaw;

      const baseName = Object.hasOwn(peer.actions, state.base) ? state.base : 'Idle';
      const overlayName =
        state.overlay && Object.hasOwn(peer.attackActions, state.overlay) ? state.overlay : null;
      const restartReaction = reactionClips.includes(baseName) && peer.reactionId !== state.reactionId;

      applyRemoteAction(peer, 'baseAction', peer.actions[baseName], baseName, state.baseTime, restartReaction);
      peer.reactionId = state.reactionId;
      applyRemoteAction(
        peer,
        'overlayAction',
        overlayName ? peer.attackActions[overlayName] : undefined,
        overlayName,
        state.overlayTime,
      );
    }
  }
}
