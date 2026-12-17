// 象棋規則引擎 + 經典電腦棋手（伺服器端權威）
// 由 Muse 版 server/src/engine.ts 忠實移植而來：邏輯、子力值、開局書、
// 記譜規則均相同，僅移除 TypeScript 型別標註與 Muse 相依性。
// 棋盤座標：row 0（頂，黑方底線）至 row 9（底，紅方底線）；col 0（左）至 col 8（右），以紅方視角為準。
// 棋子代碼：兩字元，首字顏色 r/b，次字種類 K 將帥 / A 士仕 / E 象相 / H 馬 / R 車 / C 炮 / P 兵卒。

export const idx = (row, col) => row * 9 + col;
export const rowOf = (i) => Math.floor(i / 9);
export const colOf = (i) => i % 9;
const inBoard = (r, c) => r >= 0 && r < 10 && c >= 0 && c < 9;
export const opp = (c) => (c === "r" ? "b" : "r");

export function initialBoard() {
  const b = Array(90).fill(null);
  const back = [
    [0, "R"], [1, "H"], [2, "E"], [3, "A"], [4, "K"], [5, "A"], [6, "E"], [7, "H"], [8, "R"],
  ];
  for (const [c, t] of back) {
    b[idx(0, c)] = `b${t}`;
    b[idx(9, c)] = `r${t}`;
  }
  b[idx(2, 1)] = "bC"; b[idx(2, 7)] = "bC";
  b[idx(7, 1)] = "rC"; b[idx(7, 7)] = "rC";
  for (const c of [0, 2, 4, 6, 8]) {
    b[idx(3, c)] = "bP";
    b[idx(6, c)] = "rP";
  }
  return b;
}

export function initialState() {
  const board = initialBoard();
  return { board, turn: "r", plies: [], positionKeys: [positionKey(board, "r")] };
}

export function positionKey(board, turn) {
  return board.map((p) => p ?? "..").join("") + turn;
}

function findGeneral(board, color) {
  const g = `${color}K`;
  for (let i = 0; i < 90; i++) if (board[i] === g) return i;
  return -1;
}

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function inPalace(color, r, c) {
  if (c < 3 || c > 5) return false;
  return color === "r" ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
}

/** 某格是否被 byColor 一方攻擊（含飛將規則）。 */
export function isAttacked(board, target, byColor) {
  const tr = rowOf(target), tc = colOf(target);
  // 直線：車、炮、飛將
  for (const [dr, dc] of DIRS4) {
    let r = tr + dr, c = tc + dc, screens = 0;
    while (inBoard(r, c)) {
      const p = board[idx(r, c)];
      if (p) {
        if (p[0] === byColor) {
          if (screens === 0 && (p[1] === "R" || p[1] === "K")) return true;
          if (screens === 1 && p[1] === "C") return true;
        }
        screens++;
        if (screens > 1) break;
      }
      r += dr; c += dc;
    }
  }
  // 馬（蹩馬腿以攻擊方位置計算）
  const horseJumps = [
    // [dr, dc] 由目標格反推馬的位置
    [2, 1], [2, -1], [-2, 1], [-2, -1],
    [1, 2], [-1, 2], [1, -2], [-1, -2],
  ];
  for (const [dr, dc] of horseJumps) {
    const r = tr + dr, c = tc + dc;
    if (!inBoard(r, c)) continue;
    if (board[idx(r, c)] !== `${byColor}H`) continue;
    // 腿格：貼近馬的直線格（由馬的位置起計，不是貼近目標）
    const legIndex = idx(
      Math.abs(dr) === 2 ? r - Math.sign(dr) : r,
      Math.abs(dc) === 2 ? c - Math.sign(dc) : c,
    );
    if (!board[legIndex]) return true;
  }
  // 兵卒：向前，過河後可橫行
  const fwd = byColor === "r" ? 1 : -1; // 攻擊方兵在目標的後方（相對其前進方向）
  const behind = idx(tr + fwd, tc);
  if (inBoard(tr + fwd, tc) && board[behind] === `${byColor}P`) return true;
  const crossed = (pRow) => (byColor === "r" ? pRow <= 4 : pRow >= 5);
  for (const dc of [-1, 1]) {
    const r = tr, c = tc + dc;
    if (inBoard(r, c) && board[idx(r, c)] === `${byColor}P` && crossed(r)) return true;
  }
  return false;
}

