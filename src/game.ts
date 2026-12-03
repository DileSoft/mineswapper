export interface Coord {
  row: number;
  col: number;
}

export interface GameConfig {
  rows: number;
  cols: number;
  mines: number;
}

export interface Level extends GameConfig {
  id: string;
  name: string;
}

export const LEVELS: readonly Level[] = [
  { id: 'beginner', name: 'Новичок', rows: 9, cols: 9, mines: 10 },
  { id: 'amateur', name: 'Любитель', rows: 16, cols: 16, mines: 40 },
  { id: 'expert', name: 'Профи', rows: 16, cols: 30, mines: 99 },
] as const;

export interface Cell {
  mine: boolean;
  revealed: boolean;
  flagged: boolean;
  adjacent: number;
  exploded: boolean;
}

export type GameStatus = 'ready' | 'playing' | 'exploded' | 'lost' | 'won';

export type RevealOutcome =
  | { kind: 'ignored' }
  | { kind: 'exploded'; row: number; col: number }
  | { kind: 'won' }
  | { kind: 'revealed'; cells: Coord[] };

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

function keyOf(row: number, col: number): string {
  return `${row}:${col}`;
}

export class MinesweeperGame {
  readonly rows: number;
  readonly cols: number;
  readonly mines: number;
  readonly cells: Cell[][];

  status: GameStatus = 'ready';
  explosion: Coord | null = null;
  undos = 0;

  private revealedCount = 0;
  private flagCount = 0;
  private startedAt: number | null = null;
  private elapsedMs = 0;

  constructor(config: GameConfig) {
    if (config.rows < 2 || config.cols < 2) {
      throw new Error('Поле должно быть не меньше 2×2.');
    }
    const total = config.rows * config.cols;
    if (config.mines < 1 || config.mines >= total) {
      throw new Error('Некорректное количество мин.');
    }

    this.rows = config.rows;
    this.cols = config.cols;
    this.mines = config.mines;
    this.cells = Array.from({ length: this.rows }, () =>
      Array.from({ length: this.cols }, (): Cell => ({
        mine: false,
        revealed: false,
        flagged: false,
        adjacent: 0,
        exploded: false,
      })),
    );
  }

  get minesLeft(): number {
    return this.mines - this.flagCount;
  }

  get flags(): number {
    return this.flagCount;
  }

  get openedCount(): number {
    return this.revealedCount;
  }

  elapsedSeconds(): number {
    const running = this.startedAt === null ? 0 : Date.now() - this.startedAt;
    return Math.floor((this.elapsedMs + running) / 1000);
  }

