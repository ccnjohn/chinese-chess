# 象棋經典電腦（Xiangqi Classic Computer）

中國象棋網頁遊戲：玩家對經典電腦棋手，伺服器權威架構，全部介面為繁體中文。

這是獨立版（standalone），由 Muse 第一階段作品 `xiangqi-classic-computer`
轉換而來，可在 Muse 以外獨立執行，無須 Muse 執行環境。

## 玩法

- 開局選擇難度與執子（執紅方先行，執黑方後行，電腦先行一步）。
- 點擊己方棋子，再點擊目標交點行棋；合法步有綠色提示，被吃目標以虛線圈標示。
- 功能：合法步提示、將軍提示、已吃棋子、悔棋、提和、認輸、翻轉棋盤、棋譜。
- 棋譜使用標準四字標記法（傳統中文／WXF 記譜）：`[棋子] + [起始路數] + [方向] + [目的地]`，
  紅方路數用中文數字一至九，黑方用阿拉伯數字 1 至 9，方向為 進／退／平，
  例如 炮二平五、馬二進三、馬８進７、兵七進一。棋盤與棋譜的棋子字形
  均用 馬／車／炮（紅黑以顏色區分），不用 傌／俥／砲等變體字。

## 經典電腦棋手（不使用 AI 引擎）

電腦棋手內建於伺服器，不使用 Pikafish 或任何外部 AI 引擎、神經網絡：

| 難度 | 走法 |
| --- | --- |
| 簡單 | 隨機為主，偶爾貪吃最大子 |
| 中等 | 貪吃加一步前瞻（深度 2），避開明顯送子 |
| 困難 | minimax 加 alpha-beta 剪枝，深度 3，固定子力與位置評估，附開局書 |

困難子力值：車 600、炮 300、馬 270、象／士 120、兵 60（過河兵另加 60），
另有位置加成；開局書為頭兩步常見定式（中炮、馬二進三、馬八進七等）；
困難有 2% 機會在最佳數步中隨機挑選，免機械感。

## 棋盤

按傳統棋盤繪製：米黃底、黑線、圓形金色棋子，紅方在下、黑方在上。

- 棋子坐在橫線與直線的交點上：9 縱線 × 10 橫線，共 90 個點。
- 斜線只在兩個 3×3 九宮內，成 X 形，九宮外沒有斜線。
- 內側七條直線於河界中斷，只有兩條外側邊線貫通。
- 河界四字由左至右為 楚、河、界、漢，側放，字頂向外
  （左 pair 逆時針轉 90 度，右 pair 順時針轉 90 度）。

## 架構

伺服器權威：規則引擎、合法步驗證、勝負判定（絕殺／困斃／三次重複局面和棋）
與電腦選步全部在伺服器端執行，瀏覽器只送行棋意圖，非法步會被伺服器拒絕。

```
瀏覽器（純 JavaScript 棋盤介面）
    │  REST API（JSON）
    ▼
Node.js 伺服器（src/server.mjs，內建 http，無相依套件）
    ├── src/engine.mjs  規則引擎 + 經典電腦棋手 + 四字記譜
    └── src/game.mjs    對局服務（記憶體儲存）
```

對局狀態只存於伺服器記憶體，重啟伺服器後對局會消失；這是刻意設計。
使用者帳號則存於 SQLite（users.db），重啟後保留。

### API

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| POST | `/api/games` | 開新局 `{ difficulty: "easy" \| "medium" \| "hard", playerColor: "r" \| "b" }` |
| GET | `/api/games/:id` | 讀取對局狀態（棋盤、棋譜、合法步） |
| GET | `/api/games?limit=10` | 列出最近對局 |
| POST | `/api/games/:id/move` | 玩家行棋 `{ from, to }`（0–89 交點編號），伺服器驗證後電腦即時回應 |
| POST | `/api/games/:id/undo` | 悔棋，回到玩家上一個決策點 |
| POST | `/api/games/:id/resign` | 認輸 |
| POST | `/api/games/:id/draw` | 提和，電腦按局勢接受或拒絕，回傳 `drawAccepted` |

### 帳號 API

全部回傳 JSON，錯誤為 `{ error: "…" }`（繁體中文）。

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| POST | `/api/auth/register` | 註冊 `{ email, username, password }`，寄出驗證郵件 |
| POST | `/api/auth/verify-email` | 驗證電郵 `{ token }` |
| POST | `/api/auth/resend-verification` | 再次寄出驗證郵件 `{ email }` |
| POST | `/api/auth/login` | 登入 `{ identifier, password }`（identifier 可為電郵或使用者名稱），成功後設 httpOnly 會話 cookie |
| POST | `/api/auth/logout` | 登出，清除會話 |
| GET | `/api/auth/me` | 目前登入使用者，訪客回傳 `{ user: null }` |
| POST | `/api/auth/forgot-password` | 忘記密碼 `{ email }`，一律回傳通用訊息，不透露電郵是否已註冊 |
| POST | `/api/auth/reset-password` | 重設密碼 `{ token, password }` |