export function isInCheck(board, color) {
  const g = findGeneral(board, color);
  if (g < 0) return true;
  return isAttacked(board, g, opp(color));
}

/** 偽合法步（未驗證走後是否送將／飛將照面）。 */
function pseudoMoves(board, from) {
  const piece = board[from];
  if (!piece) return [];
  const color = piece[0];
  const type = piece[1];
  const r = rowOf(from), c = colOf(from);
  const out = [];
  const push = (rr, cc) => {
    if (!inBoard(rr, cc)) return;
    const t = board[idx(rr, cc)];
    if (!t || t[0] !== color) out.push(idx(rr, cc));
  };
  switch (type) {
    case "K": {
      for (const [dr, dc] of DIRS4) {
        const rr = r + dr, cc = c + dc;
        if (inPalace(color, rr, cc)) push(rr, cc);
      }
      // 飛將
      const foe = findGeneral(board, opp(color));
      if (foe >= 0 && colOf(foe) === c) {
        let clear = true;
        const [lo, hi] = [Math.min(r, rowOf(foe)), Math.max(r, rowOf(foe))];
        for (let rr = lo + 1; rr < hi; rr++) if (board[idx(rr, c)]) { clear = false; break; }
        if (clear) out.push(foe);
      }
      break;
    }
    case "A": {
      for (const [dr, dc] of DIAG) {
        const rr = r + dr, cc = c + dc;
        if (inPalace(color, rr, cc)) push(rr, cc);
      }
      break;
    }
    case "E": {
      for (const [dr, dc] of DIAG) {
        const rr = r + dr * 2, cc = c + dc * 2;
        if (!inBoard(rr, cc)) continue;
        if (color === "r" ? rr < 5 : rr > 4) continue; // 不過河
        if (board[idx(r + dr, c + dc)]) continue; // 塞象眼
        push(rr, cc);
      }
      break;
    }
    case "H": {
      const jumps = [
        [2, 1, 1, 0], [2, -1, 1, 0], [-2, 1, -1, 0], [-2, -1, -1, 0],
        [1, 2, 0, 1], [-1, 2, 0, 1], [1, -2, 0, -1], [-1, -2, 0, -1],
      ];
      for (const [dr, dc, lr, lc] of jumps) {
        if (!inBoard(r + lr, c + lc)) continue;
        if (board[idx(r + lr, c + lc)]) continue; // 蹩馬腿
        push(r + dr, c + dc);
      }
      break;
    }
    case "R": {
      for (const [dr, dc] of DIRS4) {
        let rr = r + dr, cc = c + dc;
        while (inBoard(rr, cc)) {
          const t = board[idx(rr, cc)];
          if (!t) out.push(idx(rr, cc));
          else { if (t[0] !== color) out.push(idx(rr, cc)); break; }
          rr += dr; cc += dc;
        }
      }
      break;
    }
    case "C": {
      for (const [dr, dc] of DIRS4) {
        let rr = r + dr, cc = c + dc, jumped = false;
        while (inBoard(rr, cc)) {
          const t = board[idx(rr, cc)];
          if (!jumped) {
            if (!t) out.push(idx(rr, cc));
            else jumped = true;
          } else if (t) {
            if (t[0] !== color) out.push(idx(rr, cc));
            break;
          }
          rr += dr; cc += dc;
        }
      }
      break;
    }
    case "P": {
      const fwd = color === "r" ? -1 : 1;
      push(r + fwd, c);
      const crossed = color === "r" ? r <= 4 : r >= 5;
      if (crossed) { push(r, c - 1); push(r, c + 1); }
      break;
    }
  }
  return out;
}

export function applyOnBoard(board, m) {
  const next = board.slice();
  next[m.to] = next[m.from] ?? null;
  next[m.from] = null;
  return next;
}

/** 全部合法步：偽合法步再剔除走後被將軍（含飛將照面）者。 */
export function legalMoves(board, color) {
  const moves = [];
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p || p[0] !== color) continue;
    for (const to of pseudoMoves(board, i)) {
      const next = applyOnBoard(board, { from: i, to });
      if (!isInCheck(next, color)) moves.push({ from: i, to });
    }
  }
  return moves;
}

