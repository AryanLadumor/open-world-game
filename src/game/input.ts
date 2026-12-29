import * as THREE from 'three';
import { CAMERA_CONFIG, MOVEMENT_CONFIG } from './config';
import { PROTECTED_KEY, type BindableAction, type SettingsStore } from './settings';

export interface InputCallbacks {
  canTurnPlayer(): boolean;
  isMenuBlocking(): boolean;
  onMouseTurn(dx: number): void;
  onJump(): void;
  onMoveActionDown(action: BindableAction, isRepeat: boolean): void;
  onPrimaryAttack(): void;
  onSecondaryAttack(): void;
  onSpecialAttack(): void;
  onInteractKey(): void;
  onPointerVisibleChange(visible: boolean): void;
}

const MOVEMENT_ACTIONS: ReadonlySet<BindableAction> = new Set([
  'forward',
  'backward',
  'left',
  'right',
  'run',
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
  private turnAccumRad = 0;
  private lastTurnEventAt = 0;
  private readonly turnThresholdRad = (MOVEMENT_CONFIG.turnAnimThresholdDeg * Math.PI) / 180;
  private readonly pointerLabel = document.getElementById('pointer');

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly settings: SettingsStore,
    private readonly callbacks: InputCallbacks,
  ) {
    this.bindEvents();
    this.settings.subscribe(() => {
      // Clear held codes when bindings change so actions cannot get stuck.
      this.keys.clear();
    });
  }

  isActionHeld(action: BindableAction): boolean {
    return this.keys.has(this.settings.values.keybindings[action]);
  }

  isRunHeld(): boolean {
    return this.isActionHeld('run');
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
      this.turnAccumRad = 0;
      this.lastTurnEventAt = 0;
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
    const scaledDx = clamped * this.settings.values.mouseSensitivity;
    this.callbacks.onMouseTurn(scaledDx);

    // Ignore tiny mouse jitters when deciding whether to play TurnLeft / TurnRight.
    if (Math.abs(clamped) < 2) return;

    const now = performance.now();
    if (now - this.lastTurnEventAt > MOVEMENT_CONFIG.turnAnimResetMs) {
      this.turnAccumRad = 0;
    }
    this.lastTurnEventAt = now;

    // Accumulate signed yaw in radians (positive deltaX turns right / negative yaw).
    const deltaRad = -scaledDx * 0.0032;
    if (this.turnAccumRad !== 0 && Math.sign(deltaRad) !== Math.sign(this.turnAccumRad)) {
      this.turnAccumRad = 0;
    }
    this.turnAccumRad += deltaRad;

    const dir = deltaRad > 0 ? 1 : -1;
    const animActive = now < this.turnAnimUntil;
    if (Math.abs(this.turnAccumRad) >= this.turnThresholdRad) {
      this.turnDirection = dir;
      this.turnAnimUntil = now + MOVEMENT_CONFIG.turnAnimHoldMs;
      this.turnAccumRad = 0;
    } else if (animActive && dir === this.turnDirection && Math.abs(deltaRad) > 0.01) {
      // Keep an active intentional turn playing smoothly without flickering back to Idle.
      this.turnAnimUntil = now + MOVEMENT_CONFIG.turnAnimHoldMs;
    }
  }

  private triggerActionDown(code: string, isRepeat: boolean, fromMouse: boolean): boolean {
    const action = this.settings.findActionForCode(code);
    if (!action) return false;

    if (action === 'interact') {
      if (!isRepeat) this.callbacks.onInteractKey();
      return true;
    }

    if (action === 'jump') {
      if (!isRepeat) {
        this.callbacks.onJump();
        this.requestPointerLock();
      }
      return true;
    }

    if (action === 'punch') {
      if (!isRepeat) {
        if (fromMouse) this.canvas.focus({ preventScroll: true });
        this.requestPointerLock();
        this.callbacks.onPrimaryAttack();
      }
      return true;
    }

    if (action === 'kick') {
      if (!isRepeat) {
        if (fromMouse) this.canvas.focus({ preventScroll: true });
        this.requestPointerLock();
        this.callbacks.onSecondaryAttack();
      }
      return true;
    }

    if (action === 'special') {
      if (!isRepeat) {
        if (fromMouse) this.canvas.focus({ preventScroll: true });
        this.requestPointerLock();
        this.callbacks.onSpecialAttack();
      }
      return true;
    }

    if (MOVEMENT_ACTIONS.has(action)) {
      this.keys.add(code);
      this.callbacks.onMoveActionDown(action, isRepeat);
      if (!isRepeat) this.requestPointerLock();
      return true;
    }

    return false;
  }

  private bindEvents(): void {
    addEventListener('mousemove', (event) => {
      const { mouseSensitivity, invertMouseY } = this.settings.values;
      const ySign = invertMouseY ? -1 : 1;

      if (this.pointerVisible) {
        if (this.isOrbitDragging && !this.callbacks.isMenuBlocking()) {
          this.orbitYaw -= event.movementX * 0.004 * mouseSensitivity;
          this.pitch = THREE.MathUtils.clamp(
            this.pitch + event.movementY * 0.003 * mouseSensitivity * ySign,
            -0.65,
            1.1,
          );
        }
        return;
      }
      this.applyHorizontalTurn(event.movementX);
      this.pitch = THREE.MathUtils.clamp(
        this.pitch + event.movementY * 0.002 * mouseSensitivity * ySign,
        -0.28,
        0.8,
      );
    });

    this.canvas.addEventListener('mousedown', (event) => {
      if (this.pointerVisible && !this.callbacks.isMenuBlocking() && event.button === 0) {
        this.isOrbitDragging = true;
      }
    });

    addEventListener('mouseup', (event) => {
      this.isOrbitDragging = false;
      this.keys.delete(`Mouse${event.button}`);
    });

    addEventListener('blur', () => {
      this.isOrbitDragging = false;
      this.keys.clear();
    });

    addEventListener(
      'wheel',
      (event) => {
        if (this.callbacks.isMenuBlocking()) return;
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
      if (event.code === PROTECTED_KEY && !event.repeat) {
        event.preventDefault();
        this.setPointerVisible(!this.pointerVisible);
        if (!this.pointerVisible) this.requestPointerLock();
        return;
      }

      if (this.pointerVisible || this.callbacks.isMenuBlocking()) return;

      if (this.triggerActionDown(event.code, event.repeat, false)) {
        event.preventDefault();
      }
    });

    addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.keys.clear();
    });

    addEventListener('mousedown', (event) => {
      if (this.pointerVisible || this.callbacks.isMenuBlocking()) return;
      const code = `Mouse${event.button}`;
      if (this.triggerActionDown(code, false, true)) {
        event.preventDefault();
      }
    });

    addEventListener('contextmenu', (event) => {
      if (!this.pointerVisible) event.preventDefault();
    });
  }
}
