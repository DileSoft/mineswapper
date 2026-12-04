import './style.css';
import { LEVELS, MinesweeperGame, type Coord, type Level } from './game';
import { SoundFX } from './sound';

const LEVEL_KEY = 'minesweeper-undo-level';
const BEST_KEY = 'minesweeper-undo-best-v1';

type BestTimes = Record<string, number>;

type OverlayAction = {
  label: string;
  variant?: 'primary' | 'ghost' | 'danger';
  onClick: () => void;
};

type OverlayTone = 'danger' | 'win' | 'neutral';

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Не найден элемент: ${selector}`);
  }
  return element;
}

const boardEl = must<HTMLDivElement>('#board');
const boardWrapEl = must<HTMLDivElement>('#board-wrap');
const mineCountEl = must<HTMLElement>('#mine-count');
const timerEl = must<HTMLElement>('#timer');
const undoCountEl = must<HTMLElement>('#undo-count');
const bestTimeEl = must<HTMLElement>('#best-time');
const difficultyEl = must<HTMLDivElement>('#difficulty');
const flagModeEl = must<HTMLButtonElement>('#flag-mode');
const restartEl = must<HTMLButtonElement>('#restart');
const soundEl = must<HTMLButtonElement>('#sound');
const soundIconEl = must<HTMLElement>('#sound-icon');

const overlayEl = must<HTMLDivElement>('#overlay');
const modalEl = must<HTMLDivElement>('#modal');
const modalIconEl = must<HTMLElement>('#modal-icon');
const modalTitleEl = must<HTMLElement>('#modal-title');
const modalTextEl = must<HTMLElement>('#modal-text');
const modalActionsEl = must<HTMLDivElement>('#modal-actions');
const modalNoteEl = must<HTMLElement>('#modal-note');
const toastEl = must<HTMLDivElement>('#toast');

const confirmOverlayEl = must<HTMLDivElement>('#confirm-overlay');
const confirmIconEl = must<HTMLElement>('#confirm-icon');
const confirmTitleEl = must<HTMLElement>('#confirm-title');
const confirmTextEl = must<HTMLElement>('#confirm-text');
const confirmYesEl = must<HTMLButtonElement>('#confirm-yes');
const confirmNoEl = must<HTMLButtonElement>('#confirm-no');

const sound = new SoundFX();

function loadBestTimes(): BestTimes {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return {};
    }
    const result: BestTimes = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveBestTimes(times: BestTimes): void {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(times));
  } catch {
    // Хранилище может быть недоступно — игра всё равно работает.
  }
}

function loadLevelIndex(): number {
  try {
    const saved = localStorage.getItem(LEVEL_KEY);
    const index = LEVELS.findIndex((level) => level.id === saved);
    return index >= 0 ? index : 0;
  } catch {
    return 0;
  }
}

let levelIndex = loadLevelIndex();
let bestTimes = loadBestTimes();
let flagMode = false;
let cellButtons: HTMLButtonElement[][] = [];
let fitFrame = 0;
let toastTimer: number | undefined;

let pendingConfirm: (() => void) | null = null;
let confirmReturnFocus: HTMLElement | null = null;

type TouchState = {
  pointerId: number;
  button: HTMLButtonElement;
  row: number;
  col: number;
  timer: number;
  startX: number;
  startY: number;
};

let touchState: TouchState | null = null;
let suppressTouchClick = false;

function currentLevel(): Level {
  return LEVELS[levelIndex];
}

function createGame(): MinesweeperGame {
  return new MinesweeperGame(currentLevel());
}

let game = createGame();

function formatTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function updateDifficultyButtons(): void {
  const activeLevel = currentLevel().id;
  for (const button of difficultyEl.querySelectorAll<HTMLButtonElement>('[data-level]')) {
    const isActive = button.dataset.level === activeLevel;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  }
}

function updateBestTime(): void {
  const best = bestTimes[currentLevel().id];
  bestTimeEl.textContent = best === undefined ? '—' : formatTime(best);
}

function updateHud(): void {
  mineCountEl.textContent = String(game.minesLeft);
  timerEl.textContent = formatTime(game.elapsedSeconds());
  undoCountEl.textContent = String(game.undos);

  const face =
    game.status === 'lost' || game.status === 'exploded'
      ? '😵'
      : game.status === 'won'
        ? '😎'
        : '🙂';
  restartEl.textContent = face;
  restartEl.setAttribute(
    'aria-label',
    game.status === 'won' || game.status === 'lost' ? 'Начать новую игру' : 'Новая игра',
  );
}

function renderBoard(opened: Coord[] = []): void {
  const popped = new Set(opened.map((cell) => `${cell.row}:${cell.col}`));
  const isLost = game.status === 'lost';

  for (let row = 0; row < game.rows; row += 1) {
    for (let col = 0; col < game.cols; col += 1) {
      const cell = game.cells[row][col];
      const button = cellButtons[row][col];
      const classes = ['cell'];
      let content = '';
      let label = `Клетка ${row + 1}, ${col + 1}`;

      if (cell.exploded) {
        classes.push('revealed', 'exploded');
        content = '💥';
        label += ', здесь произошёл взрыв';
      } else if (isLost && cell.flagged && !cell.mine) {
        classes.push('closed', 'flagged', 'wrong-flag');
        content = '❌';
        label += ', неверный флажок';
      } else if (isLost && cell.mine) {
        classes.push('revealed', 'mine');
        content = '💣';
        label += ', мина';
      } else if (cell.revealed) {
        classes.push('revealed');
        if (cell.mine) {
          classes.push('mine');
          content = '💣';
          label += ', мина';
        } else if (cell.adjacent > 0) {
          classes.push(`n${cell.adjacent}`);
          content = String(cell.adjacent);
          label += `, мин рядом: ${cell.adjacent}`;
        } else {
          label += ', пусто';
        }
      } else if (cell.flagged) {
        classes.push('closed', 'flagged');
        content = '🚩';
        label += ', флажок';
      } else {
        classes.push('closed');
        label += ', закрыта';
      }

      if (popped.has(`${row}:${col}`)) {
        classes.push('pop');
      }

      button.className = classes.join(' ');
      button.textContent = content;
      button.setAttribute('aria-label', label);
    }
  }
}

function buildBoard(): void {
  boardEl.replaceChildren();
  boardEl.style.setProperty('--cols', String(game.cols));
  cellButtons = [];

  const fragment = document.createDocumentFragment();
  for (let row = 0; row < game.rows; row += 1) {
    const rowButtons: HTMLButtonElement[] = [];
    for (let col = 0; col < game.cols; col += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell closed';
      button.dataset.row = String(row);
      button.dataset.col = String(col);
      button.setAttribute('role', 'gridcell');
      rowButtons.push(button);
      fragment.appendChild(button);
    }
    cellButtons.push(rowButtons);
  }
  boardEl.appendChild(fragment);

  renderBoard();
  fitBoard();
}

function fitBoard(): void {
  const gap = 3;
  const horizontalPadding = 18;
  const availableWidth = Math.max(240, boardWrapEl.clientWidth - horizontalPadding);
  const availableHeight = Math.max(300, window.innerHeight - 290);

  const byWidth = (availableWidth - gap * (game.cols - 1)) / game.cols;
  const byHeight = (availableHeight - gap * (game.rows - 1)) / game.rows;
  const size = Math.max(20, Math.min(46, Math.floor(Math.min(byWidth, byHeight))));

  boardEl.style.setProperty('--cell', `${size}px`);
}

function newGame(): void {
  cancelTouch();
  game = createGame();
  hideOverlay();
  buildBoard();
  updateHud();
  updateBestTime();
}

function hasActiveGame(): boolean {
  return game.status === 'playing' || game.status === 'exploded';
}

type ConfirmOptions = {
  icon?: string;
  title: string;
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
};

function openConfirm(options: ConfirmOptions): void {
  pendingConfirm = options.onConfirm;
  confirmIconEl.textContent = options.icon ?? '🔄';
  confirmTitleEl.textContent = options.title;
  confirmTextEl.textContent = options.text;
  confirmYesEl.textContent = options.confirmLabel;
  confirmReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  confirmOverlayEl.hidden = false;
  confirmYesEl.focus({ preventScroll: true });
}

function closeConfirm(restoreFocus = true): void {
  const focusTarget = confirmReturnFocus;
  confirmOverlayEl.hidden = true;
  pendingConfirm = null;
  confirmReturnFocus = null;
  if (restoreFocus && focusTarget?.isConnected) {
    focusTarget.focus({ preventScroll: true });
  }
}

function requestNewGame(): void {
  if (!hasActiveGame()) {
    newGame();
    return;
  }

  openConfirm({
    icon: '🔄',
    title: 'Начать новую игру?',
    text: 'Текущий прогресс будет потерян: открытые клетки, флажки и время.',
    confirmLabel: 'Да, начать заново',
    onConfirm: newGame,
  });
}

function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  if (toastTimer !== undefined) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = undefined;
  }, 2300);
}

function setFlagMode(enabled: boolean, announce = true): void {
  flagMode = enabled;
  flagModeEl.classList.toggle('active', enabled);
  flagModeEl.setAttribute('aria-pressed', String(enabled));
  if (announce) {
    showToast(
      enabled
        ? '🚩 Короткое нажатие — флажок, долгое — открыть клетку'
        : '👆 Короткое нажатие открывает клетку',
    );
  }
}

function revealAt(row: number, col: number): void {
  const outcome = game.reveal(row, col);

  if (outcome.kind === 'ignored') {
    return;
  }

  if (outcome.kind === 'exploded') {
    renderBoard();
    updateHud();
    sound.explode();
    boardEl.classList.remove('shake');
    void boardEl.offsetWidth;
    boardEl.classList.add('shake');
    window.setTimeout(() => boardEl.classList.remove('shake'), 520);
    showExplosionModal();
    return;
  }

  if (outcome.kind === 'won') {
    renderBoard();
    updateHud();
    sound.win();
    handleWin();
    return;
  }

  renderBoard(outcome.cells);
  updateHud();
  sound.reveal(outcome.cells.length);
}

function toggleFlagAt(row: number, col: number): void {
  if (!game.toggleFlag(row, col)) {
    return;
  }
  renderBoard();
  updateHud();
  sound.flag();
}

function handleWin(): void {
  const seconds = game.elapsedSeconds();
  const level = currentLevel();
  const previous = bestTimes[level.id];
  const isRecord = previous === undefined || seconds < previous;

  if (isRecord) {
    bestTimes = { ...bestTimes, [level.id]: seconds };
    saveBestTimes(bestTimes);
  }
  updateBestTime();
  showWinModal(seconds, previous, isRecord);
}

function undoExplosion(): void {
  if (!game.undoExplosion()) {
    return;
  }

  hideOverlay();
  renderBoard();
  boardEl.classList.add('scrambling');
  window.setTimeout(() => boardEl.classList.remove('scrambling'), 720);
  sound.undo();
  updateHud();
  showToast('💨 Мины перемещены по закрытым клеткам');
}

function surrender(): void {
  game.surrender();
  renderBoard();
  updateHud();
  sound.lose();
  showLostModal();
}

function openOverlay(options: {
  icon: string;
  title: string;
  text: string;
  note?: string;
  tone: OverlayTone;
  actions: OverlayAction[];
}): void {
  modalIconEl.textContent = options.icon;
  modalTitleEl.textContent = options.title;
  modalTextEl.textContent = options.text;
  modalNoteEl.textContent = options.note ?? '';
  modalNoteEl.hidden = !options.note;
  modalEl.dataset.tone = options.tone;
  modalActionsEl.replaceChildren();

  const fragment = document.createDocumentFragment();
  for (const action of options.actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn${action.variant ? ` btn-${action.variant}` : ''}`;
    button.textContent = action.label;
    button.addEventListener('click', () => {
      sound.click();
      action.onClick();
    });
    fragment.appendChild(button);
  }
  modalActionsEl.appendChild(fragment);

  overlayEl.hidden = false;
  modalActionsEl.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
}

