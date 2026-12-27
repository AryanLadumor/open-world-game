import {
  BINDABLE_ACTIONS,
  PROTECTED_KEY,
  SETTINGS_LIMITS,
  formatBinding,
  type BindableAction,
  type SettingsStore,
} from './settings';

export class SettingsMenu {
  isOpen = false;
  isListening = false;

  private listeningAction: BindableAction | null = null;
  private warningMessage = '';
  private readonly panel: HTMLElement | null;
  private readonly toggleBtn: HTMLButtonElement | null;
  private readonly closeBtn: HTMLButtonElement | null;
  private readonly resetBtn: HTMLButtonElement | null;
  private readonly tabButtons: HTMLButtonElement[];
  private readonly tabPanels: HTMLElement[];
  private readonly sensInput: HTMLInputElement | null;
  private readonly sensValue: HTMLElement | null;
  private readonly brightInput: HTMLInputElement | null;
  private readonly brightValue: HTMLElement | null;
  private readonly invertInput: HTMLInputElement | null;
  private readonly keybindList: HTMLElement | null;
  private readonly keybindWarning: HTMLElement | null;

  constructor(
    private readonly store: SettingsStore,
    private readonly onOpenChange: (open: boolean) => void,
  ) {
    this.panel = document.getElementById('settings-panel');
    this.toggleBtn = document.getElementById('settings-toggle') as HTMLButtonElement | null;
    this.closeBtn = document.getElementById('settings-close') as HTMLButtonElement | null;
    this.resetBtn = document.getElementById('settings-reset') as HTMLButtonElement | null;
    this.tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-settings-tab]'));
    this.tabPanels = Array.from(document.querySelectorAll<HTMLElement>('[data-settings-panel]'));
    this.sensInput = document.getElementById('setting-sensitivity') as HTMLInputElement | null;
    this.sensValue = document.getElementById('setting-sensitivity-value');
    this.brightInput = document.getElementById('setting-brightness') as HTMLInputElement | null;
    this.brightValue = document.getElementById('setting-brightness-value');
    this.invertInput = document.getElementById('setting-invert-y') as HTMLInputElement | null;
    this.keybindList = document.getElementById('keybind-list');
    this.keybindWarning = document.getElementById('keybind-warning');

