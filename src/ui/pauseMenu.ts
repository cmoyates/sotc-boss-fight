import type { InputDevice, MenuNavAction } from '../input';
import type { AutoAlignMode, FilmGrainMotion, GameSettings, HoldOrToggle, MotionBlur, QualityPreset, SettingsStore } from './settings';
import './pauseMenu.css';

export type PauseSection = 'resume' | 'controls' | 'sound' | 'camera' | 'picture' | 'restart';

export interface CreatePauseMenuOptions {
  settings: SettingsStore;
  container?: HTMLElement;
  initialDevice?: InputDevice;
  onResume?: () => void;
  onRestart?: () => void;
}

export interface PauseMenu {
  readonly open: boolean;
  readonly section: PauseSection;
  readonly element: HTMLElement;
  setOpen(open: boolean): void;
  toggle(): boolean;
  setSection(section: PauseSection): void;
  setDevice(device: InputDevice): void;
  handleNav(action: MenuNavAction): void;
  dispose(): void;
}

const SECTIONS: ReadonlyArray<{ id: PauseSection; label: string; dividerAfter?: boolean }> = [
  { id: 'resume', label: 'Resume', dividerAfter: true },
  { id: 'controls', label: 'Controls' },
  { id: 'sound', label: 'Sound' },
  { id: 'camera', label: 'Camera' },
  { id: 'picture', label: 'Picture', dividerAfter: true },
  { id: 'restart', label: 'Restart' },
];

const DUALSENSE_BINDINGS: ReadonlyArray<[string, string]> = [
  ['Move', 'Left Stick'],
  ['Look', 'Right Stick'],
  ['Jump', 'Cross'],
  ['Grip / Cling', 'R2 · R1'],
  ['Slide / Drop', 'Circle'],
  ['Sprint', 'L3 · Full Stick'],
  ['Focus', 'L2'],
  ['Interact', 'Square'],
  ['Pause', 'Options'],
];

const KBM_BINDINGS: ReadonlyArray<[string, string]> = [
  ['Move / Walk', 'W A S D · Alt'],
  ['Look', 'Mouse'],
  ['Jump', 'Space'],
  ['Grip / Cling', 'LMB · F'],
  ['Slide / Drop', 'Ctrl · C'],
  ['Sprint', 'Shift'],
  ['Focus', 'RMB · Q'],
  ['Interact', 'E'],
  ['Pause', 'Esc'],
];

