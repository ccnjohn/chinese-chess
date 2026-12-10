// 獨立版伺服器：Node 24+ 內建 http，無任何相依套件。
// 以 `node src/server.mjs` 或 `bun src/server.mjs` 啟動。
// 靜態檔案來自 public/；對局 API 在 /api/games，帳號 API 在 /api/auth。
// 帳號資料存於 SQLite（users.db，見 src/db.mjs）；
// 訪客仍可直接玩經典電腦，登入後只會顯示使用者名稱，不設限。
import "./env.mjs";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getGame, listGames, makeMove, newGame, offerDraw, resign, undo } from "./game.mjs";
import { db } from "./db.mjs";
import { createAuth } from "./auth.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

const auth = createAuth(db, { baseUrl: BASE_URL });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...extraHeaders });
  res.end(body);
}

function sessionCookie(raw, maxAgeSeconds) {
  const value = maxAgeSeconds > 0 ? raw : "";
  const maxAge = maxAgeSeconds > 0 ? `; Max-Age=${maxAgeSeconds}` : "; Max-Age=0";
  return `session=${value}; HttpOnly; SameSite=Lax; Path=/${maxAge}`;
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf-8");
  if (!text) return {};
  return JSON.parse(text);
}

function parseId(segment) {
  const id = Number(segment);
  if (!Number.isInteger(id) || id <= 0) {
    const e = new Error("找不到此對局");
    e.status = 400;
    throw e;
  }
  return id;
}

async function handleAuth(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api","auth", action]
  const action = parts[2] || "";
  try {
    if (req.method === "GET" && action === "me") {
      const user = auth.getUserBySession(parseCookies(req).session);
      return sendJson(res, 200, { user });
    }
    if (req.method === "POST" && action === "register") {
      const body = await readJson(req);
      const out = await auth.register(body);
      return sendJson(res, 201, out);
    }
    if (req.method === "POST" && action === "verify-email") {
      const body = await readJson(req);
      return sendJson(res, 200, auth.verifyEmail(body));
    }
    if (req.method === "POST" && action === "resend-verification") {
      const body = await readJson(req);
      return sendJson(res, 200, await auth.resendVerification(body));
    }
    if (req.method === "POST" && action === "login") {
      const body = await readJson(req);
      const out = auth.login(body);
      return sendJson(res, 200, { message: "登入成功。", user: out.user },
        { "set-cookie": sessionCookie(out.session.raw, 30 * 24 * 60 * 60) });
    }
    if (req.method === "POST" && action === "logout") {
      auth.logout(parseCookies(req).session);
      return sendJson(res, 200, { message: "已登出。" }, { "set-cookie": sessionCookie("", 0) });
    }
    if (req.method === "POST" && action === "forgot-password") {
      const body = await readJson(req);
      return sendJson(res, 200, await auth.forgotPassword(body));
    }
    if (req.method === "POST" && action === "reset-password") {
      const body = await readJson(req);
      return sendJson(res, 200, auth.resetPassword(body));
    }
    sendJson(res, 404, { error: "找不到此頁面" });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message || "操作失敗，請重試" });
  }
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api","games", id?, action?]
  if (parts[1] === "auth") { await handleAuth(req, res, url); return; }
  if (parts[1] !== "games") { sendJson(res, 404, { error: "找不到此頁面" }); return; }
  try {
    if (req.method === "POST" && parts.length === 2) {
      const body = await readJson(req);
      return sendJson(res, 201, newGame(body.difficulty ?? "medium", body.playerColor ?? "r"));
    }
    if (req.method === "GET" && parts.length === 2) {
      const limit = Number(url.searchParams.get("limit") || 10);
      return sendJson(res, 200, listGames(Number.isFinite(limit) ? limit : 10));
    }
    const id = parseId(parts[2]);
    if (req.method === "GET" && parts.length === 3) {
      return sendJson(res, 200, getGame(id));
    }
    if (req.method === "POST" && parts.length === 4 && parts[3] === "move") {
      const body = await readJson(req);
      return sendJson(res, 200, makeMove(id, body.from, body.to));
    }
    if (req.method === "POST" && parts.length === 4 && parts[3] === "undo") {
      return sendJson(res, 200, undo(id));
    }
    if (req.method === "POST" && parts.length === 4 && parts[3] === "resign") {
      return sendJson(res, 200, resign(id));
    }
    if (req.method === "POST" && parts.length === 4 && parts[3] === "draw") {
      return sendJson(res, 200, offerDraw(id));
    }
    sendJson(res, 404, { error: "找不到此頁面" });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message || "操作失敗，請重試" });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    await handleApi(req, res, url);
    return;
  }
  try {
    let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const safe = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, "");
    const full = path.join(PUBLIC_DIR, safe);
    if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(full);
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("找不到此頁面");
  }
});

function startServer(port, attemptsLeft) {
  const onError = (err) => {
    if (err.code === "EADDRINUSE" && attemptsLeft > 0) {
      console.log(`埠號 ${port} 已被佔用，嘗試埠號 ${port + 1}……`);
      startServer(port + 1, attemptsLeft - 1);
      return;
    }
    if (err.code === "EADDRINUSE") {
      console.error(`無法啟動：埠號 ${PORT} 至 ${port} 均已被佔用，請用 PORT=<埠號> npm start 指定其他埠號。`);
    } else {
      console.error(`無法啟動伺服器：${err.message}`);
    }
    process.exit(1);
  };
  server.once("error", onError);
  server.listen(port, HOST, () => {
    // 注意：Node 即使在 EADDRINUSE 失敗時也會呼叫此回呼，
    // 須以 server.address() 確認真的已綁定才算啟動成功。
    const addr = server.address();
    if (!addr || addr.port !== port) return;
    server.removeListener("error", onError);
    const shownHost = HOST === "0.0.0.0" ? "localhost" : HOST;
    if (port !== PORT) {
      console.log(`埠號 ${PORT} 已被佔用，已改用埠號 ${port}`);
    }
    console.log(`象棋經典電腦已啟動：http://${shownHost}:${port}`);
  });
}

startServer(PORT, 9);
