// 最小 SMTP 客戶端：零相依套件，只用 node:tls / node:net。
// 預設 TinkMail：smtp.tinkmail.me，埠號 465，SSL/TLS（隱式 TLS）。
// 埠號 587 則用 STARTTLS。帳號為寄件電郵，密碼為 Client Token，
// 絕不是登入網頁信箱的密碼。
// 所有設定來自環境變數，絕不寫死憑證：
//   SMTP_HOST（預設 smtp.tinkmail.me）、SMTP_PORT（預設 465）、
//   SMTP_USER（寄件電郵）、SMTP_PASS（Client Token）、
//   EMAIL_FROM（預設與 SMTP_USER 相同）
// 未設定 SMTP_USER / SMTP_PASS 時，isConfigured() 為 false，
// 伺服器仍可正常啟動，註冊／重設密碼會回傳「電郵尚未設定」的錯誤，
// 不會崩潰。測試可用 setSender() 注入假寄件器。
import net from "node:net";
import tls from "node:tls";

export function mailConfig(env = process.env) {
  const host = env.SMTP_HOST || "smtp.tinkmail.me";
  const port = Number(env.SMTP_PORT || 465);
  const user = env.SMTP_USER || "";
  const pass = env.SMTP_PASS || "";
  const from = env.EMAIL_FROM || user;
  return { host, port, user, pass, from, configured: Boolean(user && pass) };
}

export function isConfigured(env = process.env) {
  return mailConfig(env).configured;
}

let senderOverride = null;
/** 測試專用：注入假寄件器 fn({ to, subject, text })。傳 null 恢復真實 SMTP。 */
export function setSender(fn) {
  senderOverride = fn;
}

function encodeBase64(s) {
  return Buffer.from(s, "utf-8").toString("base64");
}

// 讀取一行 SMTP 回應（多行回應以「代碼-」開頭，以「代碼 」結尾）。
function makeReader(socket) {
  let buf = Buffer.alloc(0);
  const lines = [];
  const waiters = [];
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    let idx;
    while ((idx = buf.indexOf("\r\n")) >= 0) {
      const line = buf.subarray(0, idx).toString("utf-8");
      buf = buf.subarray(idx + 2);
      lines.push(line);
      if (/^\d{3} /.test(line)) {
        const done = lines.splice(0);
        const w = waiters.shift();
        if (w) w(done);
      }
    }
  });
  return function readReply() {
    return new Promise((resolve, reject) => {
      if (lines.length && /^\d{3} /.test(lines[lines.length - 1])) {
        resolve(lines.splice(0));
        return;
      }
      const timer = setTimeout(() => reject(new Error("SMTP 回應逾時")), 20000);
      waiters.push((done) => { clearTimeout(timer); resolve(done); });
    });
  };
}

async function sendCommand(socket, readReply, cmd, expectCodes) {
  socket.write(`${cmd}\r\n`);
  const lines = await readReply();
  const code = Number(lines[lines.length - 1]?.slice(0, 3));
  if (!expectCodes.includes(code)) {
    throw new Error(`SMTP 指令失敗：${cmd.split(" ")[0]} 回應 ${lines.join(" / ")}`);
  }
  return lines;
}

async function smtpSend({ host, port, user, pass, from }, { to, subject, text }) {
  const secure = port === 465;
  let socket;
  if (secure) {
    socket = tls.connect({ host, port, servername: host });
  } else {
    socket = net.connect({ host, port });
  }
  await new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.once(secure ? "secureConnect" : "connect", resolve);
  });
  const readReply = makeReader(socket);
  try {
    const greeting = await readReply();
    if (Number(greeting[greeting.length - 1]?.slice(0, 3)) !== 220) {
      throw new Error(`SMTP 連線失敗：${greeting.join(" / ")}`);
    }
    if (!secure) {
      await sendCommand(socket, readReply, `EHLO localhost`, [250]);
      await sendCommand(socket, readReply, `STARTTLS`, [220]);
      await new Promise((resolve, reject) => {
        const upgraded = tls.connect({ socket, servername: host });
        upgraded.once("error", reject);
        upgraded.once("secureConnect", () => { socket = upgraded; resolve(); });
      });
    }
    await sendCommand(socket, readReply, `EHLO localhost`, [250]);
    await sendCommand(socket, readReply, `AUTH LOGIN`, [334]);
    await sendCommand(socket, readReply, encodeBase64(user), [334]);
    await sendCommand(socket, readReply, encodeBase64(pass), [235]);
    await sendCommand(socket, readReply, `MAIL FROM:<${from}>`, [250]);
    await sendCommand(socket, readReply, `RCPT TO:<${to}>`, [250, 251]);
    await sendCommand(socket, readReply, `DATA`, [354]);
    const body = [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      `Content-Type: text/plain; charset=utf-8`,
      `Content-Transfer-Encoding: 8bit`,
      ``,
      text.replace(/\r?\n/g, "\r\n"),
      `.`,
    ].join("\r\n");
    socket.write(`${body}\r\n`);
    const dataReply = await readReply();
    if (Number(dataReply[dataReply.length - 1]?.slice(0, 3)) !== 250) {
      throw new Error(`SMTP 寄件失敗：${dataReply.join(" / ")}`);
    }
    try { await sendCommand(socket, readReply, `QUIT`, [221]); } catch { /* 忽略 */ }
  } finally {
    socket.destroy();
  }
}

/** 寄一封純文字郵件。未設定 SMTP 時拋出「電郵尚未設定」的錯誤。 */
export async function sendMail({ to, subject, text }, env = process.env) {
  if (senderOverride) {
    await senderOverride({ to, subject, text });
    return;
  }
  const cfg = mailConfig(env);
  if (!cfg.configured) {
    const e = new Error("電郵尚未設定，無法寄出郵件。請設定 SMTP_USER 及 SMTP_PASS。");
    e.status = 503;
    throw e;
  }
  await smtpSend(cfg, { to, subject, text });
}
