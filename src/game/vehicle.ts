import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { computeBoundsTree } from 'three-mesh-bvh';
import type { MeleeRig } from '../shared/melee';
import type { CarState, PeerInfo, SeatId, ServerPlayerSnapshot } from '../shared/types';
import { ASSET_PATHS, BENTLEY_SPAWN, PLAYER_HEIGHT, REAL_ADULT_HEIGHT_M, SEAT_NAMES } from './config';
import type { World } from './world';

type GeometryWithBVH = THREE.BufferGeometry & {
  computeBoundsTree?: typeof computeBoundsTree;
};

export interface RideState {
  seat: SeatId;
  outside: THREE.Vector3;
  startYaw: number;
}

export interface VehiclePeer {
  seat: SeatId | null;
  baseAction: THREE.AnimationAction | null;
}

export interface DriveControls {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
}

type SavedArmPose = Array<[THREE.Bone, THREE.Quaternion]>;

const DOWN = new THREE.Vector3(0, -1, 0);

export class VehicleSystem {
  bentley: THREE.Group | null = null;
  cabin: THREE.Object3D | null = null;
  streetMeshes: THREE.Object3D[] = [];
  ride: RideState | null = null;
  carSpeed = 0;

  private readonly doors = new Map<SeatId, THREE.Object3D>();
  private readonly savedGrips = new WeakMap<object, SavedArmPose>();
  private readonly doorPrompt = document.getElementById('door-prompt');
  private readonly carRay = new THREE.Raycaster();
  private readonly probe = new THREE.Vector3();
  private readonly rayDirection = new THREE.Vector3();
  private readonly approach = new THREE.Vector3();
  private readonly destination = new THREE.Vector3();

  private networkCar: CarState | null = null;
  private otherRiders: ServerPlayerSnapshot[] = [];

  constructor(private readonly world: World) {}

  isSeated(currentClip: string): boolean {
    return currentClip === 'Driving' || currentClip === 'Passenger';
  }

  getCarState(): CarState | null {
    if (!this.bentley || this.ride?.seat !== 'RF') return null;
    const [x, y, z] = this.bentley.position.toArray();
    return [x, y, z, this.bentley.rotation.y, this.carSpeed];
  }

  parkBentley(groundRefY: number): void {
    const { x, z, yaw } = BENTLEY_SPAWN;
    const ground = this.world.findGroundHeight(x, z, groundRefY);
    if (ground === undefined) {
      console.error('No street surface at the Bentley parking spot');
      return;
    }

    new GLTFLoader().load(
      ASSET_PATHS.bentley,
      ({ scene: car }) => {
        // The car asset uses metres. Remy's 1.38-unit model represents a 1.75 m adult.
        car.scale.setScalar(PLAYER_HEIGHT / REAL_ADULT_HEIGHT_M);
        const bounds = new THREE.Box3().setFromObject(car);
        const center = bounds.getCenter(new THREE.Vector3());
        car.position.set(-center.x, -bounds.min.y, -center.z);

        const parked = new THREE.Group();
        this.bentley = parked;
        this.cabin = car;
        this.streetMeshes = this.world.colliders.slice();

        for (const seat of SEAT_NAMES) {
          const door = car.getObjectByName(`Door_${seat}`);
          if (!door) continue;
          const box = new THREE.Box3();
          for (const part of door.children) {
            if (!(part instanceof THREE.Mesh)) continue;
            part.geometry.computeBoundingBox();
            if (part.geometry.boundingBox) box.union(part.geometry.boundingBox);
          }
          door.position.set(
            (box.min.x + box.max.x) / 2,
            0,
            seat[1] === 'F' ? box.min.z : box.max.z,
          );
          for (const part of door.children) part.position.sub(door.position);
          this.doors.set(seat, door);
        }

        parked.name = 'Parked Bentley';
        parked.position.set(x, ground, z);
        parked.rotation.y = yaw;
        parked.add(car);
        this.world.scene.add(parked);
        parked.updateMatrixWorld(true);

        car.traverse((part) => {
          if (!(part instanceof THREE.Mesh)) return;
          const mat = Array.isArray(part.material) ? part.material[0] : part.material;
          part.castShadow = !mat?.transparent;
          part.receiveShadow = true;
          // Exterior panels block players, camera rays and melee.
          if (/_s_lod0_(body|bumper|door[LR][FR]|trunk|hood|fender)/i.test(part.name)) {
            (part.geometry as GeometryWithBVH).computeBoundsTree?.();
            this.world.colliders.push(part);
          }
        });
      },
      undefined,
      (error) => console.error('Could not load the Bentley', error),
    );
  }

