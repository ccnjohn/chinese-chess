// 帳號測試：node tests/run-auth-tests.mjs
// 檢查：註冊、重複電郵／使用者名稱、錯誤密碼、未驗證登入被拒、
// 驗證後登入、忘記／重設密碼（假寄件器，不寄真實郵件）、
// 過期／無效 token、登出清除會話、未設定 SMTP 時註冊被拒。
// 使用臨時 SQLite 檔案，測試後刪除。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb } from "../src/db.mjs";
import { createAuth } from "../src/auth.mjs";
import { setSender } from "../src/mail.mjs";

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  通過 ${name}`); }
  else { failed++; console.log(`  失敗 ${name} ${extra}`); }
}
async function throwsWith(fn, text) {
  try { await fn(); return false; }
  catch (e) { return String(e.message).includes(text); }
}
function tokenFrom(mail) {
  const m = mail.text.match(/[0-9a-f]{64}/);
  return m ? m[0] : null;
}

const dir = mkdtempSync(path.join(tmpdir(), "xiangqi-auth-"));
const dbFile = path.join(dir, "test.db");
const db = openDb(dbFile);

const sent = [];
setSender(async (mail) => { sent.push(mail); });
const env = { SMTP_USER: "test@example.com", SMTP_PASS: "fake-token", SMTP_HOST: "smtp.tinkmail.me", SMTP_PORT: "465" };
const auth = createAuth(db, { baseUrl: "http://localhost:34568", env });

console.log("註冊：");
const reg = await auth.register({ email: "a@example.com", username: "阿棋", password: "password123" });
check("註冊成功，帳號未驗證", reg.user.username === "阿棋" && reg.user.verified === false);
check("註冊寄出驗證郵件", sent.length === 1 && sent[0].to === "a@example.com");
const verifyToken = tokenFrom(sent[0]);
check("驗證郵件含 token", Boolean(verifyToken));
check("資料庫不存 token 原文", !db.prepare(`SELECT token_hash FROM verification_tokens`).get().token_hash.includes(verifyToken));
check("重複電郵被拒絕", await throwsWith(() => auth.register({ email: "a@example.com", username: "阿棋二", password: "password123" }), "已被註冊"));
check("重複使用者名稱被拒絕", await throwsWith(() => auth.register({ email: "b@example.com", username: "阿棋", password: "password123" }), "已被使用"));
check("電郵格式錯誤被拒絕", await throwsWith(() => auth.register({ email: "not-an-email", username: "阿棋三", password: "password123" }), "電郵格式"));
check("密碼太短被拒絕", await throwsWith(() => auth.register({ email: "c@example.com", username: "阿棋三", password: "short" }), "至少 8 字"));

console.log("登入（未驗證）：");
check("錯誤密碼登入被拒絕（通用訊息）", await throwsWith(() => auth.login({ identifier: "a@example.com", password: "wrongpass" }), "電郵或密碼不正確"));
check("不存在的帳號登入被拒絕（通用訊息）", await throwsWith(() => auth.login({ identifier: "nobody@example.com", password: "password123" }), "電郵或密碼不正確"));
check("未驗證帳號登入被拒絕", await throwsWith(() => auth.login({ identifier: "a@example.com", password: "password123" }), "尚未驗證"));

console.log("驗證：");
check("無效 token 被拒絕", await throwsWith(() => auth.verifyEmail({ token: "00".repeat(32) }), "無效或已使用"));
const verified = auth.verifyEmail({ token: verifyToken });
check("驗證成功", verified.user.verified === true);
check("已使用的 token 不能重用", await throwsWith(() => auth.verifyEmail({ token: verifyToken }), "無效或已使用"));

console.log("登入（已驗證）與會話：");
const logged = auth.login({ identifier: "a@example.com", password: "password123" });
check("驗證後登入成功", logged.user.username === "阿棋" && Boolean(logged.session.raw));
check("可用使用者名稱登入", auth.login({ identifier: "阿棋", password: "password123" }).user.id === logged.user.id);
check("會話可查回使用者", auth.getUserBySession(logged.session.raw)?.username === "阿棋");
check("無效會話回傳 null", auth.getUserBySession("00".repeat(32)) === null);
auth.logout(logged.session.raw);
check("登出後會話失效", auth.getUserBySession(logged.session.raw) === null);

console.log("忘記／重設密碼：");
const before = sent.length;
const forgot = await auth.forgotPassword({ email: "a@example.com" });
check("忘記密碼回傳通用訊息", forgot.message.includes("如果該電郵已註冊"));
check("忘記密碼寄出重設郵件", sent.length === before + 1);
const resetToken = tokenFrom(sent[sent.length - 1]);
check("重設郵件含 token", Boolean(resetToken));
const forgotUnknown = await auth.forgotPassword({ email: "unknown@example.com" });
check("不存在的電郵亦回傳同一通用訊息", forgotUnknown.message === forgot.message);
check("不存在的電郵不寄信", sent.length === before + 1);
check("錯誤重設 token 被拒絕", await throwsWith(() => auth.resetPassword({ token: "00".repeat(32), password: "newpassword123" }), "無效或已使用"));
const reset = auth.resetPassword({ token: resetToken, password: "newpassword123" });
check("重設密碼成功", reset.message.includes("已重設"));
check("已使用的重設 token 不能重用", await throwsWith(() => auth.resetPassword({ token: resetToken, password: "anotherpass123" }), "無效或已使用"));
check("舊密碼已失效", await throwsWith(() => auth.login({ identifier: "a@example.com", password: "password123" }), "電郵或密碼不正確"));
const relogged = auth.login({ identifier: "a@example.com", password: "newpassword123" });
check("新密碼可以登入", relogged.user.username === "阿棋");

console.log("過期 token：");
const reg2 = await auth.register({ email: "d@example.com", username: "阿明", password: "password123" });
const token2 = tokenFrom(sent[sent.length - 1]);
db.prepare(`UPDATE verification_tokens SET expires_at = ? WHERE token_hash = ?`)
  .run(new Date(Date.now() - 1000).toISOString(), (await import("node:crypto")).createHash("sha256").update(token2).digest("hex"));
check("過期驗證 token 被拒絕", await throwsWith(() => auth.verifyEmail({ token: token2 }), "已過期"));
void reg2;

console.log("未設定 SMTP：");
const db2 = openDb(path.join(dir, "test2.db"));
const authNoMail = createAuth(db2, { baseUrl: "http://localhost:34568", env: {} });
check("未設定 SMTP 時註冊被拒絕（電郵尚未設定）", await throwsWith(() => authNoMail.register({ email: "e@example.com", username: "阿華", password: "password123" }), "電郵尚未設定"));
check("未設定 SMTP 時忘記密碼被拒絕", await throwsWith(() => authNoMail.forgotPassword({ email: "e@example.com" }), "電郵尚未設定"));
check("未設定 SMTP 時沒有留下帳號", db2.prepare(`SELECT COUNT(*) AS n FROM users`).get().n === 0);

setSender(null);
db.close();
db2.close();
rmSync(dir, { recursive: true, force: true });

console.log(`\n結果：${passed} 通過，${failed} 失敗`);
process.exit(failed === 0 ? 0 : 1);
