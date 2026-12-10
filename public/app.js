// 象棋「經典電腦」獨立版前端：純 JavaScript，無框架、無建置步驟。
// 棋盤繪製與 Muse 版 client/src/App.tsx 相同幾何：棋子坐在交點上，
// 斜線只在兩個九宮內，內側直線於河界中斷，楚河漢界四字側放。
// 所有介面文字均為繁體中文。伺服器擁有遊戲狀態與規則驗證，
// 瀏覽器只送行棋意圖。
"use strict";

const GLYPH = {
  rK: "帥", rA: "仕", rE: "相", rH: "馬", rR: "車", rC: "炮", rP: "兵",
  bK: "將", bA: "士", bE: "象", bH: "馬", bR: "車", bC: "炮", bP: "卒",
};
const DIFF_LABEL = { easy: "簡單", medium: "中等", hard: "困難" };
const COLOR_LABEL = { r: "紅方", b: "黑方" };
const DIFF_DESC = {
  easy: "隨機為主，偶爾吃子，適合初學者認識棋子走法。",
  medium: "貪吃子並作一步前瞻，避免明顯送子，會找一步絕殺。",
  hard: "三層 minimax 搜尋加 alpha-beta 剪枝，固定子力與位置評估，附開局書。",
};

const M = 38; // 棋盤邊距
const S = 52; // 格距
const BW = M * 2 + 8 * S;
const BH = M * 2 + 9 * S;

const state = {
  gameId: (() => { const v = localStorage.getItem("xiangqi-classic-game-id"); return v ? Number(v) : null; })(),
  showSetup: true,
  difficulty: "medium",
  playerColor: "r",
  selected: null,
  flipped: false,
  notice: null,
  confirmResign: false,
  busy: false,
  loading: false,
  game: null,
  history: [],
  user: null,
  authView: null, // null | "login" | "register" | "forgot" | "reset" | "verify"
  authMessage: null,
  resetToken: null,
  verifyToken: null,
};
state.showSetup = state.gameId === null;

