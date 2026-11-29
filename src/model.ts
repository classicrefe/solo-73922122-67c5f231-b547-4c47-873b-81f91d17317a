// 领域模型：色稿、色版、实印记录、签样、补印求解。
// 本文件不依赖 DOM，便于单元测试。

export type ColorId = string;
/** 空格键，如 "2,3"（0 起） */
export type CellKey = string;

export interface ColorDef {
  id: ColorId;
  name: string;
  hex: string;
}

/** 可选墨色。空白（纸色）不能作为墨色，因为墨盖不掉。 */
export const INK_COLORS: ColorDef[] = [
  { id: 'red', name: '红', hex: '#d23737' },
  { id: 'blue', name: '蓝', hex: '#2f5fc4' },
  { id: 'yellow', name: '黄', hex: '#d9a800' },
  { id: 'black', name: '黑', hex: '#262626' },
  { id: 'green', name: '绿', hex: '#2e8f4e' },
  { id: 'orange', name: '橙', hex: '#dd7a1f' },
  { id: 'purple', name: '紫', hex: '#7b4fb0' },
  { id: 'cyan', name: '青', hex: '#1f9494' },
];

export const PAPER_HEX = '#ffffff';

export function colorName(id: ColorId | null): string {
  if (id === null) return '空白';
  return INK_COLORS.find((c) => c.id === id)?.name ?? id;
}

export function colorHex(id: ColorId | null): string {
  if (id === null) return PAPER_HEX;
  return INK_COLORS.find((c) => c.id === id)?.hex ?? '#999';
}

export const MAX_SIDE = 8;
export const MAX_PLATES = 8;

export interface Plate {
  id: number; // 版号，从 1 起
  color: ColorId;
  cells: CellKey[]; // 预计落墨格
}

export interface PrintEvent {
  plateId: number;
  cells: CellKey[]; // 实印落墨格（可更正）
}

export interface State {
  rows: number;
  cols: number;
  /** 目标色稿，null 表示留白 */
  target: (ColorId | null)[][];
  plates: Plate[];
  /** 开印后色稿与色版固定 */
  locked: boolean;
  /** 实印记录，按登记顺序 */
  prints: PrintEvent[];
  /** 签样格 */
  signed: CellKey[];
}

export const keyOf = (r: number, c: number): CellKey => `${r},${c}`;

export function parseKey(k: CellKey): [number, number] {
  const [r, c] = k.split(',').map(Number);
  return [r, c];
}

export function cellLabel(k: CellKey): string {
  const [r, c] = parseKey(k);
  return `(${r + 1}行,${c + 1}列)`;
}

export function emptyGrid<T>(rows: number, cols: number, v: T): T[][] {
  return Array.from({ length: rows }, () => Array<T>(cols).fill(v));
}

export function blankTarget(rows: number, cols: number): (ColorId | null)[][] {
  return emptyGrid<ColorId | null>(rows, cols, null);
}

export function newState(rows = 5, cols = 5): State {
  return { rows, cols, target: blankTarget(rows, cols), plates: [], locked: false, prints: [], signed: [] };
}

export function sortCells(cells: Iterable<CellKey>): CellKey[] {
  return [...cells].sort((a, b) => {
    const [ar, ac] = parseKey(a);
    const [br, bc] = parseKey(b);
    return ar !== br ? ar - br : ac - bc;
  });
}

/** 纸面现状：按实印顺序叠印，后印盖住先印。 */
export function paperAfter(rows: number, cols: number, plates: Plate[], prints: PrintEvent[]): (ColorId | null)[][] {
  const paper = blankTarget(rows, cols);
  const colorOf = new Map(plates.map((p) => [p.id, p.color]));
  for (const ev of prints) {
    const color = colorOf.get(ev.plateId);
    if (color === undefined) continue;
    for (const k of ev.cells) {
      const [r, c] = parseKey(k);
      if (r >= 0 && r < rows && c >= 0 && c < cols) paper[r][c] = color;
    }
  }
  return paper;
}

export function gridsEqual(a: (ColorId | null)[][], b: (ColorId | null)[][]): boolean {
  if (a.length !== b.length) return false;
  for (let r = 0; r < a.length; r++) {
    if (a[r].length !== b[r].length) return false;
    for (let c = 0; c < a[r].length; c++) if (a[r][c] !== b[r][c]) return false;
  }
  return true;
}