  private seatPoint(seat: SeatId, outside: boolean, target: THREE.Vector3): THREE.Vector3 {
    const side = seat[0] === 'L' ? 1 : -1;
    const front = seat[1] === 'F';
    target.set(
      side * (outside ? 1.44 : 0.28),
      outside ? 0 : front ? 0.741 : 0.801,
      outside ? (front ? -0.18 : -1.13) : front ? -0.25 : -1.35,
    );
    this.cabin?.localToWorld(target);
    if (outside && this.bentley) target.y = this.bentley.position.y;
    return target;
  }

  private streetHeight(x: number, z: number, y: number): number | undefined {
    this.carRay.set(this.probe.set(x, y + 1, z), DOWN);
    this.carRay.far = 1.4;
    return this.carRay
      .intersectObjects(this.streetMeshes, false)
      .find((hit) => Math.abs(hit.point.y - y) < 0.35)?.point.y;
  }

  private clearStreet(from: THREE.Vector3, to: THREE.Vector3): boolean {
    this.rayDirection.subVectors(to, from);
    const length = this.rayDirection.length();
    if (length < 0.0001) return true;
    this.carRay.set(from, this.rayDirection.normalize());
    this.carRay.far = length + 0.04;
    return this.carRay.intersectObjects(this.streetMeshes, false).length === 0;
  }

  private outsideSpot(seat: SeatId): THREE.Vector3 | null {
    const outside = this.seatPoint(seat, true, new THREE.Vector3());
    const ground = this.streetHeight(outside.x, outside.z, outside.y);
    if (ground === undefined) return null;
    const inside = this.seatPoint(seat, false, new THREE.Vector3());
    inside.y = outside.y + 0.55;
    outside.y = ground + 0.55;
    if (!this.clearStreet(inside, outside)) return null;
    outside.y = ground;
    return outside;
  }

  private nearestDoor(
    playerRoot: THREE.Object3D | null,
    canInteract: boolean,
  ): SeatId | null {
    if (!playerRoot || !this.cabin || this.ride || !canInteract || Math.abs(this.carSpeed) >= 0.2) {
      return null;
    }
    let nearest: SeatId | null = null;
    let bestDistance = 0.76;
    for (const seat of SEAT_NAMES) {
      const distance = playerRoot.position.distanceTo(this.seatPoint(seat, true, this.destination));
      if (distance < bestDistance) {
        nearest = seat;
        bestDistance = distance;
      }
    }
    if (
      !nearest ||
      this.otherRiders.some((peer) => peer.seat === nearest) ||
      !this.outsideSpot(nearest)
    ) {
      return null;
    }
    const local = this.cabin.worldToLocal(this.destination.copy(playerRoot.position));
    return (nearest[0] === 'L' ? local.x : -local.x) > 0.68 ? nearest : null;
  }

  private finishExit(
    point: THREE.Vector3,
    playerRoot: THREE.Object3D,
    setGroundY: (y: number) => void,
    clearKeys: () => void,
    playBaseAction: (name: string) => void,
  ): void {
    playerRoot.position.copy(point);
    setGroundY(point.y);
    this.ride = null;
    this.carSpeed = 0;
    clearKeys();
    playBaseAction('Idle');
  }

  toggleEnterExit(
    playerRoot: THREE.Object3D | null,
    currentClip: string,
    pointerVisible: boolean,
    canBoard: boolean,
    clearKeys: () => void,
    playBaseAction: (name: string) => void,
  ): void {
    if (pointerVisible || !this.cabin || !playerRoot) return;
    if (this.ride) {
      if (!this.isSeated(currentClip) || Math.abs(this.carSpeed) >= 0.2) return;
      const outside = this.outsideSpot(this.ride.seat);
      if (!outside) return;
      this.ride.outside.copy(outside);
      playBaseAction('ExitingCar');
    } else {
      const seat = this.nearestDoor(playerRoot, canBoard);
      if (!seat) return;
      this.ride = { seat, outside: playerRoot.position.clone(), startYaw: playerRoot.rotation.y };
      clearKeys();
      playBaseAction('EnteringCar');
    }
  }