async function api(path, options) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "操作失敗，請重試");
  return data;
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function boardSVG(game) {
  const flipped = state.flipped;
  const pt = (row, col) => {
    const dr = flipped ? 9 - row : row;
    const dc = flipped ? 8 - col : col;
    return { x: M + dc * S, y: M + dr * S };
  };
  let lines = "";
  for (let r = 0; r < 10; r++) {
    const a = pt(r, 0), b = pt(r, 8);
    lines += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#26221a" stroke-width="${r === 0 || r === 9 ? 2.4 : 1.4}" />`;
  }
  for (let c = 0; c < 9; c++) {
    if (c === 0 || c === 8) {
      const a = pt(0, c), b = pt(9, c);
      lines += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#26221a" stroke-width="2.4" />`;
    } else {
      const a = pt(0, c), mid1 = pt(4, c), mid2 = pt(5, c), b = pt(9, c);
      lines += `<line x1="${a.x}" y1="${a.y}" x2="${mid1.x}" y2="${mid1.y}" stroke="#26221a" stroke-width="1.4" />`;
      lines += `<line x1="${mid2.x}" y1="${mid2.y}" x2="${b.x}" y2="${b.y}" stroke="#26221a" stroke-width="1.4" />`;
    }
  }
  // 九宮斜線（只在兩個 3x3 九宮內，角對角成 X）
  for (const [pr, pc] of [[0, 3], [7, 3]]) {
    const a = pt(pr, pc), b = pt(pr + 2, pc + 2), c2 = pt(pr, pc + 2), d = pt(pr + 2, pc);
    lines += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#26221a" stroke-width="1.4" />`;
    lines += `<line x1="${c2.x}" y1="${c2.y}" x2="${d.x}" y2="${d.y}" stroke="#26221a" stroke-width="1.4" />`;
  }
  // 炮位與兵卒位定位點
  const marks = [
    [2, 1], [2, 7], [7, 1], [7, 7],
    [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
    [6, 0], [6, 2], [6, 4], [6, 6], [6, 8],
  ];
  let markEls = "";
  for (const [r, c] of marks) {
    const { x, y } = pt(r, c);
    const gap = 4, len = 8;
    for (const sx of [-1, 1]) {
      if (c === 0 && sx === -1) continue;
      if (c === 8 && sx === 1) continue;
      for (const sy of [-1, 1]) {
        markEls += `<path d="M ${x + sx * gap} ${y + sy * (gap + len)} L ${x + sx * gap} ${y + sy * gap} L ${x + sx * (gap + len)} ${y + sy * gap}" fill="none" stroke="#26221a" stroke-width="1.3" />`;
      }
    }
  }
  const riverY = M + 4.5 * S;
  // 河界四字：左至右 楚、河、界、漢，字頂向外側放
  const riverChars = [
    { ch: "楚", col: 1.15, rot: -90 },
    { ch: "河", col: 2.55, rot: -90 },
    { ch: "界", col: 5.45, rot: 90 },
    { ch: "漢", col: 6.85, rot: 90 },
  ];
  let riverEls = "";
  for (const { ch, col, rot } of riverChars) {
    const x = M + col * S;
    riverEls += `<text x="${x}" y="${riverY}" transform="rotate(${rot} ${x} ${riverY})" text-anchor="middle" dominant-baseline="central" font-size="30" font-weight="700" fill="#57503c" class="font-piece">${ch}</text>`;
  }

  const targets = targetsFor(game);
  let hintEls = "";
  for (const [to, isCapture] of targets) {
    const { x, y } = pt(Math.floor(to / 9), to % 9);
    hintEls += isCapture
      ? `<circle cx="${x}" cy="${y}" r="27" fill="none" stroke="#2e7d32" stroke-width="3" stroke-dasharray="5 4" />`
      : `<circle cx="${x}" cy="${y}" r="7" fill="#2e7d32" opacity="0.75" />`;
  }
  let lastEls = "";
  if (game.lastMove) {
    for (const i of [game.lastMove.from, game.lastMove.to]) {
      const { x, y } = pt(Math.floor(i / 9), i % 9);
      lastEls += `<circle cx="${x}" cy="${y}" r="26" fill="none" stroke="#c2622a" stroke-width="2.6" opacity="0.85" />`;
    }
  }
  const checkGeneral = game.inCheck && game.status === "playing"
    ? game.board.findIndex((p) => p === `${game.turn}K`)
    : -1;
  let pieceEls = "";
  game.board.forEach((piece, i) => {
    if (!piece) return;
    const { x, y } = pt(Math.floor(i / 9), i % 9);
    const isRed = piece[0] === "r";
    pieceEls += `<g>`
      + (i === state.selected ? `<circle cx="${x}" cy="${y}" r="27" fill="none" stroke="#2e7d32" stroke-width="3.4" />` : "")
      + (i === checkGeneral ? `<circle cx="${x}" cy="${y}" r="27" fill="none" stroke="#c0272d" stroke-width="3.4" />` : "")
      + `<circle cx="${x}" cy="${y}" r="23.5" fill="#f8dc7e" stroke="#3a332a" stroke-width="1.6" />`
      + `<circle cx="${x}" cy="${y}" r="19.5" fill="none" stroke="${isRed ? "#c0272d" : "#3a332a"}" stroke-width="1" opacity="0.55" />`
      + `<text x="${x}" y="${y + 1}" text-anchor="middle" dominant-baseline="central" font-size="23" font-weight="900" fill="${isRed ? "#c0272d" : "#211e18"}" class="font-piece">${GLYPH[piece]}</text>`
      + `</g>`;
  });
  let hitEls = "";
  for (let i = 0; i < 90; i++) {
    const { x, y } = pt(Math.floor(i / 9), i % 9);
    hitEls += `<circle cx="${x}" cy="${y}" r="25" fill="transparent" data-point="${i}" style="cursor:pointer"><title>${esc(GLYPH[game.board[i]] || "空點")}</title></circle>`;
  }
  return `<svg viewBox="0 0 ${BW} ${BH}" role="img" aria-label="象棋棋盤">`
    + `<rect x="1" y="1" width="${BW - 2}" height="${BH - 2}" rx="6" fill="#f3d97b" stroke="#26221a" stroke-width="2" />`
    + lines + markEls + riverEls + lastEls + hintEls + pieceEls + hitEls
    + `</svg>`;
}

function isMyTurn(game) {
  return !!game && game.status === "playing" && game.turn === game.playerColor && !state.busy;
}

function targetsFor(game) {
  const map = new Map();
  if (game && state.selected !== null && isMyTurn(game)) {
    for (const m of game.legalMoves) {
      if (m.from === state.selected) map.set(m.to, game.board[m.to] !== null);
    }
  }
  return map;
}

function onPoint(i) {
  const game = state.game;
  if (!game || !isMyTurn(game)) return;
  const piece = game.board[i];
  const targets = targetsFor(game);
  if (state.selected !== null && targets.has(i)) {
    doMove(state.selected, i);
    return;
  }
  if (piece && piece[0] === game.playerColor) state.selected = i;
  else state.selected = null;
  render();
}

function statusText(game) {
  if (!game) return "";
  if (game.status === "finished") {
    if (game.draw) return `和棋${game.resultReason ? `（${game.resultReason}）` : ""}`;
    return game.winner === game.playerColor
      ? `你獲勝${game.resultReason ? `（${game.resultReason}）` : ""}`
      : `電腦獲勝${game.resultReason ? `（${game.resultReason}）` : ""}`;
  }
  if (state.busy) return "電腦思考中…";
  if (game.inCheck) return `將軍！輪到${game.turn === game.playerColor ? "你" : "電腦"}行棋`;
  return game.turn === game.playerColor ? "輪到你行棋" : "電腦行棋中…";
}

function moveRows(game) {
  const rows = [];
  game.plies.forEach((p, i) => {
    const no = Math.floor(i / 2) + 1;
    if (!rows[no - 1]) rows[no - 1] = { no, red: null, black: null };
    if (p.color === "r") rows[no - 1].red = p.notation;
    else rows[no - 1].black = p.notation;
  });
  return rows;
}

function capturedRow(title, pieces, colorOf) {
  const inner = pieces.length === 0
    ? `<span style="font-size:12px;color:var(--dim)">—</span>`
    : pieces.map((p) => `<span class="captured-piece font-piece" style="color:${colorOf === "r" ? "#c0272d" : "#211e18"}">${GLYPH[p]}</span>`).join("");
  return `<div class="captured-row"><span class="label">${title}</span>${inner}</div>`;
}

function applyGame(g) {
  state.game = g;
  state.gameId = g.id;
  localStorage.setItem("xiangqi-classic-game-id", String(g.id));
  state.showSetup = false;
  state.selected = null;
  state.confirmResign = false;
}

function showNotice(msg) { state.notice = msg; }

async function loadHistory() {
  try { state.history = (await api("/api/games?limit=10")).games; }
  catch { state.history = []; }
}

async function loadMe() {
  try { state.user = (await api("/api/auth/me")).user; }
  catch { state.user = null; }
}

function fieldValue(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : "";
}

async function doLogin() {
  try {
    const out = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: fieldValue("auth-identifier"), password: document.getElementById("auth-password").value }) });
    state.user = out.user; state.authView = null; state.authMessage = "登入成功。"; state.notice = null; render();
  } catch (e) { state.authMessage = e.message; render(); }
}