    this.configureRanges();
    this.bindEvents();
    this.render();
    this.store.subscribe(() => this.render());
  }

  private configureRanges(): void {
    if (this.sensInput) {
      this.sensInput.min = String(SETTINGS_LIMITS.minSensitivity);
      this.sensInput.max = String(SETTINGS_LIMITS.maxSensitivity);
      this.sensInput.step = '0.05';
    }
    if (this.brightInput) {
      this.brightInput.min = String(SETTINGS_LIMITS.minBrightness);
      this.brightInput.max = String(SETTINGS_LIMITS.maxBrightness);
      this.brightInput.step = '0.05';
    }
  }

  open(): void {
    if (this.isOpen || !this.panel) return;
    this.isOpen = true;
    this.panel.hidden = false;
    this.warningMessage = '';
    this.render();
    this.onOpenChange(true);
  }

  close(): void {
    if (!this.isOpen || !this.panel) return;
    this.cancelListening();
    this.isOpen = false;
    this.panel.hidden = true;
    this.warningMessage = '';
    this.renderWarning();
    this.onOpenChange(false);
  }

  private switchTab(tabName: string): void {
    this.cancelListening();
    this.warningMessage = '';
    this.renderWarning();
    for (const button of this.tabButtons) {
      const active = button.dataset.settingsTab === tabName;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    }
    for (const section of this.tabPanels) {
      section.hidden = section.dataset.settingsPanel !== tabName;
    }
  }

  private startListening(action: BindableAction): void {
    this.listeningAction = action;
    this.isListening = true;
    this.warningMessage = '';
    this.render();
  }

  private cancelListening(): void {
    if (!this.isListening) return;
    this.listeningAction = null;
    this.isListening = false;
    this.renderKeybinds();
  }

  private finishListening(code: string): void {
    const action = this.listeningAction;
    if (!action) return;
    this.listeningAction = null;
    this.isListening = false;
    const result = this.store.rebind(action, code);
    this.warningMessage = result.ok ? '' : result.message;
    this.render();
  }

  private renderWarning(): void {
    if (!this.keybindWarning) return;
    this.keybindWarning.textContent = this.warningMessage;
    this.keybindWarning.hidden = !this.warningMessage;
  }

  private renderKeybinds(): void {
    if (!this.keybindList) return;
    this.keybindList.textContent = '';

    for (const { action, label } of BINDABLE_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'keybind-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'keybind-label';
      nameEl.textContent = label;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'keybind-btn';
      const isActive = this.listeningAction === action;
      if (isActive) {
        btn.classList.add('is-listening');
        btn.textContent = 'Press key or click…';
      } else {
        btn.textContent = formatBinding(this.store.values.keybindings[action]);
      }
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.listeningAction === action) {
          this.cancelListening();
        } else {
          this.startListening(action);
        }
      });

      row.append(nameEl, btn);
      this.keybindList.append(row);
    }

    // Locked row for the pointer / menu toggle key.
    const lockedRow = document.createElement('div');
    lockedRow.className = 'keybind-row is-locked';
    const lockedLabel = document.createElement('span');
    lockedLabel.className = 'keybind-label';
    lockedLabel.textContent = 'Pointer / cursor (locked)';
    const lockedBadge = document.createElement('span');
    lockedBadge.className = 'keybind-badge';
    lockedBadge.textContent = formatBinding(PROTECTED_KEY);
    lockedRow.append(lockedLabel, lockedBadge);
    this.keybindList.append(lockedRow);
  }

  private render(): void {
    const { mouseSensitivity, brightness, invertMouseY } = this.store.values;
    if (this.sensInput) this.sensInput.value = String(mouseSensitivity);
    if (this.sensValue) this.sensValue.textContent = `${mouseSensitivity.toFixed(2)}×`;
    if (this.brightInput) this.brightInput.value = String(brightness);
    if (this.brightValue) this.brightValue.textContent = brightness.toFixed(2);
    if (this.invertInput) this.invertInput.checked = invertMouseY;
    this.renderKeybinds();
    this.renderWarning();
  }

  private bindEvents(): void {
    this.toggleBtn?.addEventListener('click', () => {
      if (this.isOpen) this.close();
      else this.open();
    });

    this.closeBtn?.addEventListener('click', () => this.close());

    this.resetBtn?.addEventListener('click', () => {
      this.cancelListening();
      this.warningMessage = '';
      this.store.reset();
    });

    for (const button of this.tabButtons) {
      button.addEventListener('click', () => {
        const tab = button.dataset.settingsTab;
        if (tab) this.switchTab(tab);
      });
    }

    this.sensInput?.addEventListener('input', () => {
      this.store.setMouseSensitivity(Number(this.sensInput?.value));
    });

    this.brightInput?.addEventListener('input', () => {
      this.store.setBrightness(Number(this.brightInput?.value));
    });

    this.invertInput?.addEventListener('change', () => {
      this.store.setInvertMouseY(Boolean(this.invertInput?.checked));
    });

    // Capture keyboard input while rebinding, or close the menu on Escape.
    addEventListener(
      'keydown',
      (event) => {
        if (!this.isOpen) return;
        if (this.isListening) {
          event.preventDefault();
          event.stopPropagation();
          if (event.code === 'Escape') {
            this.cancelListening();
            return;
          }
          this.finishListening(event.code);
          return;
        }
        if (event.code === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
      },
      true,
    );

    // Capture mouse buttons while rebinding (e.g. Left Click / Right Click / side buttons).
    addEventListener(
      'mousedown',
      (event) => {
        if (!this.isOpen || !this.isListening) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('.keybind-btn.is-listening')) return;
        event.preventDefault();
        event.stopPropagation();
        this.finishListening(`Mouse${event.button}`);
      },
      true,
    );

    addEventListener('contextmenu', (event) => {
      if (this.isOpen && this.isListening) event.preventDefault();
    });
  }
}
