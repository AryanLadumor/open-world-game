import * as THREE from 'three';
import { CAMERA_CONFIG } from './config';

export interface InputCallbacks {
  canTurnPlayer(): boolean;
  onMouseTurn(dx: number): void;
  onJump(): void;
  onMoveKeyDown(code: string, isRepeat: boolean): void;
  onPrimaryClick(): void;
  onSecondaryClick(): void;
  onInteractKey(): void;
  onPointerVisibleChange(visible: boolean): void;
}

const MOVEMENT_KEYS = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ShiftLeft',
  'ShiftRight',
]);

export class InputController {
  readonly keys = new Set<string>();
  pointerVisible = false;
  orbitYaw = 0;
  pitch: number = CAMERA_CONFIG.initialPitch;
  distance: number = CAMERA_CONFIG.initialDistance;
  turnDirection = 0;
  turnAnimUntil = 0;

  private isOrbitDragging = false;
  private readonly pointerLabel = document.getElementById('pointer');

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: InputCallbacks,
  ) {
    this.bindEvents();
  }

  isRunHeld(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  setPointerVisible(visible: boolean): void {
    this.pointerVisible = visible;
    this.isOrbitDragging = false;

    if (!visible) {
      this.orbitYaw = 0;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -0.28, 0.8);
    } else {
      this.keys.clear();
      this.turnAnimUntil = 0;
    }

    document.body.classList.toggle('pointer-visible', visible);
    if (this.pointerLabel) {
      this.pointerLabel.textContent = visible ? 'Free look · drag to orbit' : 'Mouse turn on';
    }
    if (visible && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.callbacks.onPointerVisibleChange(visible);
  }

  requestPointerLock(): void {
    if (
      !this.pointerVisible &&
      !document.pointerLockElement &&
      document.documentElement.requestPointerLock
    ) {
      document.documentElement.requestPointerLock().catch(() => {});
    }
  }

  private applyHorizontalTurn(deltaX: number): void {
    if (!deltaX || !this.callbacks.canTurnPlayer()) return;
    const clamped = THREE.MathUtils.clamp(deltaX, -80, 80);
    this.callbacks.onMouseTurn(clamped);
    this.turnDirection = clamped < 0 ? 1 : -1;
    this.turnAnimUntil = performance.now() + 200;
  }

  private bindEvents(): void {
    addEventListener('mousemove', (event) => {
      if (this.pointerVisible) {
        if (this.isOrbitDragging) {
          this.orbitYaw -= event.movementX * 0.004;
          this.pitch = THREE.MathUtils.clamp(this.pitch + event.movementY * 0.003, -0.65, 1.1);
        }
        return;
      }
      this.applyHorizontalTurn(event.movementX);
      this.pitch = THREE.MathUtils.clamp(this.pitch + event.movementY * 0.002, -0.28, 0.8);
    });

    this.canvas.addEventListener('mousedown', (event) => {
      if (this.pointerVisible && event.button === 0) {
        this.isOrbitDragging = true;
      }
    });

    addEventListener('mouseup', () => {
      this.isOrbitDragging = false;
    });

    addEventListener('blur', () => {
      this.isOrbitDragging = false;
      this.keys.clear();
    });

    addEventListener(
      'wheel',
      (event) => {
        if (event.deltaY) {
          event.preventDefault();
          const scaled =
            event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
          this.distance = THREE.MathUtils.clamp(
            this.distance * Math.exp(scaled * 0.001),
            CAMERA_CONFIG.minDistance,
            CAMERA_CONFIG.maxDistance,
          );
        }
        if (!this.pointerVisible && event.deltaX) {
          event.preventDefault();
          this.applyHorizontalTurn(event.deltaX);
        }
      },
      { passive: false },
    );

    addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && !this.pointerVisible) {
        this.setPointerVisible(true);
      }
    });

    addEventListener('keydown', (event) => {
      if (event.code === 'KeyQ' && !event.repeat) {
        event.preventDefault();
        this.setPointerVisible(!this.pointerVisible);
        if (!this.pointerVisible) this.requestPointerLock();
        return;
      }

      if (this.pointerVisible) return;

      if (event.code === 'KeyF' && !event.repeat) {
        event.preventDefault();
        this.callbacks.onInteractKey();
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onJump();
          this.requestPointerLock();
        }
        return;
      }

      if (MOVEMENT_KEYS.has(event.code)) {
        event.preventDefault();
        this.keys.add(event.code);
        this.callbacks.onMoveKeyDown(event.code, event.repeat);
        if (!event.repeat) this.requestPointerLock();
      }
    });

    addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.keys.clear();
    });

    addEventListener('mousedown', (event) => {
      if (this.pointerVisible || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      this.canvas.focus({ preventScroll: true });
      this.requestPointerLock();
      if (event.button === 2) {
        this.callbacks.onSecondaryClick();
      } else {
        this.callbacks.onPrimaryClick();
      }
    });

    addEventListener('contextmenu', (event) => {
      if (!this.pointerVisible) event.preventDefault();
    });
  }
}
