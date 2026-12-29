import * as THREE from 'three';
import {
  backHeadDistance,
  backHeadHit,
  reactionForHit,
  strikes,
  sweepHit,
  type MeleeRig,
} from '../shared/melee';
import type { ContactReport, ImpactEvent, StrikeClip } from '../shared/types';
import type { World } from './world';

interface ActiveMelee {
  clip: StrikeClip;
  previousTime: number | null;
}

interface ForwardStumble {
  direction: [number, number];
  distance: number;
}

export interface CombatPeer {
  group: THREE.Group;
  meleeRig: MeleeRig<THREE.Bone>;
}

export class CombatSystem {
  pendingContact: ContactReport | null = null;
  lastImpactId: string | null = null;
  hitReaction: THREE.AnimationAction | null = null;

  private readonly impactStatus = document.getElementById('impact-status');
  private readonly meleeRay = new THREE.Raycaster();
  private readonly previousLimb = new THREE.Vector3();
  private readonly currentLimb = new THREE.Vector3();
  private readonly previousSecondaryLimb = new THREE.Vector3();
  private readonly currentSecondaryLimb = new THREE.Vector3();
  private readonly sweepStart = new THREE.Vector3();
  private readonly sweepEnd = new THREE.Vector3();
  private readonly wallOrigin = new THREE.Vector3();
  private readonly wallDirection = new THREE.Vector3();
  private readonly knockback = new THREE.Vector3();
  private readonly knockbackStep = new THREE.Vector3();

  private activeMelee: ActiveMelee | null = null;
  private contactSequence = 0;
  private forwardStumble: ForwardStumble | null = null;
  private stunUntil = 0;
  private impactStatusUntil = 0;

  constructor(private readonly world: World) {}

  beginMelee(clip: StrikeClip): void {
    this.activeMelee = { clip, previousTime: null };
  }

  acknowledgeContact(ack: number | undefined): void {
    if (this.pendingContact && ack !== undefined && this.pendingContact.id <= ack) {
      this.pendingContact = null;
    }
  }

  isStaggered(): boolean {
    return Boolean(this.hitReaction) || performance.now() < this.stunUntil;
  }

  clearHitReaction(action: THREE.AnimationAction): boolean {
    if (action !== this.hitReaction) return false;
    this.hitReaction = null;
    return true;
  }

  private lineClear(
    attackerPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    contactHeight: number,
  ): boolean {
    this.wallOrigin.set(attackerPos.x, contactHeight, attackerPos.z);
    this.wallDirection.set(targetPos.x - attackerPos.x, 0, targetPos.z - attackerPos.z);
    const distance = this.wallDirection.length();
    this.meleeRay.set(this.wallOrigin, this.wallDirection.normalize());
    this.meleeRay.far = distance;
    return this.meleeRay.intersectObjects(this.world.colliders, false).length === 0;
  }

  updateMelee(
    isAttacking: boolean,
    isMovingAttack: boolean,
    playerRoot: THREE.Object3D | null,
    localRig: MeleeRig<THREE.Bone> | null,
    attackAction: THREE.AnimationAction | null,
    baseAction: THREE.AnimationAction | null,
    peers: Map<string, CombatPeer>,
  ): void {
    if (!isAttacking || !this.activeMelee || !peers.size || !playerRoot || !localRig) return;
    const { clip, previousTime } = this.activeMelee;
    const strike = strikes[clip];
    const bone = localRig.bones.get(strike.limb);
    const secondaryBone = strike.secondaryLimb ? localRig.bones.get(strike.secondaryLimb) : undefined;
    const time = (isMovingAttack ? attackAction : baseAction)?.time ?? -1;
    if (!bone || time < 0 || (previousTime !== null && previousTime > strike.end)) return;

    bone.getWorldPosition(this.currentLimb);
    if (previousTime === null) this.previousLimb.copy(this.currentLimb);
    if (secondaryBone) {
      secondaryBone.getWorldPosition(this.currentSecondaryLimb);
      if (previousTime === null) this.previousSecondaryLimb.copy(this.currentSecondaryLimb);
    }

    if (time >= strike.start && time >= (previousTime ?? 0)) {
      const start = previousTime ?? time;
      const elapsed = Math.max(0.00001, time - start);
      const tStart = THREE.MathUtils.clamp((strike.start - start) / elapsed, 0, 1);
      const tEnd = THREE.MathUtils.clamp((strike.end - start) / elapsed, 0, 1);

      const checkSweep = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
        this.sweepStart.copy(from).lerp(to, tStart);
        this.sweepEnd.copy(from).lerp(to, tEnd);
        for (const [id, peer] of peers) {
          if (playerRoot.position.distanceToSquared(peer.group.position) > 4.5) continue;
          peer.group.updateWorldMatrix(true, true);
          const contact = sweepHit(this.sweepStart, this.sweepEnd, strike.radius, peer.meleeRig.volumes);
          if (contact && this.lineClear(playerRoot.position, peer.group.position, contact.y)) {
            this.pendingContact = {
              id: ++this.contactSequence,
              target: id,
              clip,
              zone: contact.zone,
              time: THREE.MathUtils.clamp(time, strike.start, strike.end),
            };
            this.activeMelee = null;
            return true;
          }
        }
        return false;
      };

      if (checkSweep(this.previousLimb, this.currentLimb)) return;
      if (secondaryBone && checkSweep(this.previousSecondaryLimb, this.currentSecondaryLimb)) return;
    }

