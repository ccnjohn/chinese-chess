// 獨立版伺服器：Node 20+ 內建 http，無任何相依套件。
// 以 `node src/server.mjs` 或 `bun src/server.mjs` 啟動。
// 靜態檔案來自 public/；對局 API 在 /api/games。
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getGame, listGames, makeMove, newGame, offerDraw, resign, undo } from "./game.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

const MAX_BODY_BYTES = 64 * 1024;

async function readJson(req) {
  const chunks = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      // 繼續讀完但不再儲存，避免過大請求佔用過多記憶體。
      tooLarge = true;
      continue;
    }
    chunks.push(chunk);
  }
  if (tooLarge) {
    const e = new Error("請求內容過大");
    e.status = 413;
    throw e;
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const e = new Error("請求格式不正確");
    e.status = 400;
    throw e;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const e = new Error("請求格式不正確");
    e.status = 400;
    throw e;
  }
  return parsed;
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

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api","games", id?, action?]
  if (parts[1] !== "games") { sendJson(res, 404, { error: "找不到此頁面" }); return; }
  try {
    if (req.method === "POST" && parts.length === 2) {
      const body = await readJson(req);
      return sendJson(res, 201, newGame(body.difficulty ?? "medium", body.playerColor ?? "r"));
    }
    if (req.method === "GET" && parts.length === 2) {
      const rawLimit = Number(url.searchParams.get("limit") || 10);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(0, Math.min(50, Math.floor(rawLimit)))
        : 10;
      return sendJson(res, 200, listGames(limit));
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

server.listen(PORT, HOST, () => {
  console.log(`象棋經典電腦已啟動：http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
});
