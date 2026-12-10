// 使用者帳號：註冊、電郵驗證、登入／登出、忘記／重設密碼。
// 零相依套件：密碼用 Node crypto.scrypt 雜湊，會話識別碼與
// 驗證／重設 token 用 crypto.randomBytes。
// 設計決定：帳號必須先驗證電郵才能登入；未驗證登入會被拒絕，
// 並明確告知「尚未驗證」，以免使用者誤以為密碼錯誤。
// 驗證 token 有效期 24 小時，重設 token 有效期 1 小時，均為一次使用，
// 資料庫只存 token 的 SHA-256 雜湊，不存原文。
// 登入失敗一律回傳「電郵或密碼不正確」，不透露是哪個欄位錯、
// 帳號是否存在；忘記密碼一律回傳通用訊息，不透露電郵是否已註冊
// （SMTP 未設定時除外：回傳 503「電郵尚未設定」，這是伺服器設定問題，
// 與帳號是否存在無關）。
import crypto from "node:crypto";
import { sendMail, isConfigured } from "./mail.mjs";

export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 小時
export const RESET_TTL_MS = 60 * 60 * 1000; // 1 小時
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 日

function bad(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function nowIso(d = new Date()) { return d.toISOString(); }

export function hashPassword(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

export function verifyPassword(password, saltHex, hashHex) {
  const { hash } = hashPassword(password, saltHex);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(hashHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function tokenHash(raw) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function newToken() {
  return crypto.randomBytes(32).toString("hex");
}

function validateEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
function validateUsername(username) {
  return typeof username === "string" && /^[\p{L}\p{N}_]{2,20}$/u.test(username.trim());
}
function validatePassword(password) {
  return typeof password === "string" && password.length >= 8 && password.length <= 128;
}

function publicUser(row) {
  return row ? { id: row.id, email: row.email, username: row.username, verified: row.verified === 1 } : null;
}

function emailNotConfigured() {
  return bad("電郵尚未設定，無法寄出驗證郵件。請設定 SMTP_USER 及 SMTP_PASS。", 503);
}

function verifyUrl(baseUrl, token) {
  return `${baseUrl}/?verify=${token}`;
}
function resetUrl(baseUrl, token) {
  return `${baseUrl}/?reset=${token}`;
}

export function createAuth(db, opts = {}) {
  const baseUrl = opts.baseUrl || "http://localhost:3000";
  const mailEnv = opts.env || process.env;

  function insertToken(table, userId, raw, ttlMs) {
    const expires = nowIso(new Date(Date.now() + ttlMs));
    db.prepare(
      `INSERT INTO ${table} (user_id, token_hash, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)`,
    ).run(userId, tokenHash(raw), expires, nowIso());
    return raw;
  }

  function consumeToken(table, raw, label = "驗證連結") {
    const hash = tokenHash(raw);
    const row = db.prepare(
      `SELECT * FROM ${table} WHERE token_hash = ? AND used = 0`,
    ).get(hash);
    if (!row) throw bad(`${label}無效或已使用，請重新申請。`);
    if (new Date(row.expires_at).getTime() < Date.now()) {
      throw bad(`${label}已過期，請重新申請。`);
    }
    db.prepare(`UPDATE ${table} SET used = 1 WHERE id = ?`).run(row.id);
    return row;
  }

  async function register({ email, username, password }) {
    email = typeof email === "string" ? email.trim().toLowerCase() : "";
    username = typeof username === "string" ? username.trim() : "";
    if (!validateEmail(email)) throw bad("電郵格式不正確。");
    if (!validateUsername(username)) throw bad("使用者名稱須為 2 至 20 字，不可含空格或符號。");
    if (!validatePassword(password)) throw bad("密碼須至少 8 字。");
    if (!isConfigured(mailEnv)) throw emailNotConfigured();
    const { salt, hash } = hashPassword(password);
    let id;
    try {
      const info = db.prepare(
        `INSERT INTO users (email, username, password_hash, password_salt, verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
      ).run(email, username, hash, salt, nowIso(), nowIso());
      id = Number(info.lastInsertRowid);
    } catch (e) {
      if (String(e.message).includes("users.email")) throw bad("此電郵已被註冊。");
      if (String(e.message).includes("users.username")) throw bad("此使用者名稱已被使用。");
      throw e;
    }
    const token = insertToken("verification_tokens", id, newToken(), VERIFY_TTL_MS);
    try {
      await sendMail({
        to: email,
        subject: "請驗證你的象棋帳號電郵",
        text:
          `你好 ${username}：\n\n` +
          `請在 24 小時內按以下連結驗證你的象棋帳號電郵：\n${verifyUrl(baseUrl, token)}\n\n` +
          `如非本人註冊，請忽略此郵件。\n`,
      }, mailEnv);
    } catch (e) {
      // 寄件失敗：收回剛建立的帳號，避免留下無法驗證的帳號。
      db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
      throw e;
    }
    return { message: "註冊成功，請到電郵完成驗證。", user: publicUser(db.prepare(`SELECT * FROM users WHERE id = ?`).get(id)) };
  }

  async function resendVerification({ email }) {
    email = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!validateEmail(email)) throw bad("電郵格式不正確。");
    if (!isConfigured(mailEnv)) throw emailNotConfigured();
    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
    if (!user) return { message: "如該電郵已註冊且尚未驗證，系統已再次寄出驗證郵件。" };
    if (user.verified === 1) return { message: "此帳號已完成驗證，請直接登入。" };
    const token = insertToken("verification_tokens", user.id, newToken(), VERIFY_TTL_MS);
    await sendMail({
      to: email,
      subject: "請驗證你的象棋帳號電郵",
      text:
        `你好 ${user.username}：\n\n` +
        `請在 24 小時內按以下連結驗證你的象棋帳號電郵：\n${verifyUrl(baseUrl, token)}\n\n` +
        `如非本人註冊，請忽略此郵件。\n`,
    }, mailEnv);
    return { message: "驗證郵件已再次寄出，請到電郵完成驗證。" };
  }

  function verifyEmail({ token }) {
    if (typeof token !== "string" || !token) throw bad("驗證連結無效或已使用，請重新申請。");
    const row = consumeToken("verification_tokens", token);
    db.prepare(`UPDATE users SET verified = 1, updated_at = ? WHERE id = ?`).run(nowIso(), row.user_id);
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(row.user_id);
    return { message: "電郵驗證成功，現在可以登入。", user: publicUser(user) };
  }

  function createSession(userId) {
    const raw = crypto.randomBytes(32).toString("hex");
    const expires = nowIso(new Date(Date.now() + SESSION_TTL_MS));
    db.prepare(
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    ).run(tokenHash(raw), userId, expires, nowIso());
    return { raw, expiresAt: expires };
  }

  function login({ identifier, password }) {
    const id = typeof identifier === "string" ? identifier.trim() : "";
    if (!id || typeof password !== "string" || !password) throw bad("電郵或密碼不正確。");
    const user = db.prepare(
      `SELECT * FROM users WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE`,
    ).get(id.toLowerCase(), id);
    if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
      throw bad("電郵或密碼不正確。", 401);
    }
    if (user.verified !== 1) {
      const e = new Error("帳號尚未驗證，請先到電郵完成驗證。");
      e.status = 403;
      throw e;
    }
    return { session: createSession(user.id), user: publicUser(user) };
  }

  function getUserBySession(raw) {
    if (typeof raw !== "string" || !raw) return null;
    const row = db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(tokenHash(raw));
    if (!row) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) {
      db.prepare(`DELETE FROM sessions WHERE id = ?`).run(row.id);
      return null;
    }
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(row.user_id);
    return publicUser(user);
  }

  function logout(raw) {
    if (typeof raw === "string" && raw) {
      db.prepare(`DELETE FROM sessions WHERE id = ?`).run(tokenHash(raw));
    }
    return { message: "已登出。" };
  }

  async function forgotPassword({ email }) {
    email = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!validateEmail(email)) throw bad("電郵格式不正確。");
    if (!isConfigured(mailEnv)) {
      throw bad("電郵尚未設定，無法寄出重設密碼郵件。請設定 SMTP_USER 及 SMTP_PASS。", 503);
    }
    const generic = { message: "如果該電郵已註冊，系統已寄出重設密碼郵件，請查看電郵。" };
    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
    if (!user) return generic;
    const token = insertToken("password_reset_tokens", user.id, newToken(), RESET_TTL_MS);
    await sendMail({
      to: email,
      subject: "重設你的象棋帳號密碼",
      text:
        `你好 ${user.username}：\n\n` +
        `請在 1 小時內按以下連結重設密碼：\n${resetUrl(baseUrl, token)}\n\n` +
        `如非本人申請，請忽略此郵件，密碼不會被更改。\n`,
    }, mailEnv);
    return generic;
  }

  function resetPassword({ token, password }) {
    if (typeof token !== "string" || !token) throw bad("重設連結無效或已使用，請重新申請。");
    if (!validatePassword(password)) throw bad("密碼須至少 8 字。");
    const row = consumeToken("password_reset_tokens", token, "重設連結");
    const { salt, hash } = hashPassword(password);
    db.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?`,
    ).run(hash, salt, nowIso(), row.user_id);
    // 重設密碼後，登出該帳號全部會話。
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
    return { message: "密碼已重設，請用新密碼登入。" };
  }

  return {
    register,
    resendVerification,
    verifyEmail,
    login,
    logout,
    getUserBySession,
    forgotPassword,
    resetPassword,
    publicUser,
  };
}