function hideOverlay(): void {
  overlayEl.hidden = true;
  modalActionsEl.replaceChildren();
}

function showExplosionModal(): void {
  openOverlay({
    tone: 'danger',
    icon: '💥',
    title: 'Бум!',
    text: 'Вы подорвались. Отмените взрыв — все мины переедут на другие неоткрытые клетки. Числа на открытых клетках пересчитаются, так что старые выводы могут устареть.',
    note: 'Отменять можно сколько угодно раз. Плата за это — неопределённость, а не жизни.',
    actions: [
      { label: '⏪ Отменить взрыв', variant: 'primary', onClick: undoExplosion },
      { label: 'Сдаться', variant: 'ghost', onClick: surrender },
    ],
  });
}

function showWinModal(seconds: number, previous: number | undefined, isRecord: boolean): void {
  const notes: string[] = [];
  if (isRecord) {
    notes.push(`🏅 Новый рекорд: ${formatTime(seconds)}`);
  } else if (previous !== undefined) {
    notes.push(`Рекорд: ${formatTime(previous)}`);
  }
  notes.push(`Отмен: ${game.undos}`);

  openOverlay({
    tone: 'win',
    icon: '🏆',
    title: 'Поле очищено!',
    text: `Уровень «${currentLevel().name}» пройден за ${formatTime(seconds)}.`,
    note: notes.join(' · '),
    actions: [{ label: 'Играть снова', variant: 'primary', onClick: requestNewGame }],
  });
}