// ---------- 四字標記法（WXF／傳統中文記譜） ----------

const RED_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const BLACK_NUM = ["１", "２", "３", "４", "５", "６", "７", "８", "９"];
const GLYPH = {
  K: { r: "帥", b: "將" },
  A: { r: "仕", b: "士" },
  E: { r: "相", b: "象" },
  H: { r: "馬", b: "馬" },
  R: { r: "車", b: "車" },
  C: { r: "炮", b: "炮" },
  P: { r: "兵", b: "卒" },
};

const fileOf = (color, col) => (color === "r" ? 9 - col : col + 1);
const numeral = (color, n) => (color === "r" ? RED_NUM[n - 1] : BLACK_NUM[n - 1]) ?? String(n);

export function notationFor(board, m) {
  const piece = board[m.from];
  if (!piece) return "";
  const color = piece[0];
  const type = piece[1];
  const glyph = GLYPH[type]?.[color] ?? "";
  const fr = rowOf(m.from), fc = colOf(m.from);
  const tr = rowOf(m.to), tc = colOf(m.to);

  // 同一直線（縱列）上有兩隻或以上相同棋子時，用 前／中／後 代替路數
  const sameFile = [];
  for (let r = 0; r < 10; r++) if (board[idx(r, fc)] === piece) sameFile.push(r);
  let head;
  if (sameFile.length >= 2) {
    // 前 = 最接近對方者：紅方向上（row 小），黑方向下（row 大）
    const ordered = color === "r" ? sameFile : sameFile.slice().reverse();
    const pos = ordered.indexOf(fr);
    const label = ordered.length >= 3 ? (pos === 0 ? "前" : pos === ordered.length - 1 ? "後" : "中") : pos === 0 ? "前" : "後";
    head = glyph + label;
  } else {
    head = glyph + numeral(color, fileOf(color, fc));
  }

  const forward = color === "r" ? tr < fr : tr > fr;
  const backward = color === "r" ? tr > fr : tr < fr;
  const dir = tr === fr ? "平" : forward ? "進" : backward ? "退" : "平";
  let dest;
  if (dir === "平" || type === "H" || type === "E" || type === "A") {
    dest = numeral(color, fileOf(color, tc));
  } else {
    dest = numeral(color, Math.abs(tr - fr));
  }
  return head + dir + dest;
}

// ---------- 經典電腦棋手 ----------

const VALUE = { K: 100000, R: 600, C: 300, H: 270, E: 120, A: 120, P: 60 };

function evaluate(board, color) {
  // 回傳以 color 一方為正的評估分
  let score = 0;
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p) continue;
    const r = rowOf(i), c = colOf(i);
    let v = VALUE[p[1]] ?? 0;
    if (p[1] === "P") {
      const crossed = p[0] === "r" ? r <= 4 : r >= 5;
      if (crossed) v += 60;
      v += p[0] === "r" ? (6 - Math.min(r, 6)) * 2 : (Math.max(r, 3) - 3) * 2;
      if (c >= 3 && c <= 5) v += 8;
    }
    if (p[1] === "H" && c >= 2 && c <= 6) v += 10;
    if (p[1] === "C" && c === 4) v += 8;
    score += p[0] === color ? v : -v;
  }
  return score;
}

const MATE = 1_000_000;

function orderMoves(board, moves) {
  return moves
    .map((m) => {
      const cap = board[m.to];
      const s = cap ? (VALUE[cap[1]] ?? 0) * 10 - (VALUE[(board[m.from] ?? "rP")[1]] ?? 0) : 0;
      return { m, s };
    })
    .sort((a, b) => b.s - a.s)
    .map((x) => x.m);
}