/** 误盖：实印落墨格超出该版预计落墨格的部分（即使颜色碰巧相同也算）。 */
export function misCoverByPrint(plates: Plate[], prints: PrintEvent[]): { printIndex: number; plateId: number; cells: CellKey[] }[] {
  const byId = new Map(plates.map((p) => [p.id, p]));
  const out: { printIndex: number; plateId: number; cells: CellKey[] }[] = [];
  prints.forEach((ev, i) => {
    const plate = byId.get(ev.plateId);
    if (!plate) return;
    const expected = new Set(plate.cells);
    const extra = sortCells(ev.cells.filter((k) => !expected.has(k)));
    if (extra.length > 0) out.push({ printIndex: i, plateId: ev.plateId, cells: extra });
  });
  return out;
}

/** 余下色版：每版最多印一次。 */
export function remainingPlates(plates: Plate[], prints: PrintEvent[]): Plate[] {
  const used = new Set(prints.map((e) => e.plateId));
  return plates.filter((p) => !used.has(p.id));
}

/**
 * 用余下色版求印成色稿的最短顺序（每版最多一次）。
 * 约束：补印不得盖住签样格（含签样格的版不可用）。
 * 返回版号序列；已印成时返回空序列；无解返回 null。
 *
 * 做法：把每块色版的落墨格压成 64 位掩码。设最终印序为 p1…pk（p1 先印、pk 后印），
 * 则 pj 落墨后只有「不被 p(j+1)…pk 覆盖」的格会留到成品，这些格必须恰好都是它的墨色。
 * 从后往前做 2^m（m≤8，最多 256）子集枚举求出每块版集合是否可行及最少印次，
 * 再按版号升序回溯出一条字典序最小的可行印序。
 * 全程位运算，8×8、8 版全交叠且顺序冲突无解时也在毫秒级，不会再卡住页面。
 */