function showLostModal(): void {
  openOverlay({
    tone: 'danger',
    icon: '💣',
    title: 'Игра окончена',
    text: 'Мина всё-таки достала. В следующий раз отмените взрыв — правда, мины переедут, а числа придётся пересчитать.',
    note: `Открыто клеток: ${game.openedCount} · Отмен: ${game.undos}`,
    actions: [{ label: 'Попробовать снова', variant: 'primary', onClick: requestNewGame }],
  });
}

function cellFromEvent(event: Event): HTMLButtonElement | null {
  const target = event.target;
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest<HTMLButtonElement>('.cell');
}

function coordsFromButton(button: HTMLButtonElement): Coord | null {
  const row = Number(button.dataset.row);
  const col = Number(button.dataset.col);
  if (!Number.isInteger(row) || !Number.isInteger(col)) {
    return null;
  }
  return { row, col };
}

boardEl.addEventListener('click', (event) => {
  // Касания обрабатываются в pointer-событиях, чтобы действие не сработало дважды.
  if (suppressTouchClick) {
    suppressTouchClick = false;
    return;
  }

  const button = cellFromEvent(event);
  if (!button) {
    return;
  }
  const coords = coordsFromButton(button);
  if (!coords) {
    return;
  }
  if (flagMode) {
    toggleFlagAt(coords.row, coords.col);
  } else {
    revealAt(coords.row, coords.col);
  }
});

