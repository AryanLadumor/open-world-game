import { WORLD_CONFIG } from './config';

export type BindableAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'run'
  | 'jump'
  | 'interact'
  | 'punch'
  | 'kick'
  | 'special';

export type Keybindings = Record<BindableAction, string>;

export interface GameSettings {
  mouseSensitivity: number;
  brightness: number;
  invertMouseY: boolean;
  keybindings: Keybindings;
}

export interface ActionMeta {
  action: BindableAction;
  label: string;
}

export const BINDABLE_ACTIONS: readonly ActionMeta[] = [
  { action: 'forward', label: 'Move forward' },
  { action: 'backward', label: 'Move backward' },
  { action: 'left', label: 'Move left' },
  { action: 'right', label: 'Move right' },
  { action: 'run', label: 'Run' },
  { action: 'jump', label: 'Jump' },
  { action: 'interact', label: 'Enter / Exit car' },
  { action: 'punch', label: 'Punch' },
  { action: 'kick', label: 'Kick' },
  { action: 'special', label: 'Special attack (with Forward + Run)' },
];

export const DEFAULT_KEYBINDINGS: Readonly<Keybindings> = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  run: 'ShiftLeft',
  jump: 'Space',
  interact: 'KeyF',
  punch: 'Mouse0',
  kick: 'Mouse2',
  special: 'KeyE',
};

export const SETTINGS_LIMITS = {
  minSensitivity: 0.25,
  maxSensitivity: 3,
  minBrightness: 0.4,
  maxBrightness: 2,
} as const;

export const PROTECTED_KEY = 'KeyQ';
const STORAGE_KEY = 'west-street-settings-v1';

const SPECIAL_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Mouse0: 'Left Click',
  Mouse1: 'Middle Click',
  Mouse2: 'Right Click',
  Mouse3: 'Mouse 4',
  Mouse4: 'Mouse 5',
};

export function createDefaultSettings(): GameSettings {
  return {
    mouseSensitivity: 1,
    brightness: WORLD_CONFIG.exposure,
    invertMouseY: false,
    keybindings: { ...DEFAULT_KEYBINDINGS },
  };
}

export function formatBinding(code: string): string {
  if (SPECIAL_LABELS[code]) return SPECIAL_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

export function actionLabel(action: BindableAction): string {
  return BINDABLE_ACTIONS.find((item) => item.action === action)?.label ?? action;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadSettings(): GameSettings {
  const defaults = createDefaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const mouseSensitivity =
      typeof parsed.mouseSensitivity === 'number' && Number.isFinite(parsed.mouseSensitivity)
        ? clamp(parsed.mouseSensitivity, SETTINGS_LIMITS.minSensitivity, SETTINGS_LIMITS.maxSensitivity)
        : defaults.mouseSensitivity;

    const brightness =
      typeof parsed.brightness === 'number' && Number.isFinite(parsed.brightness)
        ? clamp(parsed.brightness, SETTINGS_LIMITS.minBrightness, SETTINGS_LIMITS.maxBrightness)
        : defaults.brightness;

    const invertMouseY =
      typeof parsed.invertMouseY === 'boolean' ? parsed.invertMouseY : defaults.invertMouseY;

    const keybindings: Keybindings = { ...defaults.keybindings };
    const savedBindings = parsed.keybindings as Record<string, unknown> | undefined;
    if (savedBindings && typeof savedBindings === 'object') {
      const usedCodes = new Set<string>([PROTECTED_KEY, 'Escape']);
      for (const { action } of BINDABLE_ACTIONS) {
        const candidate = savedBindings[action];
        if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 24 && !usedCodes.has(candidate)) {
          keybindings[action] = candidate;
          usedCodes.add(candidate);
        } else {
          usedCodes.add(keybindings[action]);
        }
      }
    }

    return { mouseSensitivity, brightness, invertMouseY, keybindings };
  } catch {
    return defaults;
  }
}

export type RebindResult = { ok: true } | { ok: false; message: string };

export class SettingsStore {
  private current: GameSettings;
  private readonly listeners = new Set<(settings: GameSettings) => void>();

  constructor() {
    this.current = loadSettings();
  }

  get values(): Readonly<GameSettings> {
    return this.current;
  }

  subscribe(listener: (settings: GameSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setMouseSensitivity(value: number): void {
    this.current.mouseSensitivity = clamp(
      value,
      SETTINGS_LIMITS.minSensitivity,
      SETTINGS_LIMITS.maxSensitivity,
    );
    this.saveAndNotify();
  }

  setBrightness(value: number): void {
    this.current.brightness = clamp(
      value,
      SETTINGS_LIMITS.minBrightness,
      SETTINGS_LIMITS.maxBrightness,
    );
    this.saveAndNotify();
  }

  setInvertMouseY(enabled: boolean): void {
    this.current.invertMouseY = enabled;
    this.saveAndNotify();
  }

  findActionForCode(code: string): BindableAction | null {
    for (const { action } of BINDABLE_ACTIONS) {
      if (this.current.keybindings[action] === code) return action;
    }
    return null;
  }

  rebind(action: BindableAction, code: string): RebindResult {
    if (code === PROTECTED_KEY) {
      return { ok: false, message: 'Q is locked so you can always open the pointer and settings.' };
    }
    if (code === 'Escape') {
      return { ok: false, message: 'Escape is reserved for closing menus and cancelling.' };
    }
    const existing = this.findActionForCode(code);
    if (existing && existing !== action) {
      return {
        ok: false,
        message: `"${formatBinding(code)}" is already used by ${actionLabel(existing)}. Choose a different key.`,
      };
    }
    this.current.keybindings[action] = code;
    this.saveAndNotify();
    return { ok: true };
  }

  reset(): void {
    this.current = createDefaultSettings();
    this.saveAndNotify();
  }

  private saveAndNotify(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch {
      // Ignore storage errors (private browsing or blocked storage).
    }
    for (const listener of this.listeners) listener(this.current);
  }
}