export function solveShortest(
  rows: number,
  cols: number,
  paper: (ColorId | null)[][],
  target: (ColorId | null)[][],
  remaining: Plate[],
  signed: Set<CellKey>,
): number[] | null {
  if (gridsEqual(paper, target)) return [];
  const n = rows * cols;
  const usable = remaining.filter((p) => p.cells.every((k) => !signed.has(k)));
  if (usable.length === 0) return null;

  const bit = (i: number): bigint => 1n << BigInt(i);

  const codeOf = new Map<ColorId | null, number>([[null, 0]]);
  const code = (v: ColorId | null): number => {
    const hit = codeOf.get(v);
    if (hit !== undefined) return hit;
    const next = codeOf.size;
    codeOf.set(v, next);
    return next;
  };
  const tgt = new Uint8Array(n);
  const start = new Uint8Array(n);
  let mismatchMask = 0n;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const t = target[r][c];
      const p = paper[r][c];
      tgt[i] = code(t);
      start[i] = code(p);
      if (t === null && p !== null) return null; // 留白格已着墨，墨盖不掉
      if (t !== p) mismatchMask |= bit(i);
    }
  }

  type Cand = { id: number; color: number; cover: bigint; own: bigint };
  const cand: Cand[] = [];
  for (const pl of usable) {
    const color = code(pl.color);
    let cover = 0n;
    let own = 0n;
    let blankHit = false;
    const seenCell = new Set<number>();
    for (const k of pl.cells) {
      const [r, c] = parseKey(k);
      if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
      const i = r * cols + c;
      if (seenCell.has(i)) continue;
      seenCell.add(i);
      if (tgt[i] === 0) {
        blankHit = true; // 这版一落墨就会弄脏色稿留白格，永远不能用
        break;
      }
      cover |= bit(i);
      if (tgt[i] === color) own |= bit(i);
    }
    // 没有任何一格的色稿要这版墨色：它的墨总会被后印盖掉，整版可以不印。
    if (blankHit || cover === 0n || own === 0n) continue;
    cand.push({ id: pl.id, color, cover, own });
  }
  if (cand.length === 0) return null;

  const m = cand.length;
  const size = 1 << m;
  // union[mask]：这些版合起来能着墨的格
  const union: bigint[] = new Array<bigint>(size).fill(0n);
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    const i = 31 - Math.clz32(low);
    union[mask] = union[mask ^ low] | cand[i].cover;
  }

  // 从后往前：mask 为「最后印」逐步往前加入的版集合。
  // 新加入的版 i 露出（未被后印版覆盖）的格必须全是色稿要它墨色的格。
  const reachable = new Uint8Array(size);
  reachable[0] = 1;
  for (let mask = 1; mask < size; mask++) {
    for (let i = 0; i < m; i++) {
      if ((mask & (1 << i)) === 0) continue;
      const rest = mask ^ (1 << i);
      if (!reachable[rest]) continue;
      const visible = cand[i].cover & ~union[rest];
      if ((visible & ~cand[i].own) !== 0n) continue;
      reachable[mask] = 1;
      break;
    }
  }

  // 印次最少、且所有需要改色的格都被补印版碰到（没被碰到的格只能靠原纸面，必须已对）。
  let bestCount = Infinity;
  for (let mask = 0; mask < size; mask++) {
    if (!reachable[mask]) continue;
    if ((mismatchMask & ~union[mask]) !== 0n) continue;
    let count = 0;
    for (let x = mask; x !== 0; x &= x - 1) count++;
    if (count < bestCount) bestCount = count;
  }
  if (bestCount === Infinity) return null;
  if (bestCount === 0) return [];

  // 按版号升序回溯，取长度最短、字典序最小的可行印序。
  // 剪枝：某格若不会再被任何未选版覆盖，它当前颜色就必须已经等于色稿色。
  const orderIdx = cand.map((_, i) => i).sort((a, b) => cand[a].id - cand[b].id);
  const bits: bigint[] = Array.from({ length: n }, (_, i) => bit(i));
  // 每格会被哪些（候选）版覆盖，m≤8 可用 number 位集
  const cellPlates = new Array<number>(n).fill(0);
  cand.forEach((p, i) => {
    for (let j = 0; j < n; j++) if ((p.cover & bits[j]) !== 0n) cellPlates[j] |= 1 << i;
  });
  const candCells = cand.map((p) => {
    const out: number[] = [];
    for (let j = 0; j < n; j++) if ((p.cover & bits[j]) !== 0n) out.push(j);
    return out;
  });

  const grid = start.slice();
  const order: number[] = [];
  const used = new Array<boolean>(m).fill(false);

  const search = (count: number, chosenMask: number): number[] | null => {
    if (order.length === count) {
      for (let i = 0; i < n; i++) if (grid[i] !== tgt[i]) return null;
      return order.slice();
    }
    for (const i of orderIdx) {
      if (used[i]) continue;
      used[i] = true;
      const p = cand[i];
      const touched: number[] = [];
      const before: number[] = [];
      for (const j of candCells[i]) {
        if (grid[j] !== p.color) {
          touched.push(j);
          before.push(grid[j]);
          grid[j] = p.color;
        }
      }
      order.push(i);

      const nextMask = chosenMask | (1 << i);
      let ok = true;
      for (let j = 0; j < n; j++) {
        if ((cellPlates[j] & ~nextMask) !== 0) continue; // 后续还有版会覆盖此格
        if (grid[j] !== tgt[j]) {
          ok = false;
          break;
        }
      }
      let found: number[] | null = null;
      if (ok) found = search(count, nextMask);

      order.pop();
      for (let t = touched.length - 1; t >= 0; t--) grid[touched[t]] = before[t];
      used[i] = false;
      if (found) return found;
    }
    return null;
  };

  // 先按 DP 的最少印次尝试；万一该长度在当前纸面上不可达，再逐次加长（版数 ≤8，代价可控）。
  for (let count = bestCount; count <= m; count++) {
    const found = search(count, 0);
    if (found) return found.map((i) => cand[i].id);
  }
  return null;
}

