// 對局服務：伺服器權威，遊戲狀態只存於伺服器記憶體。
// 由 Muse 版 server/src/actions.ts 移植而來，移除 @hatch/space-sdk、
// zod、drizzle-orm / libsql，改為純 JavaScript + 記憶體儲存。
// 瀏覽器只送行棋意圖；每一步都在伺服器驗證合法性後才套用。

import {
  applyMove,
  chooseComputerMove,
  evaluateFor,
  gameOutcome,
  initialState,
  isInCheck,
  legalMoves,
  opp,
} from "./engine.mjs";

export const DIFFICULTIES = ["easy", "medium", "hard"];
export const COLORS = ["r", "b"];

function bad(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

const games = new Map();
let nextId = 1;

function toView(row, state, status, winner, resultReason) {
  const last = state.plies[state.plies.length - 1];
  return {
    id: row.id,
    difficulty: row.difficulty,
    playerColor: row.playerColor,
    board: state.board,
    turn: state.turn,
    status,
    winner,
    draw: status === "finished" && winner === null,
    resultReason,
    inCheck: status === "playing" ? isInCheck(state.board, state.turn) : false,
    legalMoves:
      status === "playing" && state.turn === row.playerColor
        ? legalMoves(state.board, state.turn)
        : [],
    plies: state.plies.map((p) => ({ ...p })),
    lastMove: last ? { from: last.from, to: last.to } : null,
  };
}

function loadGame(id) {
  const row = games.get(id);
  if (!row) throw bad("找不到此對局");
  return row;
}

/** 電腦行棋一步（若未終局），回傳更新後的 state 與終局資訊。 */
function computerStep(state, difficulty) {
  const before = gameOutcome(state);
  if (before.finished) {
    return { state, finished: true, winner: before.winner, reason: before.reason };
  }
  const cm = chooseComputerMove(state, difficulty);
  if (!cm) {
    const out = gameOutcome(state);
    return { state, finished: out.finished, winner: out.winner, reason: out.reason };
  }
  const next = applyMove(state, cm).state;
  const out = gameOutcome(next);
  return { state: next, finished: out.finished, winner: out.winner, reason: out.reason };
}

function saveGame(row, state, status, winner, resultReason) {
  row.state = state;
  row.status = status;
  row.winner = winner;
  row.resultReason = resultReason;
  row.updatedAt = new Date().toISOString();
}

export function newGame(difficulty = "medium", playerColor = "r") {
  if (!DIFFICULTIES.includes(difficulty)) throw bad("難度不正確");
  if (!COLORS.includes(playerColor)) throw bad("執子不正確");
  let state = initialState();
  let status = "playing";
  let winner = null;
  let reason = null;
  if (playerColor === "b") {
    const step = computerStep(state, difficulty);
    state = step.state;
    if (step.finished) { status = "finished"; winner = step.winner; reason = step.reason; }
  }
  const row = {
    id: nextId++,
    difficulty,
    playerColor,
    state,
    status,
    winner,
    resultReason: reason,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  games.set(row.id, row);
  return toView(row, state, status, winner, reason);
}

export function getGame(id) {
  const row = loadGame(id);
  return toView(row, row.state, row.status, row.winner, row.resultReason);
}

export function makeMove(id, from, to) {
  const row = loadGame(id);
  if (row.status === "finished") throw bad("對局已結束");
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > 89 || to < 0 || to > 89) {
    throw bad("此步不合法");
  }
  let state = row.state;
  if (state.turn !== row.playerColor) throw bad("尚未輪到你行棋");
  const legal = legalMoves(state.board, row.playerColor);
  if (!legal.some((m) => m.from === from && m.to === to)) {
    throw bad("此步不合法");
  }
  state = applyMove(state, { from, to }).state;
  let outcome = gameOutcome(state);
  let status = outcome.finished ? "finished" : "playing";
  let winner = outcome.winner;
  let reason = outcome.reason;
  if (!outcome.finished) {
    const step = computerStep(state, row.difficulty);
    state = step.state;
    if (step.finished) {
      status = "finished";
      winner = step.winner;
      reason = step.reason;
    }
  }
  saveGame(row, state, status, winner, reason);
  return toView(row, state, status, winner, reason);
}

export function undo(id) {
  const row = loadGame(id);
  const state = row.state;
  let lastPlayerIdx = -1;
  for (let i = state.plies.length - 1; i >= 0; i--) {
    if (state.plies[i]?.color === row.playerColor) { lastPlayerIdx = i; break; }
  }
  if (lastPlayerIdx < 0) throw bad("無棋可悔");
  const kept = state.plies.slice(0, lastPlayerIdx);
  let rebuilt = initialState();
  for (const p of kept) rebuilt = applyMove(rebuilt, { from: p.from, to: p.to }).state;
  saveGame(row, rebuilt, "playing", null, null);
  return toView(row, rebuilt, "playing", null, null);
}

export function resign(id) {
  const row = loadGame(id);
  if (row.status === "finished") throw bad("對局已結束");
  const winner = opp(row.playerColor);
  saveGame(row, row.state, "finished", winner, "認輸");
  return toView(row, row.state, "finished", winner, "認輸");
}

export function offerDraw(id) {
  const row = loadGame(id);
  if (row.status === "finished") throw bad("對局已結束");
  const computerColor = opp(row.playerColor);
  const score = evaluateFor(row.state.board, computerColor);
  if (score <= 50) {
    saveGame(row, row.state, "finished", null, "雙方和棋");
    return { ...toView(row, row.state, "finished", null, "雙方和棋"), drawAccepted: true };
  }
  return { ...toView(row, row.state, row.status, row.winner, row.resultReason), drawAccepted: false };
}

export function listGames(limit = 10) {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(0, Math.min(50, Math.floor(limit)))
    : 10;
  const rows = [...games.values()].sort((a, b) => b.id - a.id).slice(0, safeLimit);
  return {
    games: rows.map((row) => ({
      id: row.id,
      difficulty: row.difficulty,
      playerColor: row.playerColor,
      status: row.status,
      winner: row.winner,
      resultReason: row.resultReason,
      plyCount: row.state.plies.length,
      createdAt: row.createdAt,
    })),
  };
}
