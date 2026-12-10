// 讀取專案根目錄 .env（若存在），只填補尚未設定的環境變數。
// 格式：每行 KEY=VALUE，# 開頭為註解，值可用單／雙引號包住。
// .env 已在 .gitignore，不會被提交；正式設定請用 .env.example 作範本。
// 此模組須在 src/db.mjs / src/auth.mjs 之前被引入。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  const text = fs.readFileSync(path.join(ROOT, ".env"), "utf-8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = value;
  }
} catch {
  // 沒有 .env 屬正常，全部改用系統環境變數。
}