  syncNetwork(
    car: CarState | null | undefined,
    peers: PeerInfo[],
    requestedSeat: SeatId | null | undefined,
    grantedSeat: SeatId | null | undefined,
    playerRoot: THREE.Object3D | null,
    setGroundY: (y: number) => void,
    clearKeys: () => void,
    playBaseAction: (name: string) => void,
  ): void {
    this.otherRiders = peers.map((peer) => peer.state).filter((state) => Boolean(state.seat));
    if (playerRoot && requestedSeat && this.ride?.seat === requestedSeat && grantedSeat !== requestedSeat) {
      this.finishExit(this.ride.outside, playerRoot, setGroundY, clearKeys, playBaseAction);
    }
    if (car && this.ride?.seat !== 'RF') {
      this.networkCar = car;
    } else if (this.ride?.seat === 'RF') {
      this.networkCar = null;
    }
  }

  boardingTime(action: THREE.AnimationAction): number {
    const clip = action.getClip();
    const t = THREE.MathUtils.clamp(action.time / clip.duration, 0, 1);
    if (clip.name === 'EnteringCar') return t;
    if (clip.name === 'ExitingCar') return 1 - t;
    return 1;
  }

  swingDoor(seat: SeatId, t: number): void {
    const door = this.doors.get(seat);
    if (!door) return;
    const side = seat[0] === 'L' ? 1 : -1;
    const opening = THREE.MathUtils.smoothstep(t, 0.13, 0.33) * (1 - THREE.MathUtils.smoothstep(t, 0.7, 0.9));
    door.rotation.y = side * (seat[1] === 'F' ? 1 : -1) * opening * 0.95;
    door.updateWorldMatrix(true, true);
  }

  private gripPoint(seat: SeatId, exterior: boolean, target: THREE.Vector3): THREE.Vector3 {
    const front = seat[1] === 'F';
    const side = seat[0] === 'L' ? 1 : -1;
    const door = this.doors.get(seat);
    // Grip centres in the original door mesh, measured in Bentley model space.
    if (exterior) {
      target.set(side * (front ? 0.66 : 0.795), front ? 0.95 : 0.965, front ? 0.34 : -1.41);
    } else {
      target.set(side * (front ? 0.605 : 0.66), 0.98, front ? -0.1 : -1.035);
    }
    if (!door) return target;
    return door.localToWorld(target.sub(door.position));
  }

  private rotateBoneToward(bone: THREE.Bone, end: THREE.Bone, target: THREE.Vector3): void {
    const parentBone = bone.parent;
    if (!parentBone) return;
    const origin = bone.getWorldPosition(new THREE.Vector3());
    const from = end.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
    const to = new THREE.Vector3().subVectors(target, origin).normalize();
    const parentQuat = parentBone.getWorldQuaternion(new THREE.Quaternion());
    const delta = new THREE.Quaternion().setFromUnitVectors(from, to);
    bone.quaternion.premultiply(parentQuat.clone().invert().multiply(delta).multiply(parentQuat));
    bone.updateWorldMatrix(false, true);
  }