function search(board, color, depth, alpha, beta, ply) {
  if (depth === 0) return evaluate(board, color);
  const moves = legalMoves(board, color);
  if (moves.length === 0) return -MATE + ply; // 無棋可走（困斃或絕殺）判負
  let best = -Infinity;
  for (const m of orderMoves(board, moves)) {
    const next = applyOnBoard(board, m);
    const s = -search(next, opp(color), depth - 1, -beta, -alpha, ply + 1);
    if (s > best) best = s;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function bestMovesBySearch(board, color, depth) {
  const moves = legalMoves(board, color);
  const scored = moves.map((m) => {
    const next = applyOnBoard(board, m);
    const replies = legalMoves(next, opp(color));
    const score = replies.length === 0 ? MATE : -search(next, opp(color), depth - 1, -Infinity, Infinity, 1);
    return { move: m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// 開局書：電腦頭兩步的常見定式（from,to 以實際座標表示，須為合法步才採用）
function openingBook(state, color) {
  if (state.plies.length > 3) return null;
  const prefs =
    color === "b"
      ? [
          { from: idx(2, 7), to: idx(2, 4) }, // 炮８平５（中炮）
          { from: idx(0, 7), to: idx(2, 6) }, // 馬８進７
          { from: idx(0, 1), to: idx(2, 2) }, // 馬２進３
        ]
      : [
          { from: idx(7, 1), to: idx(7, 4) }, // 炮二平五（中炮）
          { from: idx(9, 1), to: idx(7, 2) }, // 馬二進三
          { from: idx(9, 7), to: idx(7, 6) }, // 馬八進七
        ];
  const legal = legalMoves(state.board, color);
  for (const p of prefs) {
    if (!state.plies.some((pl) => pl.color === color && pl.from === p.from)) {
      if (legal.some((m) => m.from === p.from && m.to === p.to)) return p;
    }
  }
  return null;
}

export function chooseComputerMove(state, difficulty) {
  const color = state.turn;
  const moves = legalMoves(state.board, color);
  if (moves.length === 0) return null;

  if (difficulty === "easy") {
    // 簡單：隨機為主，偶爾貪吃最大子
    if (Math.random() < 0.45) {
      let best = null;
      let bestVal = 0;
      for (const m of moves) {
        const cap = state.board[m.to];
        const v = cap ? VALUE[cap[1]] ?? 0 : 0;
        if (v > bestVal) { bestVal = v; best = m; }
      }
      if (best) return best;
    }
    return moves[Math.floor(Math.random() * moves.length)] ?? null;
  }

  const book = openingBook(state, color);
  if (book) return book;

  if (difficulty === "medium") {
    // 中等：貪吃 + 一步前瞻（深度 2），避開最明顯的送子
    const scored = bestMovesBySearch(state.board, color, 2);
    const top = scored[0];
    if (!top) return moves[0] ?? null;
    // 在接近最佳的步中隨機挑一，帶少許人味（分差 40 內）
    const pool = scored.filter((s) => top.score - s.score <= 40);
    return pool[Math.floor(Math.random() * pool.length)]?.move ?? top.move;
  }

  // 困難：minimax + alpha-beta，深度 3；2% 機會在最佳數步中隨機，免機械感
  const scored = bestMovesBySearch(state.board, color, 3);
  const top = scored[0];
  if (!top) return moves[0] ?? null;
  if (Math.random() < 0.02) {
    const pool = scored.slice(0, Math.min(3, scored.length));
    return pool[Math.floor(Math.random() * pool.length)]?.move ?? top.move;
  }
  return top.move;
}

/** 評估目前局面（以指定一方為正），供提和判斷使用。 */
export function evaluateFor(board, color) {
  return evaluate(board, color);
}

/** 將一步棋套用到 state（呼叫前須已驗證合法），回傳新 state 與被吃棋子。 */
export function applyMove(state, m) {
  const notation = notationFor(state.board, m);
  const captured = state.board[m.to] ?? null;
  const board = applyOnBoard(state.board, m);
  const turn = opp(state.turn);
  const ply = { color: state.turn, from: m.from, to: m.to, notation, captured };
  return {
    state: { board, turn, plies: [...state.plies, ply], positionKeys: [...state.positionKeys, positionKey(board, turn)] },
    captured,
  };
}

/** 判斷目前局面是否終局。 */
export function gameOutcome(state) {
  const moves = legalMoves(state.board, state.turn);
  if (moves.length === 0) {
    const inCheck = isInCheck(state.board, state.turn);
    return {
      finished: true,
      winner: opp(state.turn),
      draw: false,
      reason: inCheck ? "絕殺" : "困斃",
    };
  }
  const key = positionKey(state.board, state.turn);
  const count = state.positionKeys.filter((k) => k === key).length;
  if (count >= 3) {
    return { finished: true, winner: null, draw: true, reason: "三次重複局面" };
  }
  return { finished: false, winner: null, draw: false, reason: null };
}