boardEl.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const button = cellFromEvent(event);
  if (!button) {
    return;
  }
  const coords = coordsFromButton(button);
  if (!coords) {
    return;
  }
  toggleFlagAt(coords.row, coords.col);
});

const LONG_PRESS_MS = 380;
const MOVE_TOLERANCE = 12;

function cancelTouch(): void {
  if (touchState === null) {
    return;
  }
  window.clearTimeout(touchState.timer);
  touchState.button.classList.remove('pressing');
  touchState = null;
}

function openCellFromTouch(row: number, col: number): void {
  const cell = game.cellAt(row, col);
  if (cell?.flagged) {
    toggleFlagAt(row, col);
  }
  revealAt(row, col);
}

function handleTouchTap(row: number, col: number): void {
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate(12);
  }
  if (flagMode) {
    toggleFlagAt(row, col);
  } else {
    revealAt(row, col);
  }
}

boardEl.addEventListener('pointerdown', (event) => {
  suppressTouchClick = event.pointerType !== 'mouse';
  if (event.pointerType === 'mouse') {
    return;
  }
  const button = cellFromEvent(event);
  if (!button) {
    return;
  }
  const coords = coordsFromButton(button);
  if (!coords) {
    return;
  }

  cancelTouch();
  button.classList.add('pressing');

  const timer = window.setTimeout(() => {
    if (touchState === null) {
      return;
    }
    const { row, col, button: pressed } = touchState;
    touchState = null;
    pressed.classList.remove('pressing');
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(28);
    }
    openCellFromTouch(row, col);
  }, LONG_PRESS_MS);

  touchState = {
    pointerId: event.pointerId,
    button,
    row: coords.row,
    col: coords.col,
    timer,
    startX: event.clientX,
    startY: event.clientY,
  };
});

function finishTouch(event: PointerEvent, cancelled: boolean): void {
  if (touchState === null || event.pointerId !== touchState.pointerId) {
    return;
  }

  const state = touchState;
  window.clearTimeout(state.timer);
  state.button.classList.remove('pressing');
  touchState = null;

  if (!cancelled) {
    handleTouchTap(state.row, state.col);
  }
}

