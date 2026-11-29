import { keyOf, newState, paperAfter, type State } from './model';

/**
 * 可试用样稿：5×5 色稿，3 块色版。
 * 按 版1(红) → 版2(蓝) → 版3(黄) 顺序以预计落墨格叠印即印成色稿。
 * 色稿本身由该叠印结果生成，保证自洽。
 */
export function buildSample(): State {
  const rows = 5;
  const cols = 5;
  const plates = [
    {
      id: 1,
      color: 'red',
      cells: [
        keyOf(0, 0), keyOf(0, 1), keyOf(0, 2),
        keyOf(1, 0), keyOf(1, 1), keyOf(1, 2),
        keyOf(2, 0), keyOf(2, 1), keyOf(2, 2),
      ],
    },
    {
      id: 2,
      color: 'blue',
      cells: [
        keyOf(1, 1), keyOf(1, 2), keyOf(1, 3),
        keyOf(2, 1), keyOf(2, 2), keyOf(2, 3),
      ],
    },
    {
      id: 3,
      color: 'yellow',
      cells: [keyOf(2, 2), keyOf(3, 2)],
    },
  ];
  const expectedPrints = plates.map((p) => ({ plateId: p.id, cells: p.cells }));
  const state = newState(rows, cols);
  state.plates = plates;
  state.target = paperAfter(rows, cols, plates, expectedPrints);
  return state;
}

/**
 * 8×8、8 块色版的交叠样稿：每块版覆盖约七成格，彼此大量交叠。
 * 色稿由 版1→版2→…→版8 的叠印结果生成：按版号顺序以预计落墨格实印即印成，保证自洽。
 */
export function buildOverlapSample(): State {
  const rows = 8;
  const cols = 8;
  const plateColors = ['red', 'blue', 'yellow', 'black', 'green', 'orange', 'purple', 'cyan'];
  const covers = (plateIndex: number, r: number, c: number): boolean =>
    (r * 13 + c * 7 + plateIndex * 29 + ((r * c + plateIndex) % 5) * 11) % 10 < 7;

  const plates = plateColors.map((color, i) => {
    const cells: string[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) if (covers(i + 1, r, c)) cells.push(keyOf(r, c));
    }
    return { id: i + 1, color, cells };
  });
  const target = paperAfter(
    rows,
    cols,
    plates,
    plates.map((p) => ({ plateId: p.id, cells: p.cells })),
  );
  const state = newState(rows, cols);
  state.plates = plates;
  state.target = target;
  return state;
}

/**
 * 8×8、8 块色版的最大交叠冲突样稿：每版都覆盖全部 64 格，色稿却是八色花纹。
 * 最后落墨的版会把整张纸染成一种颜色，因此任何叠印顺序都印不成色稿——用于验证无解推演。
 */
export function buildOverlapConflictSample(): State {
  const rows = 8;
  const cols = 8;
  const plateColors = ['red', 'blue', 'yellow', 'black', 'green', 'orange', 'purple', 'cyan'];
  const allCells: string[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) allCells.push(keyOf(r, c));
  const state = newState(rows, cols);
  state.plates = plateColors.map((color, i) => ({ id: i + 1, color, cells: [...allCells] }));
  state.target = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => plateColors[(r + c) % plateColors.length]),
  );
  return state;
}