/** 无解时尽量给出逐格原因。 */
export function explainNoSolution(
  rows: number,
  cols: number,
  paper: (ColorId | null)[][],
  target: (ColorId | null)[][],
  remaining: Plate[],
  signed: Set<CellKey>,
): string[] {
  const msgs: string[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (paper[r][c] === target[r][c]) continue;
      const k = keyOf(r, c);
      const need = target[r][c];
      if (need === null) {
        msgs.push(`${cellLabel(k)} 色稿留白，但纸面已着${colorName(paper[r][c])}墨，墨盖不掉，无法补回`);
        continue;
      }
      const cand = remaining.filter((p) => p.color === need && p.cells.includes(k));
      if (cand.length === 0) {
        msgs.push(`${cellLabel(k)} 需补${colorName(need)}，余下色版中没有覆盖该格的${colorName(need)}版`);
      } else if (cand.every((p) => p.cells.some((k2) => signed.has(k2)))) {
        msgs.push(`${cellLabel(k)} 需补${colorName(need)}，但能补的版（${cand.map((p) => `版${p.id}`).join('、')}）会盖住签样格`);
      }
    }
  }
  if (msgs.length === 0) {
    msgs.push('余下色版的叠印顺序无法同时满足所有格（后印盖先印相互冲突），无解');
  }
  return msgs;
}

export interface Derived {
  paper: (ColorId | null)[][];
  misCover: { printIndex: number; plateId: number; cells: CellKey[] }[];
  misCoverCells: Set<CellKey>;
  /** 签样格中与色稿不符（或未着墨）的格 */
  signMismatch: CellKey[];
  remaining: Plate[];
  /** 当前纸面是否已印成色稿 */
  solved: boolean;
  /** 补印顺序（版号）。已撤下时为 null。 */
  plan: number[] | null;
  /** 是否因误盖/签样不符/无解而撤下补印顺序 */
  withdrawn: boolean;
  reasons: string[];
}

/** 由实印与签样推导全部展示信息；实印或签样有改动时重算（调用方每次渲染都调它）。 */
export function derive(state: State): Derived {
  const { rows, cols, target, plates, prints } = state;
  const signed = new Set(state.signed);
  const paper = paperAfter(rows, cols, plates, prints);
  const misCover = misCoverByPrint(plates, prints);
  const misCoverCells = new Set<CellKey>(misCover.flatMap((m) => m.cells));
  const signMismatch = sortCells(
    state.signed.filter((k) => {
      const [r, c] = parseKey(k);
      return r < 0 || r >= rows || c < 0 || c >= cols || paper[r][c] === null || paper[r][c] !== target[r][c];
    }),
  );
  // 每版只印一次：同一版重复登记属于录入错误，撤下补印顺序并提示处理。
  const seenPlate = new Set<number>();
  const duplicatePrints: { printIndex: number; plateId: number }[] = [];
  prints.forEach((ev, i) => {
    if (seenPlate.has(ev.plateId)) duplicatePrints.push({ printIndex: i, plateId: ev.plateId });
    else seenPlate.add(ev.plateId);
  });
  const remaining = remainingPlates(plates, prints);

  // 开印前色稿与色版仍可改，推演结果没有意义；直接跳过求解，保证换画笔/点版不卡顿。
  if (!state.locked) {
    return {
      paper,
      misCover,
      misCoverCells,
      signMismatch,
      remaining,
      solved: false,
      plan: null,
      withdrawn: false,
      reasons: [],
    };
  }

  const solved = gridsEqual(paper, target);

  const reasons: string[] = [];
  for (const m of misCover) {
    reasons.push(
      `第${m.printIndex + 1}次实印（版${m.plateId}）误盖${m.cells.length}格：${m.cells.map(cellLabel).join('、')}；请更正落墨格`,
    );
  }
  for (const dup of duplicatePrints) {
    reasons.push(`第${dup.printIndex + 1}次实印重复登记版${dup.plateId}（每版只印一次）；请更正或撤销这次实印`);
  }
  for (const k of signMismatch) {
    const [r, c] = parseKey(k);
    const now = paper[r]?.[c] ?? null;
    reasons.push(`签样格${cellLabel(k)}现为${colorName(now)}，与色稿${colorName(target[r]?.[c] ?? null)}不符`);
  }

  let plan: number[] | null = null;
  let withdrawn = false;
  if (misCover.length > 0 || signMismatch.length > 0 || duplicatePrints.length > 0) {
    withdrawn = true; // 有误盖、签样色不符或重复登记：撤下补印顺序
  } else if (solved) {
    plan = [];
  } else {
    plan = solveShortest(rows, cols, paper, target, remaining, signed);
    if (plan === null) {
      withdrawn = true;
      reasons.push(...explainNoSolution(rows, cols, paper, target, remaining, signed));
    }
  }

  return { paper, misCover, misCoverCells, signMismatch, remaining, solved, plan, withdrawn, reasons };
}
