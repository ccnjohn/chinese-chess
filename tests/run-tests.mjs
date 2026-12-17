// 獨立版自動測試：node tests/run-tests.mjs
// 檢查：開局合法步、四字記譜、HTTP 非法步拒絕、悔棋還原、
// 困難對中等自對弈、棋盤幾何（交點、九宮斜線、河界文字）。
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyMove,
  chooseComputerMove,
  gameOutcome,
  idx,
  initialBoard,
  initialState,
  isAttacked,
  legalMoves,
  notationFor,
} from "../src/engine.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  通過 ${name}`); }
  else { failed++; console.log(`  失敗 ${name} ${extra}`); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---------- 引擎：開局合法步 ----------
console.log("開局合法步：");
const opening = legalMoves(initialBoard(), "r");
check("紅方開局合法步為 44 步", opening.length === 44, `(實際 ${opening.length})`);
check("黑方開局合法步為 44 步", legalMoves(initialBoard(), "b").length === 44);

// ---------- 引擎：馬腿攻擊判定（回歸測試） ----------
console.log("馬腿攻擊判定：");
{
  // 目標 (4,4)，黑馬 (6,5)：正確腿格為 (5,5)
  const horseBoard = (block) => {
    const b = Array(90).fill(null);
    b[idx(4, 4)] = "rK";
    b[idx(6, 5)] = "bH";
    if (block) b[idx(block[0], block[1])] = "rP";
    return b;
  };
  check("馬無蹩腿時攻擊成立", isAttacked(horseBoard(null), idx(4, 4), "b") === true);
  check("馬腿被蹩時不算將軍", isAttacked(horseBoard([5, 5]), idx(4, 4), "b") === false);
  check("非腿格被佔不影響馬的攻擊", isAttacked(horseBoard([5, 4]), idx(4, 4), "b") === true);
  // 目標 (4,4)，黑馬 (5,6)：正確腿格同為 (5,5)
  const horseBoard2 = (block) => {
    const b = Array(90).fill(null);
    b[idx(4, 4)] = "rK";
    b[idx(5, 6)] = "bH";
    if (block) b[idx(block[0], block[1])] = "rP";
    return b;
  };
  check("橫向馬腿被蹩時不算將軍", isAttacked(horseBoard2([5, 5]), idx(4, 4), "b") === false);
  check("橫向非腿格被佔不影響攻擊", isAttacked(horseBoard2([4, 5]), idx(4, 4), "b") === true);
}

// ---------- 引擎：四字記譜 ----------
console.log("四字記譜：");
const board = initialBoard();
check("炮二平五", notationFor(board, { from: idx(7, 7), to: idx(7, 4) }) === "炮二平五");
check("馬二進三", notationFor(board, { from: idx(9, 7), to: idx(7, 6) }) === "馬二進三");
check("兵七進一", notationFor(board, { from: idx(6, 2), to: idx(5, 2) }) === "兵七進一");
check("馬８進７", notationFor(board, { from: idx(0, 7), to: idx(2, 6) }) === "馬８進７");

// ---------- 棋盤幾何：檢查前端原始碼的幾何常數 ----------
console.log("棋盤幾何：");
const appJs = await readFile(path.join(ROOT, "public", "app.js"), "utf-8");
const indexHtml = await readFile(path.join(ROOT, "public", "index.html"), "utf-8");
check("棋盤邊距 M=38、格距 S=52", appJs.includes("const M = 38") && appJs.includes("const S = 52"));
check("九宮起點只在 (0,3) 與 (7,3)", appJs.includes("[[0, 3], [7, 3]]"));
check("內側直線於河界中斷（row 4 至 row 5）", appJs.includes("pt(4, c)") && appJs.includes("pt(5, c)"));
check("河界四字順序為 楚、河、界、漢", /楚.*河.*界.*漢/s.test(appJs));
check("河界左 pair 轉 -90 度、右 pair 轉 90 度", appJs.includes('rot: -90') && appJs.includes('rot: 90'));
check("棋子以交點座標 pt(row, col) 繪製", appJs.includes("pt(Math.floor(i / 9), i % 9)"));
check("介面語言為繁體中文（html lang=zh-Hant）", indexHtml.includes('lang="zh-Hant"'));
check("前端無 Muse 相依（無 space-sdk）", !appJs.includes("space-sdk") && !appJs.includes("@hatch"));
const serverJs = await readFile(path.join(ROOT, "src", "server.mjs"), "utf-8");
const engineJs = await readFile(path.join(ROOT, "src", "engine.mjs"), "utf-8");
check("伺服器無 Muse 相依", !serverJs.includes("space-sdk") && !serverJs.includes("drizzle") && !engineJs.includes("space-sdk"));

// ---------- HTTP：啟動伺服器實測 ----------
console.log("HTTP 伺服器：");
const PORT = 34567;
const child = spawn(process.execPath, ["src/server.mjs"], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore",
});
const base = `http://127.0.0.1:${PORT}`;
async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/`); if (r.ok) return true; } catch { /* 未啟動 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}
async function post(p, body) {
  const r = await fetch(`${base}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function get(p) {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

let httpOk = false;
try {
  check("伺服器啟動並回應首頁", await waitUp());
  const home = await fetch(`${base}/`);
  const homeText = await home.text();
  check("首頁為繁體中文介面", homeText.includes("人機對戰") && homeText.includes("app.js"));
  check("首頁無英文介面字", !/Easy|Medium|Hard|Start Game/.test(homeText));

  // 非法步被伺服器拒絕
  const created = await post("/api/games", { difficulty: "medium", playerColor: "r" });
  check("開新局成功", created.status === 201 && created.data.id > 0, `(狀態 ${created.status})`);
  const gameId = created.data.id;
  check("開局棋譜為空、輪到紅方", created.data.plies.length === 0 && created.data.turn === "r");
  const illegal = await post(`/api/games/${gameId}/move`, { from: idx(9, 1), to: idx(9, 2) });
  check("非法步被拒絕（馬不能橫行）", illegal.status === 400 && illegal.data.error === "此步不合法", `(狀態 ${illegal.status}，${illegal.data.error})`);
  const afterIllegal = await get(`/api/games/${gameId}`);
  check("非法步後棋盤不變", eq(afterIllegal.data.board, initialBoard()) && afterIllegal.data.plies.length === 0);

  // 執黑方時電腦先行
  const blackGame = await post("/api/games", { difficulty: "easy", playerColor: "b" });
  // 電腦執紅先行一步後，輪到執黑的玩家行棋，故 turn 為 b
  check("執黑方時電腦先行一步", blackGame.data.plies.length === 1 && blackGame.data.turn === "b");

  // 行棋 + 悔棋還原
  const moved = await post(`/api/games/${gameId}/move`, { from: idx(7, 7), to: idx(7, 4) });
  check("炮二平五後電腦回應，棋譜有兩步", moved.status === 200 && moved.data.plies.length === 2, `(步數 ${moved.data.plies?.length})`);
  check("棋譜第一步為 炮二平五", moved.data.plies[0]?.notation === "炮二平五");
  const undone = await post(`/api/games/${gameId}/undo`);
  check("悔棋後回到開局", undone.status === 200 && undone.data.plies.length === 0 && eq(undone.data.board, initialBoard()));

  // 認輸與提和
  const resigned = await post(`/api/games/${gameId}/resign`);
  check("認輸後電腦獲勝", resigned.data.status === "finished" && resigned.data.winner === "b" && resigned.data.resultReason === "認輸");
  const afterEnd = await post(`/api/games/${gameId}/move`, { from: idx(7, 1), to: idx(7, 4) });
  check("終局後再行棋被拒絕", afterEnd.status === 400);

  // 請求格式與上限（回歸測試）
  const postRaw = async (p, raw) => {
    const r = await fetch(`${base}${p}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw,
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const malformed = await postRaw("/api/games", "{not json");
  check("格式錯誤的 JSON 回傳 400", malformed.status === 400, `(狀態 ${malformed.status})`);
  const nullBody = await postRaw("/api/games", "null");
  check("null 請求主體回傳 400", nullBody.status === 400, `(狀態 ${nullBody.status})`);
  const arrayBody = await postRaw("/api/games", "[]");
  check("陣列請求主體回傳 400", arrayBody.status === 400, `(狀態 ${arrayBody.status})`);
  const oversized = await postRaw("/api/games", "x".repeat(128 * 1024));
  check("過大請求主體回傳 413", oversized.status === 413, `(狀態 ${oversized.status})`);
  const negativeLimit = await get("/api/games?limit=-1");
  check("負數 limit 被限制為 0", negativeLimit.status === 200 && negativeLimit.data.games.length === 0,
    `(狀態 ${negativeLimit.status}，數量 ${negativeLimit.data.games?.length})`);
  const normalLimit = await get("/api/games?limit=1");
  check("正常 limit 只回傳指定數量", normalLimit.status === 200 && normalLimit.data.games.length === 1);
  httpOk = true;
} finally {
  child.kill();
}

// ---------- 自對弈：困難 對 中等 ----------
console.log("自對弈（困難 對 中等）：");
{
  let state = initialState();
  let plies = 0;
  let outcome = gameOutcome(state);
  while (!outcome.finished && plies < 200) {
    const difficulty = state.turn === "r" ? "hard" : "medium";
    const legal = legalMoves(state.board, state.turn);
    const mv = chooseComputerMove(state, difficulty);
    if (!mv || !legal.some((m) => m.from === mv.from && m.to === mv.to)) {
      check("電腦每步均合法", false, "出現非法步");
      break;
    }
    state = applyMove(state, mv).state;
    plies++;
    outcome = gameOutcome(state);
  }
  check("自對弈全程無非法步", plies > 0);
  console.log(`  實際步數 ${plies}，終局：${outcome.finished ? `是（${outcome.reason ?? ""}，勝方 ${outcome.winner ?? "和棋"}）` : "否（200 步未終局）"}`);
  check("自對弈在 200 步內終局", outcome.finished);
}

console.log(`\n結果：${passed} 通過，${failed} 失敗`);
process.exit(failed === 0 && httpOk ? 0 : 1);