window.addEventListener(
  'pointermove',
  (event) => {
    if (touchState === null || event.pointerId !== touchState.pointerId) {
      return;
    }
    const movedBy = Math.hypot(
      event.clientX - touchState.startX,
      event.clientY - touchState.startY,
    );
    if (movedBy > MOVE_TOLERANCE) {
      cancelTouch();
    }
  },
  { passive: true },
);

window.addEventListener('pointerup', (event) => {
  if (event.pointerType === 'mouse') {
    return;
  }
  finishTouch(event, false);
});

window.addEventListener('pointercancel', (event) => {
  if (event.pointerType === 'mouse') {
    return;
  }
  finishTouch(event, true);
});

difficultyEl.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest<HTMLButtonElement>('[data-level]');
  if (!button) {
    return;
  }
  const id = button.dataset.level;
  const index = LEVELS.findIndex((level) => level.id === id);
  if (index < 0) {
    return;
  }

  sound.click();
  const nextLevel = LEVELS[index];
  const applyLevel = (): void => {
    levelIndex = index;
    try {
      localStorage.setItem(LEVEL_KEY, nextLevel.id);
    } catch {
      // Не критично.
    }
    updateDifficultyButtons();
    newGame();
  };

  if (!hasActiveGame()) {
    applyLevel();
    return;
  }

  if (index === levelIndex) {
    openConfirm({
      icon: '🔄',
      title: 'Начать заново?',
      text: `Текущая игра на уровне «${nextLevel.name}» будет потеряна.`,
      confirmLabel: 'Да, начать заново',
      onConfirm: applyLevel,
    });
    return;
  }

  openConfirm({
    icon: '🎚️',
    title: 'Сменить сложность?',
    text: `Текущая игра будет прервана. Начнётся уровень «${nextLevel.name}».`,
    confirmLabel: 'Сменить сложность',
    onConfirm: applyLevel,
  });
});

restartEl.addEventListener('click', () => {
  sound.click();
  requestNewGame();
});

flagModeEl.addEventListener('click', () => {
  sound.click();
  setFlagMode(!flagMode);
});

soundEl.addEventListener('click', () => {
  const enabled = sound.toggle();
  soundIconEl.textContent = enabled ? '🔊' : '🔇';
  soundEl.setAttribute('aria-pressed', String(enabled));
});

confirmYesEl.addEventListener('click', () => {
  const action = pendingConfirm;
  sound.click();
  closeConfirm(false);
  action?.();
});

confirmNoEl.addEventListener('click', () => {
  sound.click();
  closeConfirm();
});

confirmOverlayEl.addEventListener('click', (event) => {
  if (event.target === confirmOverlayEl) {
    closeConfirm();
  }
});

confirmOverlayEl.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeConfirm();
    return;
  }
  if (event.key !== 'Tab') {
    return;
  }

  const focusable = [confirmYesEl, confirmNoEl];
  const index = focusable.indexOf(document.activeElement as HTMLButtonElement);
  if (event.shiftKey && index <= 0) {
    event.preventDefault();
    confirmNoEl.focus();
  } else if (!event.shiftKey && index === focusable.length - 1) {
    event.preventDefault();
    confirmYesEl.focus();
  }
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (!confirmOverlayEl.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeConfirm();
    }
    return;
  }
  const target = event.target;
  if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  suppressTouchClick = false;
  const key = event.key.toLowerCase();
  if (key === 'r' || key === 'к') {
    sound.click();
    requestNewGame();
  } else if (key === 'f' || key === 'а') {
    sound.click();
    setFlagMode(!flagMode);
  }
});

window.addEventListener('resize', () => {
  if (fitFrame !== 0) {
    cancelAnimationFrame(fitFrame);
  }
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    fitBoard();
  });
});

window.setInterval(() => {
  timerEl.textContent = formatTime(game.elapsedSeconds());
}, 250);

soundIconEl.textContent = sound.enabled ? '🔊' : '🔇';
soundEl.setAttribute('aria-pressed', String(sound.enabled));
updateDifficultyButtons();
setFlagMode(window.matchMedia('(pointer: coarse)').matches, false);
newGame();