帳號規則：

- 訪客仍可直接玩經典電腦，登入只會在頁頂顯示使用者名稱，不設限。
  是否改為登入後才能對局，尚未決定。
- 帳號必須先驗證電郵才能登入；未驗證登入會被拒絕，並明確告知
  「帳號尚未驗證，請先到電郵完成驗證。」
- 密碼以 Node `crypto.scrypt` 雜湊儲存，會話識別碼以 httpOnly cookie
  傳送（`SameSite=Lax`，有效期 30 日），驗證／重設 token 為一次使用，
  資料庫只存其 SHA-256 雜湊。驗證 token 有效期 24 小時，
  重設 token 有效期 1 小時；重設密碼後會登出該帳號全部會話。
- 登入失敗一律回傳「電郵或密碼不正確」，不透露是哪個欄位錯或帳號是否存在。

資料庫（SQLite，`node:sqlite`，無相依套件）：

- `users(id, email UNIQUE, username UNIQUE, password_hash, password_salt, verified, created_at, updated_at)`
- `verification_tokens(id, user_id, token_hash, expires_at, used, created_at)`
- `password_reset_tokens(id, user_id, token_hash, expires_at, used, created_at)`
- `sessions(id, user_id, expires_at, created_at)`（id 為會話 token 的 SHA-256 雜湊）

## 執行

需求：Node.js 24 以上（`node:sqlite` 須 Node 24 才能免旗標使用；
舊版 Node 20／22 不能執行帳號功能）。無須安裝任何套件。

```bash
npm install   # 無相依套件，此步可省略
npm start
# 或：node src/server.mjs
```

然後用瀏覽器打開：

```
http://localhost:3000
```

預設埠號 3000，可用環境變數更改：`PORT=8080 npm start`。若預設埠號已被佔用，伺服器會自動改用下一個空閒埠號（最多嘗試 10 個），並在終端機顯示實際使用的埠號，不會直接崩潰。

### 帳號與電郵設定

寄件使用 TinkMail SMTP（零相依套件，內建最小 SMTP 客戶端），
寄件人為 `chinese_chess@131628.xyz`（2026-12-10 已在 Ubuntu 上驗證
SMTP 登入及寄件成功）。

1. 複製範本：`cp .env.example .env`
2. 在 `.env` 填入：
   - `SMTP_HOST=smtp.tinkmail.me`
   - `SMTP_PORT=465`
   - `SMTP_USER=` 寄件電郵地址
   - `SMTP_PASS=` TinkMail Client Token（不是登入網頁信箱的密碼）
   - `EMAIL_FROM=` 寄件人地址，不填則與 `SMTP_USER` 相同
   - `BASE_URL=` 電郵連結的網址（本機預設 `http://localhost:3000`）
   - `DB_PATH=` SQLite 檔案位置，不填則為專案根目錄 `users.db`
3. `.env` 與 `*.db` 已在 `.gitignore`，絕不會被提交；切勿把真實
   token 寫入程式碼、README 或測試。

未設定 `SMTP_USER`／`SMTP_PASS` 時，伺服器仍可正常啟動及對局，
註冊與忘記密碼會回傳 503「電郵尚未設定，無法寄出…郵件」，不會崩潰。

## 測試

```bash
npm test
```

測試包括：開局紅方 44 步合法步、四字記譜範例（炮二平五、馬二進三、
馬８進７、兵七進一）、伺服器拒絕非法步、悔棋還原開局、
困難對中等自對弈全程無非法步，以及帳號測試（註冊、重複電郵／
使用者名稱、錯誤密碼、未驗證登入被拒、驗證後登入、忘記／重設密碼、
過期／無效 token、登出、未設定 SMTP 時註冊被拒；假寄件器，
測試不寄真實郵件，使用臨時 SQLite 檔案，測試後刪除）。

## 與 Muse 版的分別

| 項目 | Muse 版 | 獨立版 |
| --- | --- | --- |
| 伺服器 | Muse space 動作（`@hatch/space-sdk`） | Node 內建 `http`，無相依套件 |
| 儲存 | Drizzle + libsql（`app.db`） | 對局：記憶體（重啟後消失）；帳號：SQLite（`users.db`） |
| 前端 | React + Tailwind + react-query（須建置） | 純 JavaScript + SVG（無建置步驟，開箱即用） |
| 規則引擎與電腦棋手 | 相同 | 相同（`src/engine.mjs` 由原版忠實移植） |
| 棋盤、記譜、繁體中文介面 | 相同 | 相同 |

## 現況與限制

- 本階段只有經典電腦模式；雙人對弈與線上對戰留待後續階段。
- 對局只存於記憶體，帳號存於 SQLite，未設計分或持久對局儲存。
- 訪客仍可對局；是否改為登入後才能對局，尚未決定。
- 授權條款（LICENSE）為 MIT 草稿，尚未經確認。