    this.activeMelee.previousTime = time;
    this.previousLimb.copy(this.currentLimb);
    if (secondaryBone) this.previousSecondaryLimb.copy(this.currentSecondaryLimb);
  }

  receiveImpact(
    impact: ImpactEvent | null | undefined,
    hasPlayer: boolean,
    isRiding: boolean,
    actions: Record<string, THREE.AnimationAction>,
    cancelAttack: () => void,
    playBaseAction: (name: string, restart?: boolean) => void,
  ): void {
    if (!impact || !hasPlayer || isRiding || impact.id === this.lastImpactId) return;
    this.lastImpactId = impact.id;
    const reaction = reactionForHit(impact.zone, impact.strike, impact.rearImpact);
    if (!reaction) return;

    this.activeMelee = null;
    this.pendingContact = null;
    cancelAttack();

    const now = performance.now();
    this.stunUntil = now + Math.max(0, reaction.stun - impact.age);
    const impulse = (reaction.impulse ?? 0) * Math.exp((-7 * impact.age) / 1000);
    this.knockback.set(impact.direction[0] * impulse, 0, impact.direction[1] * impulse);
    this.forwardStumble = null;

    const action = actions[reaction.clip];
    if (action && impact.age / 1000 < action.getClip().duration) {
      this.hitReaction = action;
      playBaseAction(reaction.clip, true);
      action.time = impact.age / 1000;
      if (reaction === backHeadHit) {
        this.forwardStumble = {
          direction: impact.direction,
          distance: backHeadDistance(action.time),
        };
      }
    }

    if (this.impactStatus) {
      this.impactStatus.textContent = reaction.label;
      this.impactStatus.hidden = false;
    }
    this.impactStatusUntil = now + 1100;
  }

  updateKnockback(
    delta: number,
    playerRoot: THREE.Object3D,
    groundY: number,
  ): number {
    if (this.impactStatus && !this.impactStatus.hidden && performance.now() > this.impactStatusUntil) {
      this.impactStatus.hidden = true;
    }

    if (this.forwardStumble && this.hitReaction) {
      const distance = backHeadDistance(this.hitReaction.time);
      const step = distance - this.forwardStumble.distance;
      if (step <= 0) return groundY;
      const [dx, dz] = this.forwardStumble.direction;
      this.knockbackStep.set(dx * step, 0, dz * step);
      this.forwardStumble.distance = distance;
    } else {
      if (this.knockback.lengthSq() < 0.0004) return groundY;
      this.knockbackStep.copy(this.knockback).multiplyScalar(delta);
      this.knockback.multiplyScalar(Math.exp(-7 * delta));
    }

    const x = playerRoot.position.x + this.knockbackStep.x;
    const z = playerRoot.position.z + this.knockbackStep.z;
    const ground = this.world.findGroundHeight(x, z, groundY);
    if (ground === undefined || !this.world.canStepHorizontally(playerRoot.position, this.knockbackStep)) {
      this.knockback.set(0, 0, 0);
      this.forwardStumble = null;
      return groundY;
    }

    playerRoot.position.set(x, playerRoot.position.y + ground - groundY, z);
    return ground;
  }
}