interface SliderSpec {
  kind: 'slider';
  key: keyof GameSettings;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

interface ChoiceSpec<T extends string | boolean> {
  kind: 'choice';
  key: keyof GameSettings;
  label: string;
  choices: ReadonlyArray<{ value: T; label: string }>;
}

type RowSpec = SliderSpec | ChoiceSpec<string | boolean>;

const CONTROLS_ROWS: ReadonlyArray<RowSpec> = [
  {
    kind: 'choice',
    key: 'gripMode',
    label: 'Grip',
    choices: [
      { value: 'hold' satisfies HoldOrToggle, label: 'Hold' },
      { value: 'toggle' satisfies HoldOrToggle, label: 'Toggle' },
    ],
  },
  {
    kind: 'choice',
    key: 'sprintMode',
    label: 'Sprint',
    choices: [
      { value: 'hold' satisfies HoldOrToggle, label: 'Hold' },
      { value: 'toggle' satisfies HoldOrToggle, label: 'Toggle' },
    ],
  },
  {
    kind: 'slider',
    key: 'hapticsIntensity',
    label: 'Haptics',
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
];

const SOUND_ROWS: ReadonlyArray<RowSpec> = [
  {
    kind: 'slider',
    key: 'masterVolume',
    label: 'Master',
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    kind: 'slider',
    key: 'musicVolume',
    label: 'Music',
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    kind: 'slider',
    key: 'effectsVolume',
    label: 'Effects',
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
];

const CAMERA_ROWS: ReadonlyArray<RowSpec> = [
  {
    kind: 'slider',
    key: 'sensitivity',
    label: 'Sensitivity',
    min: 0.25,
    max: 2.5,
    step: 0.05,
    format: (v) => v.toFixed(2),
  },
  {
    kind: 'choice',
    key: 'invertY',
    label: 'Invert Vertical',
    choices: [
      { value: false, label: 'Normal' },
      { value: true, label: 'Inverted' },
    ],
  },
  {
    kind: 'slider',
    key: 'shake',
    label: 'Camera Shake',
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => (v <= 0.001 ? 'Off' : `${Math.round(v * 100)}%`),
  },
  {
    kind: 'slider',
    key: 'fovOffset',
    label: 'Field of View',
    min: -8,
    max: 12,
    step: 1,
    format: (v) => (v === 0 ? '0°' : `${v > 0 ? '+' : ''}${Math.round(v)}°`),
  },
  {
    kind: 'choice',
    key: 'autoAlign',
    label: 'Auto-Follow',
    choices: [
      { value: 'gamepad' satisfies AutoAlignMode, label: 'Controller' },
      { value: 'always' satisfies AutoAlignMode, label: 'Always' },
      { value: 'off' satisfies AutoAlignMode, label: 'Off' },
    ],
  },
];

const PICTURE_ROWS: ReadonlyArray<RowSpec> = [
  {
    kind: 'choice',
    key: 'quality',
    label: 'Quality',
    choices: [
      { value: 'high' satisfies QualityPreset, label: 'High' },
      { value: 'medium' satisfies QualityPreset, label: 'Medium' },
      { value: 'low' satisfies QualityPreset, label: 'Low' },
    ],
  },
  {
    kind: 'slider',
    key: 'renderScale',
    label: 'Render Scale',
    min: 0.5,
    max: 1.0,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    kind: 'choice',
    key: 'motionBlur',
    label: 'Motion Blur',
    choices: [
      { value: 'off' satisfies MotionBlur, label: 'Off' },
      { value: 'low' satisfies MotionBlur, label: 'Low' },
      { value: 'full' satisfies MotionBlur, label: 'Full' },
    ],
  },
  {
    kind: 'choice',
    key: 'filmGrain',
    label: 'Film Grain',
    choices: [
      { value: 'animated' satisfies FilmGrainMotion, label: 'Animated' },
      { value: 'still' satisfies FilmGrainMotion, label: 'Still' },
      { value: 'off' satisfies FilmGrainMotion, label: 'Off' },
    ],
  },
];

function rowsForSection(section: PauseSection): ReadonlyArray<RowSpec> {
  switch (section) {
    case 'controls':
      return CONTROLS_ROWS;
    case 'sound':
      return SOUND_ROWS;
    case 'camera':
      return CAMERA_ROWS;
    case 'picture':
      return PICTURE_ROWS;
    default:
      return [];
  }
}

export function createPauseMenu(options: CreatePauseMenuOptions): PauseMenu {
  const { settings, onResume, onRestart } = options;
  const host = options.container ?? document.body;

  let isOpen = false;
  let sectionIndex = 0;
  let focusZone: 'rail' | 'panel' = 'rail';
  let rowIndex = 0;
  let restartConfirmIndex = 1; // 0 = Confirm restart, 1 = Cancel (safe default)
  let device: InputDevice = options.initialDevice ?? 'keyboard';

  const root = document.createElement('div');
  root.className = 'toll-pause-root';
  root.dataset.open = 'false';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Pause Menu');

  const header = document.createElement('header');
  header.className = 'toll-pause-header';
  const titleEl = document.createElement('h1');
  titleEl.className = 'toll-pause-title';
  titleEl.textContent = 'Toll';
  const deviceEl = document.createElement('span');
  deviceEl.className = 'toll-pause-device';
  header.append(titleEl, deviceEl);

  const body = document.createElement('div');
  body.className = 'toll-pause-body';

  const navEl = document.createElement('nav');
  navEl.className = 'toll-pause-nav';
  const panelEl = document.createElement('section');
  panelEl.className = 'toll-pause-panel';
  body.append(navEl, panelEl);

  const footer = document.createElement('footer');
  footer.className = 'toll-pause-footer';
  const hintsEl = document.createElement('div');
  hintsEl.className = 'toll-pause-hints';
  const statusEl = document.createElement('span');
  statusEl.textContent = 'Paused';
  footer.append(hintsEl, statusEl);

  root.append(header, body, footer);
  host.appendChild(root);

  const navButtons = new Map<PauseSection, HTMLButtonElement>();
  for (const s of SECTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toll-pause-nav-item';
    btn.textContent = s.label;
    btn.addEventListener('mouseenter', () => {
      sectionIndex = SECTIONS.findIndex((item) => item.id === s.id);
      focusZone = 'rail';
      rowIndex = 0;
      render();
    });
    btn.addEventListener('click', () => {
      sectionIndex = SECTIONS.findIndex((item) => item.id === s.id);
      if (s.id === 'resume') {
        setOpen(false);
        onResume?.();
      } else {
        focusZone = 'panel';
        rowIndex = 0;
        restartConfirmIndex = 1;
        render();
      }
    });
    navEl.appendChild(btn);
    navButtons.set(s.id, btn);
    if (s.dividerAfter) {
      const div = document.createElement('div');
      div.className = 'toll-pause-nav-divider';
      navEl.appendChild(div);
    }
  }

  const currentSection = (): PauseSection => SECTIONS[sectionIndex]!.id;

  const adjustRow = (row: RowSpec, dir: -1 | 1) => {
    const cur = settings.get();
    if (row.kind === 'slider') {
      const raw = Number(cur[row.key]);
      const stepped = Math.round((raw + dir * row.step) / row.step) * row.step;
      const clamped = Math.max(row.min, Math.min(row.max, Number(stepped.toFixed(4))));
      settings.set({ [row.key]: clamped } as Partial<GameSettings>);
    } else {
      const idx = row.choices.findIndex((c) => c.value === cur[row.key]);
      const nextIdx = (idx + dir + row.choices.length) % row.choices.length;
      settings.set({ [row.key]: row.choices[nextIdx]!.value } as Partial<GameSettings>);
    }
  };

  const renderPanel = () => {
    const sec = currentSection();
    const cur = settings.get();
    panelEl.innerHTML = '';

    if (sec === 'resume') {
      const heading = document.createElement('h2');
      heading.className = 'toll-pause-section-heading';
      heading.textContent = 'The Valley';
      const note = document.createElement('p');
      note.className = 'toll-pause-note';
      note.textContent = 'Press to return to the valley. Settings save automatically.';
      panelEl.append(heading, note);
      return;
    }

    if (sec === 'restart') {
      const heading = document.createElement('h2');
      heading.className = 'toll-pause-section-heading';
      heading.textContent = 'Restart';
      const note = document.createElement('p');
      note.className = 'toll-pause-note';
      note.textContent = 'Return to the south terrace and begin the encounter again?';

      const actions = document.createElement('div');
      actions.className = 'toll-pause-actions';

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'toll-pause-btn';
      confirmBtn.textContent = 'Begin Again';
      confirmBtn.dataset.focused = String(focusZone === 'panel' && restartConfirmIndex === 0);
      confirmBtn.addEventListener('mouseenter', () => {
        focusZone = 'panel';
        restartConfirmIndex = 0;
        render();
      });
      confirmBtn.addEventListener('click', () => {
        setOpen(false);
        onRestart?.();
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'toll-pause-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.dataset.focused = String(focusZone === 'panel' && restartConfirmIndex === 1);
      cancelBtn.addEventListener('mouseenter', () => {
        focusZone = 'panel';
        restartConfirmIndex = 1;
        render();
      });
      cancelBtn.addEventListener('click', () => {
        focusZone = 'rail';
        render();
      });

      actions.append(confirmBtn, cancelBtn);
      panelEl.append(heading, note, actions);
      return;
    }

    const heading = document.createElement('h2');
    heading.className = 'toll-pause-section-heading';
    heading.textContent =
      sec === 'controls'
        ? device === 'gamepad'
          ? 'DualSense'
          : 'Keyboard & Mouse'
        : SECTIONS[sectionIndex]!.label;
    panelEl.appendChild(heading);

    if (sec === 'controls') {
      const bindings = device === 'gamepad' ? DUALSENSE_BINDINGS : KBM_BINDINGS;
      const grid = document.createElement('div');
      grid.className = 'toll-controls-columns';
      for (const [action, key] of bindings) {
        const item = document.createElement('div');
        item.className = 'toll-binding';
        const actEl = document.createElement('span');
        actEl.className = 'toll-binding-action';
        actEl.textContent = action;
        const keyEl = document.createElement('span');
        keyEl.className = 'toll-binding-key';
        keyEl.textContent = key;
        item.append(actEl, keyEl);
        grid.appendChild(item);
      }
      panelEl.appendChild(grid);
    }

    const rows = rowsForSection(sec);
    const list = document.createElement('div');
    list.className = 'toll-pause-list';

    rows.forEach((row, idx) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'toll-pause-row';
      rowEl.dataset.focused = String(focusZone === 'panel' && rowIndex === idx);

      rowEl.addEventListener('mouseenter', () => {
        focusZone = 'panel';
        rowIndex = idx;
        render();
      });

      const labelEl = document.createElement('span');
      labelEl.className = 'toll-pause-label';
      labelEl.textContent = row.label;

      const controlEl = document.createElement('div');
      controlEl.className = 'toll-pause-control';

      if (row.kind === 'slider') {
        const val = Number(cur[row.key]);
        const pct = ((val - row.min) / (row.max - row.min)) * 100;

        const track = document.createElement('div');
        track.className = 'toll-slider-track';
        const rail = document.createElement('div');
        rail.className = 'toll-slider-rail';
        const fill = document.createElement('div');
        fill.className = 'toll-slider-fill';
        fill.style.width = `${pct}%`;
        const thumb = document.createElement('div');
        thumb.className = 'toll-slider-thumb';
        thumb.style.left = `${pct}%`;
        rail.append(fill, thumb);
        track.appendChild(rail);

        const updateFromClientX = (clientX: number) => {
          const rect = track.getBoundingClientRect();
          if (rect.width <= 0) return;
          const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
          const raw = row.min + t * (row.max - row.min);
          const snapped = Math.round(raw / row.step) * row.step;
          const clamped = Math.max(row.min, Math.min(row.max, Number(snapped.toFixed(4))));
          settings.set({ [row.key]: clamped } as Partial<GameSettings>);
        };

        track.addEventListener('pointerdown', (e) => {
          focusZone = 'panel';
          rowIndex = idx;
          track.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        });
        track.addEventListener('pointermove', (e) => {
          if (e.buttons === 1 && track.hasPointerCapture(e.pointerId)) {
            updateFromClientX(e.clientX);
          }
        });

        const valEl = document.createElement('span');
        valEl.className = 'toll-pause-value';
        valEl.textContent = row.format(val);
        controlEl.append(track, valEl);
      } else {
        const group = document.createElement('div');
        group.className = 'toll-choice-group';
        for (const ch of row.choices) {
          const optBtn = document.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'toll-choice-option';
          optBtn.textContent = ch.label;
          optBtn.dataset.selected = String(cur[row.key] === ch.value);
          optBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            focusZone = 'panel';
            rowIndex = idx;
            settings.set({ [row.key]: ch.value } as Partial<GameSettings>);
          });
          group.appendChild(optBtn);
        }
        rowEl.addEventListener('click', () => {
          focusZone = 'panel';
          rowIndex = idx;
          adjustRow(row, 1);
        });
        controlEl.appendChild(group);
      }

      rowEl.append(labelEl, controlEl);
      list.appendChild(rowEl);
    });

    panelEl.appendChild(list);
  };

  const renderFooter = () => {
    deviceEl.textContent = device === 'gamepad' ? 'DualSense' : 'Keyboard & Mouse';
    hintsEl.innerHTML = '';
    const items =
      device === 'gamepad'
        ? focusZone === 'rail'
          ? ['D-Pad Navigate', 'Cross Select', 'Circle Resume']
          : ['D-Pad Adjust', 'Cross Toggle', 'Circle Back']
        : focusZone === 'rail'
          ? ['Arrows Navigate', 'Enter Select', 'Esc Resume']
          : ['Arrows Adjust', 'Enter Toggle', 'Esc Back'];
    for (const text of items) {
      const s = document.createElement('span');
      s.textContent = text;
      hintsEl.appendChild(s);
    }
  };

  const render = () => {
    root.dataset.open = String(isOpen);
    const active = currentSection();
    for (const s of SECTIONS) {
      const btn = navButtons.get(s.id)!;
      btn.dataset.selected = String(s.id === active);
      btn.dataset.active = String(s.id === active);
      btn.dataset.focus = focusZone;
    }
    renderPanel();
    renderFooter();
  };

  const setOpen = (next: boolean) => {
    if (isOpen === next) return;
    isOpen = next;
    if (isOpen) {
      focusZone = 'rail';
      rowIndex = 0;
      restartConfirmIndex = 1;
    }
    render();
  };

  const unsubSettings = settings.subscribe(() => {
    if (isOpen) render();
  });

  render();

  return {
    get open(): boolean {
      return isOpen;
    },

    get section(): PauseSection {
      return currentSection();
    },

    get element(): HTMLElement {
      return root;
    },

    setOpen,

    toggle(): boolean {
      setOpen(!isOpen);
      return isOpen;
    },

    setSection(section: PauseSection): void {
      const idx = SECTIONS.findIndex((s) => s.id === section);
      if (idx >= 0) {
        sectionIndex = idx;
        rowIndex = 0;
        focusZone = section === 'resume' ? 'rail' : 'panel';
        render();
      }
    },

    setDevice(next: InputDevice): void {
      if (device === next) return;
      device = next;
      if (isOpen) render();
    },

    handleNav(action: MenuNavAction): void {
      if (!isOpen) return;
      const sec = currentSection();
      const rows = rowsForSection(sec);

      if (focusZone === 'rail') {
        if (action === 'up') {
          sectionIndex = (sectionIndex - 1 + SECTIONS.length) % SECTIONS.length;
          rowIndex = 0;
          render();
        } else if (action === 'down') {
          sectionIndex = (sectionIndex + 1) % SECTIONS.length;
          rowIndex = 0;
          render();
        } else if (action === 'confirm' || action === 'right') {
          if (sec === 'resume') {
            if (action === 'confirm') {
              setOpen(false);
              onResume?.();
            }
          } else {
            focusZone = 'panel';
            rowIndex = 0;
            restartConfirmIndex = 1;
            render();
          }
        } else if (action === 'back') {
          setOpen(false);
          onResume?.();
        }
        return;
      }

      // Focus inside right panel
      if (sec === 'restart') {
        if (action === 'left' || action === 'right' || action === 'up' || action === 'down') {
          restartConfirmIndex = restartConfirmIndex === 0 ? 1 : 0;
          render();
        } else if (action === 'confirm') {
          if (restartConfirmIndex === 0) {
            setOpen(false);
            onRestart?.();
          } else {
            focusZone = 'rail';
            render();
          }
        } else if (action === 'back') {
          focusZone = 'rail';
          render();
        }
        return;
      }

      if (rows.length === 0) {
        if (action === 'back' || action === 'left') {
          focusZone = 'rail';
          render();
        }
        return;
      }

      const row = rows[rowIndex]!;
      if (action === 'up') {
        rowIndex = (rowIndex - 1 + rows.length) % rows.length;
        render();
      } else if (action === 'down') {
        rowIndex = (rowIndex + 1) % rows.length;
        render();
      } else if (action === 'left') {
        adjustRow(row, -1);
      } else if (action === 'right') {
        adjustRow(row, 1);
      } else if (action === 'confirm') {
        if (row.kind === 'choice') adjustRow(row, 1);
      } else if (action === 'back') {
        focusZone = 'rail';
        render();
      }
    },

    dispose(): void {
      unsubSettings();
      root.remove();
    },
  };
}