  cellAt(row: number, col: number): Cell | undefined {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) {
      return undefined;
    }
    return this.cells[row][col];
  }

  reveal(row: number, col: number): RevealOutcome {
    if (this.status === 'exploded' || this.status === 'lost' || this.status === 'won') {
      return { kind: 'ignored' };
    }

    const cell = this.cellAt(row, col);
    if (!cell || cell.revealed || cell.flagged) {
      return { kind: 'ignored' };
    }

    if (this.status === 'ready') {
      this.begin(row, col);
    }

    if (cell.mine) {
      cell.revealed = true;
      cell.exploded = true;
      this.revealedCount += 1;
      this.explosion = { row, col };
      this.status = 'exploded';
      this.pauseTimer();
      return { kind: 'exploded', row, col };
    }

    const opened: Coord[] = [];
    this.floodReveal(row, col, opened);

    if (this.revealedCount === this.rows * this.cols - this.mines) {
      this.finishWin();
      return { kind: 'won' };
    }

    return { kind: 'revealed', cells: opened };
  }

  toggleFlag(row: number, col: number): boolean {
    if (this.status !== 'ready' && this.status !== 'playing') {
      return false;
    }
    const cell = this.cellAt(row, col);
    if (!cell || cell.revealed) {
      return false;
    }
    cell.flagged = !cell.flagged;
    this.flagCount += cell.flagged ? 1 : -1;
    return true;
  }

  /**
   * Отменяет взрыв. Все мины заново расставляются по неоткрытым клеткам,
   * а числа на уже открытых клетках пересчитываются — информация устаревает.
   */
  undoExplosion(): boolean {
    if (this.status !== 'exploded' || this.explosion === null) {
      return false;
    }

    const { row, col } = this.explosion;
    const explodedCell = this.cells[row][col];
    explodedCell.revealed = false;
    explodedCell.exploded = false;
    this.revealedCount -= 1;

    const unopened: Coord[] = [];
    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        if (!this.cells[r][c].revealed) {
          unopened.push({ row: r, col: c });
        }
      }
    }

    if (unopened.length < this.mines) {
      // Защитный сценарий: восстанавливаем открытую клетку и не трогаем поле.
      explodedCell.revealed = true;
      explodedCell.exploded = true;
      this.revealedCount += 1;
      return false;
    }

    const oldMineKeys = new Set<string>();
    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        if (this.cells[r][c].mine) {
          oldMineKeys.add(keyOf(r, c));
        }
      }
    }

    // Клетку, на которой произошёл взрыв, по возможности оставляем безопасной.
    let candidates = unopened.filter((c) => c.row !== row || c.col !== col);
    if (candidates.length < this.mines) {
      candidates = unopened;
    }

    let chosen: Coord[] = [];
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const pick = shuffle([...candidates]).slice(0, this.mines);
      const nextKeys = new Set(pick.map((c) => keyOf(c.row, c.col)));
      const sameLayout = pick.length === this.mines && [...nextKeys].every((k) => oldMineKeys.has(k));
      if (!sameLayout) {
        chosen = pick;
        break;
      }
    }
    if (chosen.length === 0) {
      chosen = shuffle([...unopened]).slice(0, this.mines);
    }

    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        this.cells[r][c].mine = false;
      }
    }
    for (const { row: r, col: c } of chosen) {
      this.cells[r][c].mine = true;
    }

    this.computeAdjacent();
    this.explosion = null;
    this.status = 'playing';
    this.undos += 1;
    this.startedAt = Date.now();
    return true;
  }

  surrender(): void {
    if (this.status === 'lost' || this.status === 'won') {
      return;
    }
    this.status = 'lost';
    this.pauseTimer();
  }

  private begin(row: number, col: number): void {
    this.status = 'playing';
    this.startedAt = Date.now();
    this.placeMines({ row, col });
    this.computeAdjacent();
  }

  private placeMines(safe: Coord): void {
    const coords: Coord[] = [];
    const inSafeZone = (r: number, c: number): boolean =>
      Math.abs(r - safe.row) <= 1 && Math.abs(c - safe.col) <= 1;

    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        if (!inSafeZone(r, c)) {
          coords.push({ row: r, col: c });
        }
      }
    }

    if (coords.length < this.mines) {
      coords.length = 0;
      for (let r = 0; r < this.rows; r += 1) {
        for (let c = 0; c < this.cols; c += 1) {
          if (r !== safe.row || c !== safe.col) {
            coords.push({ row: r, col: c });
          }
        }
      }
    }

    shuffle(coords);
    for (let i = 0; i < this.mines; i += 1) {
      const spot = coords[i];
      this.cells[spot.row][spot.col].mine = true;
    }
  }

  private computeAdjacent(): void {
    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        let count = 0;
        for (const [nr, nc] of this.neighbors(r, c)) {
          if (this.cells[nr][nc].mine) {
            count += 1;
          }
        }
        this.cells[r][c].adjacent = count;
      }
    }
  }

  private floodReveal(row: number, col: number, opened: Coord[]): void {
    const cell = this.cells[row][col];
    if (cell.revealed || cell.flagged || cell.mine) {
      return;
    }

    cell.revealed = true;
    this.revealedCount += 1;
    opened.push({ row, col });

    if (cell.adjacent > 0) {
      return;
    }

    for (const [nr, nc] of this.neighbors(row, col)) {
      const neighbor = this.cells[nr][nc];
      if (!neighbor.revealed && !neighbor.flagged && !neighbor.mine) {
        this.floodReveal(nr, nc, opened);
      }
    }
  }

  private neighbors(row: number, col: number): Array<[number, number]> {
    const result: Array<[number, number]> = [];
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) {
          continue;
        }
        const r = row + dr;
        const c = col + dc;
        if (r >= 0 && r < this.rows && c >= 0 && c < this.cols) {
          result.push([r, c]);
        }
      }
    }
    return result;
  }

  private finishWin(): void {
    this.status = 'won';
    this.pauseTimer();

    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        const cell = this.cells[r][c];
        if (cell.mine) {
          cell.flagged = true;
        } else {
          cell.flagged = false;
          if (!cell.revealed) {
            cell.revealed = true;
            this.revealedCount += 1;
          }
        }
      }
    }
    this.flagCount = this.mines;
  }

  private pauseTimer(): void {
    if (this.startedAt !== null) {
      this.elapsedMs += Date.now() - this.startedAt;
      this.startedAt = null;
    }
  }
}
