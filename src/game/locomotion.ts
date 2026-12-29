import * as THREE from 'three';

export interface LocomotionParams {
  walkSpeed: number;
  backwardSpeed: number;
  strafeWalkSpeed: number;
  runSpeed: number;
  runBackwardSpeed: number;
  strafeRunSpeed: number;
  walkAccel: number;
  runAccel: number;
  decel: number;
  turnRate: number;
}

export interface LocomotionStepResult {
  groundY: number;
  speed: number;
  moved: boolean;
}

/**
 * Reusable smooth ground movement controller designed to be shared by
 * the local player, remote characters, and future NPCs.
 */
export class LocomotionController {
  readonly velocity = new THREE.Vector3();

  private readonly targetVelocity = new THREE.Vector3();
  private readonly stepVec = new THREE.Vector3();
  private readonly axisStep = new THREE.Vector3();

  constructor(private readonly params: LocomotionParams) {}

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  reset(): void {
    this.velocity.set(0, 0, 0);
  }

  targetSpeedFor(forward: number, backward: number, strafe: number, running: boolean): number {
    if (backward && !forward && !strafe) {
      return running ? this.params.runBackwardSpeed : this.params.backwardSpeed;
    }
    if (backward && !forward) {
      return running ? this.params.runBackwardSpeed : this.params.backwardSpeed;
    }
    if (!forward && !backward && strafe) {
      return running ? this.params.strafeRunSpeed : this.params.strafeWalkSpeed;
    }
    return running ? this.params.runSpeed : this.params.walkSpeed;
  }

  step(
    delta: number,
    position: THREE.Vector3,
    groundY: number,
    desiredDir: THREE.Vector3,
    targetSpeed: number,
    running: boolean,
    allowInput: boolean,
    canStepHorizontally: (origin: THREE.Vector3, step: THREE.Vector3) => boolean,
    findGroundHeight: (x: number, z: number, currentY: number) => number | undefined,
  ): LocomotionStepResult {
    const hasInput = allowInput && desiredDir.lengthSq() > 0.0001 && targetSpeed > 0;
    if (hasInput) {
      this.targetVelocity.copy(desiredDir).normalize().multiplyScalar(targetSpeed);
    } else {
      this.targetVelocity.set(0, 0, 0);
    }

    // Choose smooth blend rate: softer coast on release, responsive pivot when changing direction.
    const currentSpeed = this.horizontalSpeed;
    let rate: number;
    if (!hasInput) {
      rate = this.params.decel;
    } else if (currentSpeed > 0.15) {
      const dot =
        (this.velocity.x * this.targetVelocity.x + this.velocity.z * this.targetVelocity.z) /
        (currentSpeed * targetSpeed);
      rate = dot < 0.25 ? this.params.turnRate : running ? this.params.runAccel : this.params.walkAccel;
    } else {
      rate = running ? this.params.runAccel : this.params.walkAccel;
    }

    const blend = 1 - Math.exp(-rate * delta);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, this.targetVelocity.x, blend);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, this.targetVelocity.z, blend);

    // Snap tiny leftover drift to exact zero so the character settles cleanly.
    if (!hasInput && this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z < 0.0009) {
      this.velocity.set(0, 0, 0);
    }

    this.stepVec.set(this.velocity.x * delta, 0, this.velocity.z * delta);
    const stepLen = this.stepVec.length();
    if (stepLen < 1e-5) {
      return { groundY, speed: this.horizontalSpeed, moved: false };
    }

    // Try full diagonal move first.
    const nextX = position.x + this.stepVec.x;
    const nextZ = position.z + this.stepVec.z;
    const fullGround = findGroundHeight(nextX, nextZ, groundY);
    if (fullGround !== undefined && canStepHorizontally(position, this.stepVec)) {
      position.x = nextX;
      position.z = nextZ;
      return {
        groundY: THREE.MathUtils.lerp(groundY, fullGround, Math.min(1, delta * 12)),
        speed: this.horizontalSpeed,
        moved: true,
      };
    }

    // Wall/car sliding: fall back to the unobstructed X or Z axis so movement stays fluid.
    let moved = false;
    let nextGround = groundY;

    if (Math.abs(this.stepVec.x) > 1e-5) {
      this.axisStep.set(this.stepVec.x, 0, 0);
      const gx = findGroundHeight(position.x + this.stepVec.x, position.z, nextGround);
      if (gx !== undefined && canStepHorizontally(position, this.axisStep)) {
        position.x += this.stepVec.x;
        nextGround = THREE.MathUtils.lerp(nextGround, gx, Math.min(1, delta * 12));
        moved = true;
      } else {
        this.velocity.x = 0;
      }
    }

    if (Math.abs(this.stepVec.z) > 1e-5) {
      this.axisStep.set(0, 0, this.stepVec.z);
      const gz = findGroundHeight(position.x, position.z + this.stepVec.z, nextGround);
      if (gz !== undefined && canStepHorizontally(position, this.axisStep)) {
        position.z += this.stepVec.z;
        nextGround = THREE.MathUtils.lerp(nextGround, gz, Math.min(1, delta * 12));
        moved = true;
      } else {
        this.velocity.z = 0;
      }
    }

    return { groundY: nextGround, speed: this.horizontalSpeed, moved };
  }
}

/**
 * Computes an animation playback multiplier so footsteps match actual ground speed
 * without sliding or looking frantic.
 */
export function matchClipTimeScale(
  clipName: string,
  actualSpeed: number,
  naturalSpeeds: Readonly<Record<string, number>>,
  fallbackScale: number,
): number {
  const natural = naturalSpeeds[clipName];
  if (!natural || natural <= 0) return fallbackScale;
  if (actualSpeed < 0.05) return fallbackScale;
  return THREE.MathUtils.clamp(actualSpeed / natural, 0.55, 1.45);
}