async function doRegister() {
  const password = document.getElementById("auth-password").value;
  if (password !== document.getElementById("auth-password2").value) { state.authMessage = "兩次輸入的密碼不一致。"; render(); return; }
  try {
    const out = await api("/api/auth/register", { method: "POST", body: JSON.stringify({ email: fieldValue("auth-email"), username: fieldValue("auth-username"), password }) });
    state.authView = null; state.authMessage = out.message; render();
  } catch (e) { state.authMessage = e.message; render(); }
}

async function doForgot() {
  try {
    const out = await api("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: fieldValue("auth-email") }) });
    state.authView = null; state.authMessage = out.message; render();
  } catch (e) { state.authMessage = e.message; render(); }
}

async function doReset() {
  const password = document.getElementById("auth-password").value;
  if (password !== document.getElementById("auth-password2").value) { state.authMessage = "兩次輸入的密碼不一致。"; render(); return; }
  try {
    const out = await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token: state.resetToken, password }) });
    state.authView = "login"; state.resetToken = null; state.authMessage = out.message; render();
  } catch (e) { state.authMessage = e.message; render(); }
}

async function doLogout() {
  try { await api("/api/auth/logout", { method: "POST" }); } catch { /* 已登出亦可 */ }
  state.user = null; state.authMessage = "已登出。"; render();
}

