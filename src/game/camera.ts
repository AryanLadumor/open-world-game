import * as THREE from 'three';
import { BODY_YAW_DEGREES, CAMERA_CONFIG } from './config';

export interface CameraFollowContext {
  playerRoot: THREE.Object3D;
  mapLoaded: boolean;
  isRiding: boolean;
  pointerVisible: boolean;
  orbitYaw: number;
  pitch: number;
  distance: number;
  colliders: THREE.Object3D[];
}

export class CameraController {
  readonly playerFacing = new THREE.Group();
  readonly pivot = new THREE.Vector3();

  private readonly targetOffset = new THREE.Vector3();
  private readonly followPosition: THREE.Vector3;
  private readonly shoulderRight = new THREE.Vector3();
  private readonly boom = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly wallRay = new THREE.Raycaster();
  private readonly crosshair = document.getElementById('crosshair');

  private shoulderOffset = 0;
  private cameraClearance = 1;

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.playerFacing.rotation.y = (BODY_YAW_DEGREES * Math.PI) / 180;
    this.followPosition = camera.position.clone();
  }

  lookAtSpawn(): void {
    this.pivot.set(0, 1, 0);
    this.camera.lookAt(this.pivot);
  }

  update(delta: number, ctx: CameraFollowContext): void {
    const { playerRoot, mapLoaded, isRiding, pointerVisible, orbitYaw, pitch, distance, colliders } = ctx;
    this.pivot.set(playerRoot.position.x, playerRoot.position.y + 1, playerRoot.position.z);

    const viewYaw = playerRoot.rotation.y + Math.PI + orbitYaw;
    const horizontalDistance = Math.cos(pitch) * distance;
    this.targetOffset.set(
      this.pivot.x + Math.sin(viewYaw) * horizontalDistance,
      this.pivot.y + 0.65 + Math.sin(pitch) * distance,
      this.pivot.z + Math.cos(viewYaw) * horizontalDistance,
    );

    const followBlend = 1 - Math.exp(-10 * delta);
    this.followPosition.lerp(this.targetOffset, followBlend);

    // Shift both ends of the view to the right of the smoothed camera boom.
    this.shoulderRight
      .set(this.followPosition.z - this.pivot.z, 0, this.pivot.x - this.followPosition.x)
      .normalize();
    const framingOffset =
      Math.min(1.4, 0.35 + 0.22 * distance) *
      Math.min(1, 0.8 * this.camera.aspect) *
      CAMERA_CONFIG.framingOffsetScale;
    this.shoulderOffset = THREE.MathUtils.lerp(
      this.shoulderOffset,
      pointerVisible ? 0 : framingOffset,
      followBlend,
    );

    this.boom
      .copy(this.followPosition)
      .addScaledVector(this.shoulderRight, this.shoulderOffset)
      .sub(this.pivot);

    // Check the offset boom for walls. Pull in immediately and ease back out.
    const boomLength = this.boom.length();
    let clearFraction = 1;
    if (mapLoaded && boomLength > 0) {
      this.wallRay.set(this.pivot, this.boom.normalize());
      this.wallRay.far = boomLength;
      const hit = this.wallRay.intersectObjects(colliders, false)[0];
      if (hit) {
        clearFraction =
          Math.min(boomLength, Math.max(this.camera.near, hit.distance - 0.25)) / boomLength;
      }
      this.boom.multiplyScalar(boomLength);
    }

    this.cameraClearance = Math.min(
      clearFraction,
      THREE.MathUtils.lerp(this.cameraClearance, clearFraction, followBlend),
    );
    this.camera.position.copy(this.pivot).addScaledVector(this.boom, this.cameraClearance);
    this.lookTarget
      .copy(this.pivot)
      .addScaledVector(this.shoulderRight, this.shoulderOffset * this.cameraClearance);
    this.camera.lookAt(this.lookTarget);

    if (mapLoaded && this.crosshair) {
      this.crosshair.hidden = isRiding;
    }
  }
}