  // Two-bone arm IK: solves to the knuckle so the palm meets the door handle.
  poseGrip(rig: MeleeRig<THREE.Bone> | null, seat: SeatId | null, action: THREE.AnimationAction | null): void {
    if (!rig || !this.cabin || !seat || !action) return;
    const t = this.boardingTime(action);
    const exterior = t < 0.5;
    const weight = exterior
      ? THREE.MathUtils.smoothstep(t, 0.03, 0.13) * (1 - THREE.MathUtils.smoothstep(t, 0.33, 0.43))
      : THREE.MathUtils.smoothstep(t, 0.58, 0.7) * (1 - THREE.MathUtils.smoothstep(t, 0.9, 0.98));
    if (weight <= 0) return;

    const left = (seat[0] === 'L') !== exterior;
    const side = left ? 'Left' : 'Right';
    const arm = rig.bones.get(`${side}Arm`);
    const forearm = rig.bones.get(`${side}ForeArm`);
    const palm = rig.bones.get(`${side}HandMiddle1`);
    if (!arm || !forearm || !palm) return;

    const shoulder = arm.getWorldPosition(new THREE.Vector3());
    const elbow = forearm.getWorldPosition(new THREE.Vector3());
    const hand = palm.getWorldPosition(new THREE.Vector3());
    const target = hand.clone().lerp(this.gripPoint(seat, exterior, new THREE.Vector3()), weight);

    const upper = shoulder.distanceTo(elbow);
    const lower = elbow.distanceTo(hand);
    const axis = target.clone().sub(shoulder).normalize();
    const reach = THREE.MathUtils.clamp(
      target.distanceTo(shoulder),
      Math.abs(upper - lower) + 0.0001,
      upper + lower - 0.0001,
    );
    const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
    const bend = elbow.clone().sub(shoulder);
    bend.addScaledVector(axis, -bend.dot(axis));
    if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(axis, axis.y);
    const joint = shoulder
      .clone()
      .addScaledVector(axis, along)
      .addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, upper * upper - along * along)));

    this.savedGrips.set(rig, [
      [arm, arm.quaternion.clone()],
      [forearm, forearm.quaternion.clone()],
    ]);
    this.rotateBoneToward(arm, forearm, joint);
    this.rotateBoneToward(forearm, palm, target);
  }

  resetGrip(rig: MeleeRig<THREE.Bone> | null): void {
    if (!rig) return;
    const saved = this.savedGrips.get(rig);
    if (!saved) return;
    for (const [bone, rotation] of saved) bone.quaternion.copy(rotation);
    this.savedGrips.delete(rig);
  }

  updateCar(
    delta: number,
    playerRoot: THREE.Object3D | null,
    localBaseAction: THREE.AnimationAction | null,
    currentClip: string,
    pointerVisible: boolean,
    canBoard: boolean,
    interactKeyLabel: string,
    peers: Iterable<VehiclePeer>,
  ): void {
    if (!this.bentley) return;
    if (this.networkCar && this.ride?.seat !== 'RF') {
      const [x, y, z, yaw, speed] = this.networkCar;
      const blend = 1 - Math.exp(-22 * delta);
      this.bentley.position.lerp(this.destination.set(x, y, z), blend);
      const angle = yaw - this.bentley.rotation.y;
      this.bentley.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * blend;
      this.carSpeed = speed;
      this.bentley.updateMatrixWorld(true);
    }

    for (const seat of this.doors.keys()) {
      let t = 1;
      if (this.ride?.seat === seat && localBaseAction) {
        t = this.boardingTime(localBaseAction);
      } else {
        for (const peer of peers) {
          if (peer.seat === seat && peer.baseAction) {
            t = this.boardingTime(peer.baseAction);
          }
        }
      }
      this.swingDoor(seat, t);
    }

    let hint = '';
    if (!pointerVisible && this.ride && this.isSeated(currentClip) && Math.abs(this.carSpeed) < 0.2 && this.outsideSpot(this.ride.seat)) {
      hint = `${interactKeyLabel} · Exit Bentley`;
    } else if (this.nearestDoor(playerRoot, canBoard)) {
      hint = `${interactKeyLabel} · Enter Bentley`;
    }
    if (this.doorPrompt) {
      if (this.doorPrompt.textContent !== hint) this.doorPrompt.textContent = hint;
      this.doorPrompt.hidden = !hint;
    }
  }

  private driveBentley(delta: number, controls: DriveControls, pointerVisible: boolean): void {
    if (!this.bentley) return;
    const throttle = Number(controls.forward) - Number(controls.backward);
    const steer = Number(controls.left) - Number(controls.right);
    const boarding = this.otherRiders.some(
      (peer) => peer.base === 'EnteringCar' || peer.base === 'ExitingCar',
    );
    const targetSpeed = !boarding && !pointerVisible ? throttle * (throttle > 0 ? 8 : 3) : 0;
    this.carSpeed += THREE.MathUtils.clamp(targetSpeed - this.carSpeed, -7 * delta, 7 * delta);
    if (!this.carSpeed) return;

    const origin = this.bentley.position;
    const yaw = this.bentley.rotation.y;
    const nextYaw = yaw + steer * this.carSpeed * 0.31 * delta;
    const x = origin.x + Math.sin(nextYaw) * this.carSpeed * delta;
    const z = origin.z + Math.cos(nextYaw) * this.carSpeed * delta;
    const ground = this.streetHeight(x, z, origin.y);
    if (ground === undefined) {
      this.carSpeed = 0;
      return;
    }

    // Sweep the edges of the body through translation and steering.
    for (const offsetX of [-0.65, 0, 0.65]) {
      for (const offsetZ of [-2.1, 0, 2.1]) {
        const px = x + Math.cos(nextYaw) * offsetX + Math.sin(nextYaw) * offsetZ;
        const pz = z - Math.sin(nextYaw) * offsetX + Math.cos(nextYaw) * offsetZ;
        this.approach.set(
          origin.x + Math.cos(yaw) * offsetX + Math.sin(yaw) * offsetZ,
          origin.y + 0.45,
          origin.z - Math.sin(yaw) * offsetX + Math.cos(yaw) * offsetZ,
        );
        this.destination.set(px, ground + 0.45, pz);
        if (!this.clearStreet(this.approach, this.destination) || this.streetHeight(px, pz, ground) === undefined) {
          this.carSpeed = 0;
          return;
        }
      }
    }

    origin.set(x, ground, z);
    this.bentley.rotation.y = nextYaw;
    this.bentley.updateMatrixWorld(true);
  }

  updateRide(
    delta: number,
    playerRoot: THREE.Object3D,
    playerFacing: THREE.Object3D,
    localRig: MeleeRig<THREE.Bone> | null,
    baseAction: THREE.AnimationAction | null,
    currentClip: string,
    controls: DriveControls,
    pointerVisible: boolean,
    setGroundY: (y: number) => void,
    clearKeys: () => void,
    playBaseAction: (name: string) => void,
  ): void {
    if (!this.ride || !this.bentley || !baseAction || !localRig) return;
    if (this.ride.seat === 'RF' && currentClip === 'Driving') {
      this.driveBentley(delta, controls, pointerVisible);
    }

    const progress = THREE.MathUtils.clamp(baseAction.time / baseAction.getClip().duration, 0, 1);
    const t = this.boardingTime(baseAction);
    this.swingDoor(this.ride.seat, t);

    const blend = THREE.MathUtils.smoothstep(t, 0.34, 0.66);
    const side = this.ride.seat[0] === 'L' ? 1 : -1;
    const yaw = this.bentley.rotation.y - playerFacing.rotation.y;
    const reachYaw = yaw - side * Math.PI * 0.5 * (1 - blend);
    const turn = reachYaw - this.ride.startYaw;
    playerRoot.rotation.y =
      this.ride.startYaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * THREE.MathUtils.smoothstep(t, 0, 0.13);

    const hipsBone = localRig.bones.get('Hips');
    const hips = hipsBone
      ? hipsBone.getWorldPosition(new THREE.Vector3()).sub(playerRoot.position)
      : new THREE.Vector3();
    const seatPos = this.seatPoint(this.ride.seat, false, this.destination).sub(hips);
    // Remy's seated pelvis is .131 world units above the bottom of his trousers.
    seatPos.y += 0.131;

    const stance = this.gripPoint(this.ride.seat, true, this.approach);
    stance.x += Math.cos(this.bentley.rotation.y) * side * 0.35;
    stance.z -= Math.sin(this.bentley.rotation.y) * side * 0.35;
    stance.y = this.ride.outside.y;

    playerRoot.position
      .lerpVectors(this.ride.outside, stance, THREE.MathUtils.smoothstep(t, 0, 0.13))
      .lerp(seatPos, blend);
    setGroundY(playerRoot.position.y);

    if (progress >= 1 && currentClip === 'EnteringCar') {
      playBaseAction(this.ride.seat === 'RF' ? 'Driving' : 'Passenger');
    } else if (progress >= 1 && currentClip === 'ExitingCar') {
      this.finishExit(this.ride.outside, playerRoot, setGroundY, clearKeys, playBaseAction);
    }
  }
}