async function doVerify(token) {
  try {
    const out = await api("/api/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) });
    state.authView = "login"; state.authMessage = out.message;
  } catch (e) { state.authView = null; state.authMessage = e.message; }
  render();
}

function topBar() {
  const userPart = state.user
    ? `<span>已登入：${esc(state.user.username)}</span><button type="button" class="link-btn" data-action="logout">登出</button>`
    : `<button type="button" class="link-btn" data-action="showLogin">登入</button><button type="button" class="link-btn" data-action="showRegister">註冊</button>`;
  return `<header class="topbar"><span class="font-piece topbar-title">象棋經典電腦</span><span class="topbar-user">${userPart}</span></header>`;
}

function renderAuth() {
  if (!state.authView) return "";
  const msg = state.authMessage ? `<p class="notice">${esc(state.authMessage)}</p>` : "";
  if (state.authView === "login") {
    return `<section class="auth"><h2>登入</h2>
      <label>電郵或使用者名稱<input id="auth-identifier" type="text" autocomplete="username" /></label>
      <label>密碼<input id="auth-password" type="password" autocomplete="current-password" /></label>
      <button type="button" class="primary" data-action="login">登入</button>
      <button type="button" class="link-btn" data-action="showForgot">忘記密碼</button>
      <button type="button" class="link-btn" data-action="showRegister">未有帳號？立即註冊</button>${msg}</section>`;
  }
  if (state.authView === "register") {
    return `<section class="auth"><h2>註冊</h2>
      <p class="field-desc">註冊後須到電郵完成驗證，才能登入。</p>
      <label>電郵<input id="auth-email" type="email" autocomplete="email" /></label>
      <label>使用者名稱<input id="auth-username" type="text" autocomplete="username" /></label>
      <label>密碼（至少 8 字）<input id="auth-password" type="password" autocomplete="new-password" /></label>
      <label>確認密碼<input id="auth-password2" type="password" autocomplete="new-password" /></label>
      <button type="button" class="primary" data-action="register">註冊</button>
      <button type="button" class="link-btn" data-action="showLogin">已有帳號？登入</button>${msg}</section>`;
  }
  if (state.authView === "forgot") {
    return `<section class="auth"><h2>忘記密碼</h2>
      <label>註冊電郵<input id="auth-email" type="email" autocomplete="email" /></label>
      <button type="button" class="primary" data-action="forgot">寄出重設密碼郵件</button>
      <button type="button" class="link-btn" data-action="showLogin">返回登入</button>${msg}</section>`;
  }
  if (state.authView === "reset") {
    return `<section class="auth"><h2>重設密碼</h2>
      <label>新密碼（至少 8 字）<input id="auth-password" type="password" autocomplete="new-password" /></label>
      <label>確認新密碼<input id="auth-password2" type="password" autocomplete="new-password" /></label>
      <button type="button" class="primary" data-action="reset">重設密碼</button>${msg}</section>`;
  }
  return "";
}

async function loadGame() {
  state.loading = true;
  render();
  try {
    state.game = await api(`/api/games/${state.gameId}`);
    state.loading = false;
    render();
  } catch {
    localStorage.removeItem("xiangqi-classic-game-id");
    state.gameId = null;
    state.game = null;
    state.showSetup = true;
    state.loading = false;
    await loadHistory();
    render();
  }
}

async function doNewGame() {
  state.busy = true;
  render();
  try {
    const g = await api("/api/games", { method: "POST", body: JSON.stringify({ difficulty: state.difficulty, playerColor: state.playerColor }) });
    state.notice = null;
    applyGame(g);
  } catch (e) { showNotice(e.message); }
  state.busy = false;
  render();
}

async function doMove(from, to) {
  state.busy = true;
  render();
  try {
    const g = await api(`/api/games/${state.gameId}/move`, { method: "POST", body: JSON.stringify({ from, to }) });
    state.notice = null;
    state.game = g;
    state.selected = null;
  } catch (e) { showNotice(e.message); }
  state.busy = false;
  render();
}

async function doUndo() {
  state.busy = true; render();
  try { state.game = await api(`/api/games/${state.gameId}/undo`, { method: "POST" }); state.notice = null; }
  catch (e) { showNotice(e.message); }
  state.busy = false; render();
}

async function doResign() {
  state.busy = true; render();
  try { state.game = await api(`/api/games/${state.gameId}/resign`, { method: "POST" }); }
  catch (e) { showNotice(e.message); }
  state.busy = false; state.confirmResign = false; render();
}

async function doDraw() {
  state.busy = true; render();
  try {
    const res = await api(`/api/games/${state.gameId}/draw`, { method: "POST" });
    state.game = res;
    if (!res.drawAccepted) showNotice("電腦拒絕和棋，對局繼續。");
    else state.notice = null;
  } catch (e) { showNotice(e.message); }
  state.busy = false; render();
}

function renderSetup() {
  const diffBtns = Object.keys(DIFF_LABEL).map((d) =>
    `<button type="button" class="pick" data-action="difficulty" data-value="${d}" aria-pressed="${state.difficulty === d}">${DIFF_LABEL[d]}</button>`).join("");
  const colorBtns = Object.keys(COLOR_LABEL).map((c) =>
    `<button type="button" class="pick" data-action="playerColor" data-value="${c}" aria-pressed="${state.playerColor === c}">`
    + `<span class="font-piece" style="font-weight:900;color:${state.playerColor === c ? "#ffd9d4" : c === "r" ? "#c0272d" : "inherit"}">${c === "r" ? "帥" : "將"}</span> `
    + `執${COLOR_LABEL[c]}<span style="font-size:12px;opacity:0.8">${c === "r" ? "（先行）" : "（後行）"}</span></button>`).join("");
  const history = state.history.length === 0 ? "" : `
    <div class="history">
      <h2>對局紀錄</h2>
      <ul>${state.history.map((g) => `
        <li><button type="button" data-action="openGame" data-value="${g.id}">
          <span>第 ${g.id} 局・${DIFF_LABEL[g.difficulty]}・執${COLOR_LABEL[g.playerColor]}<span class="dim">・${g.plyCount} 步</span></span>
          <span>${g.status === "playing" ? "進行中" : g.winner === null ? "和棋" : g.winner === g.playerColor ? "你獲勝" : "電腦獲勝"}</span>
        </button></li>`).join("")}
      </ul>
    </div>`;
  return `
  ${topBar()}
  <main><section class="setup">
    <h1 class="font-piece">人機對戰</h1>
    <p class="sub">經典電腦棋手・簡單／中等／困難</p>
    <div class="field">
      <p class="field-label">難度</p>
      <div class="grid3" role="group" aria-label="難度">${diffBtns}</div>
      <p class="field-desc">${DIFF_DESC[state.difficulty]}</p>
    </div>
    <div class="field">
      <p class="field-label">執子</p>
      <div class="grid2" role="group" aria-label="執子">${colorBtns}</div>
    </div>
    <button type="button" class="primary" data-action="newGame" ${state.busy ? "disabled" : ""}>${state.busy ? "開局中…" : "開始對局"}</button>
    ${state.game ? `<button type="button" class="secondary" data-action="backToGame">返回目前對局</button>` : ""}
    ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ""}
    ${state.authMessage && !state.authView ? `<p class="notice">${esc(state.authMessage)}</p>` : ""}
    ${renderAuth()}
    ${history}
  </section></main>`;
}

function renderGame() {
  const game = state.game;
  const capturedByPlayer = game.plies.filter((p) => p.color === game.playerColor && p.captured).map((p) => p.captured);
  const capturedByComputer = game.plies.filter((p) => p.color !== game.playerColor && p.captured).map((p) => p.captured);
  const rows = moveRows(game);
  const recordBody = rows.length === 0
    ? `<p class="empty-record">尚未行棋</p>`
    : `<table><tbody>${rows.map((row) => `
      <tr><td class="no">${row.no}.</td>
      <td class="font-piece red-move">${row.red ? esc(row.red) : ""}</td>
      <td class="font-piece black-move">${row.black ? esc(row.black) : ""}</td></tr>`).join("")}
    </tbody></table>`;
  return `
  ${topBar()}
  <main><section style="padding-top:16px">
    ${renderAuth()}
    <div class="game-head">
      <p class="meta">第 ${game.id} 局・難度：${DIFF_LABEL[game.difficulty]}・你執${COLOR_LABEL[game.playerColor]}</p>
      <p class="status ${game.status === "playing" && game.inCheck ? "check" : ""}" role="status">${esc(statusText(game))}</p>
    </div>
    <div class="game-grid">
      <div class="board-wrap">
        <div class="board-frame">${boardSVG(game)}</div>
        <div class="captured">
          ${capturedRow("你吃掉：", capturedByPlayer, game.playerColor === "r" ? "b" : "r")}
          ${capturedRow("電腦吃：", capturedByComputer, game.playerColor)}
        </div>
      </div>
      <div class="side">
        <div class="actions">
          <button type="button" class="action-btn" data-action="undo" ${state.busy || game.plies.length === 0 ? "disabled" : ""}>悔棋</button>
          <button type="button" class="action-btn" data-action="draw" ${state.busy || game.status === "finished" ? "disabled" : ""}>提和</button>
          ${state.confirmResign
            ? `<button type="button" class="action-btn danger" data-action="resign" ${state.busy ? "disabled" : ""}>確認認輸</button>`
            : `<button type="button" class="action-btn" data-action="confirmResign" ${state.busy || game.status === "finished" ? "disabled" : ""}>認輸</button>`}
          <button type="button" class="action-btn" data-action="flip" ${state.busy ? "disabled" : ""}>翻轉棋盤</button>
        </div>
        ${state.confirmResign ? `<button type="button" class="link-btn" data-action="cancelResign">取消認輸</button>` : ""}
        <button type="button" class="new-game-btn" data-action="showSetup" ${state.busy ? "disabled" : ""}>新對局</button>
        ${state.notice ? `<p class="notice notice-left" role="alert">${esc(state.notice)}</p>` : ""}
        <div class="record">
          <h2>棋譜</h2>
          <div class="record-body">${recordBody}</div>
        </div>
      </div>
    </div>
  </section></main>`;
}

function render() {
  const app = document.getElementById("app");
  if (state.showSetup || !state.game) {
    app.innerHTML = renderSetup();
    return;
  }
  if (state.loading) {
    app.innerHTML = `<main><p class="loading">載入中…</p></main>`;
    return;
  }
  app.innerHTML = renderGame();
  const body = app.querySelector(".record-body");
  if (body) body.scrollTop = body.scrollHeight;
}

document.addEventListener("click", async (e) => {
  const point = e.target.closest("[data-point]");
  if (point) { onPoint(Number(point.getAttribute("data-point"))); return; }
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const action = btn.getAttribute("data-action");
  const value = btn.getAttribute("data-value");
  if (action === "difficulty") { state.difficulty = value; render(); }
  else if (action === "playerColor") { state.playerColor = value; render(); }
  else if (action === "newGame") { await doNewGame(); }
  else if (action === "backToGame") { state.showSetup = false; render(); }
  else if (action === "showSetup") { state.notice = null; state.showSetup = true; await loadHistory(); render(); }
  else if (action === "openGame") {
    state.gameId = Number(value);
    localStorage.setItem("xiangqi-classic-game-id", String(state.gameId));
    state.showSetup = false;
    await loadGame();
  }
  else if (action === "undo") { await doUndo(); }
  else if (action === "draw") { await doDraw(); }
  else if (action === "confirmResign") { state.confirmResign = true; render(); }
  else if (action === "cancelResign") { state.confirmResign = false; render(); }
  else if (action === "resign") { await doResign(); }
  else if (action === "flip") { state.flipped = !state.flipped; render(); }
  else if (action === "showLogin") { state.authView = "login"; state.authMessage = null; render(); }
  else if (action === "showRegister") { state.authView = "register"; state.authMessage = null; render(); }
  else if (action === "showForgot") { state.authView = "forgot"; state.authMessage = null; render(); }
  else if (action === "login") { await doLogin(); }
  else if (action === "register") { await doRegister(); }
  else if (action === "forgot") { await doForgot(); }
  else if (action === "reset") { await doReset(); }
  else if (action === "logout") { await doLogout(); }
});

document.addEventListener("submit", (e) => e.preventDefault());

(async () => {
  await loadMe();
  const params = new URLSearchParams(location.search);
  if (params.get("verify")) {
    state.verifyToken = params.get("verify");
    history.replaceState(null, "", location.pathname);
    await doVerify(state.verifyToken);
    return;
  }
  if (params.get("reset")) {
    state.resetToken = params.get("reset");
    state.authView = "reset";
    history.replaceState(null, "", location.pathname);
  }
  if (state.gameId !== null) { await loadGame(); }
  else { await loadHistory(); render(); }
})();
