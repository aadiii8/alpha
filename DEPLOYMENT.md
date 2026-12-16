# Deploying Alpha (Render + Neon Free Tier)

This guide covers deploying **Alpha** (`aadiii8/alpha`) to the cloud as a single Render Web Service backed by **Neon Serverless PostgreSQL (`pgvector`)**.
*(Note: Cloud deployments on Render still use **Neon** via Render's `DATABASE_URL` secret, while local laptop demos can use `docker-compose.yml` + `start-demo.bat` with `server/.env` without affecting Render. Remember `pool.js` auto-enables SSL for remote Neon hosts and disables SSL for `localhost`.)*

---

## 1. Prerequisites
- GitHub account with this repository (`https://github.com/aadiii8/alpha`)
- Free [Neon](https://neon.tech) account and database
- Free [Google AI Studio](https://aistudio.google.com) Gemini API key (`GEMINI_API_KEY`)
- Free [Render](https://render.com) account

---

## 2. Prepare Your Neon Database (Click-by-Click)

1. Log in to **Neon Console** (`https://console.neon.tech`) and select your `neondb` project.
2. Open **Connection Details** and copy the **Direct connection** Postgres string (NOT `-pooler`), ending with `?sslmode=require` (remove `&channel_binding=require` if present).
3. Run the idempotent database migration once from your local machine inside `server/`:
   ```powershell
   cd D:\vibecoding\alpha\server
   npm run db:migrate
   ```
   *(If migrating against a brand-new Neon database, temporarily place that direct connection string in `server/.env` under `DATABASE_URL` or pass `$env:DATABASE_URL="..."` in PowerShell before running `npm run db:migrate`.)*
4. Confirm in Neon **Tables** (or `npm run db:smoke`) that `documents`, `chunks`, `conversations`, and `messages` exist and the `vector` extension is active.

---

## 3. Generate a Strong `ACCESS_KEY`

Because Alpha has no user accounts, setting `ACCESS_KEY` protects your Gemini quota and Neon storage from unauthorized public traffic. When `ACCESS_KEY` is set, Alpha displays an **"Enter access key"** screen and sends it via `x-access-key` on every `/api/*` request.

Generate a random 32-character hex key in PowerShell or Node:
```powershell
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```
Copy the generated key to paste into Render (never commit it to git).

---

## 4. Deploy to Render (Single Web Service)

Alpha includes a root [render.yaml](render.yaml) Blueprint and root [package.json](package.json) (`build` compiles `client/dist` + installs `server`, `start` launches Express serving both `/api/*` and `client/dist`).

### Option A: Using Render Blueprint (`render.yaml`) — Recommended
1. Sign in to **Render Dashboard** (`https://dashboard.render.com`).
2. Click **New +** -> **Blueprint**.
3. Connect GitHub repository **`aadiii8/alpha`** (`main` branch).
4. Render reads `render.yaml` automatically (`alpha-rag-assistant`, Free plan, `npm run build`, `npm start`, health check `/health`).
5. Fill in the three prompted secret environment variables (`sync: false`):
   - `DATABASE_URL` -> your direct Neon connection string (`...?sslmode=require`)
   - `GEMINI_API_KEY` -> your Google AI Studio API key
   - `ACCESS_KEY` -> the random key generated in Step 3
6. Click **Apply** / **Create Resources**.

### Option B: Manual Web Service Setup
1. Click **New +** -> **Web Service** -> Connect **`aadiii8/alpha`**.
2. Configure:
   - **Environment:** `Node`
   - **Instance Type:** `Free`
   - **Build Command:** `npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Under **Environment Variables**, add:
   - `NODE_ENV` = `production`
   - `PORT` = `5000` (or leave default; Render injects `PORT` cleanly)
   - `DATABASE_URL` = *(Neon direct connection string)*
   - `GEMINI_API_KEY` = *(Gemini API key)*
   - `ACCESS_KEY` = *(generated secret key)*
   - `EMBEDDING_MODEL` = `gemini-embedding-001`
   - `LLM_MODEL` = `gemini-3.5-flash-lite`
   - `SIMILARITY_THRESHOLD` = `0.58`
   - `CHUNK_SIZE` = `800`
   - `CHUNK_OVERLAP` = `120`
   - `DAILY_CHAT_LIMIT` = `200`
   - `DAILY_EMBED_BUDGET` = `600`
   - `MAX_TOTAL_CHUNKS` = `3000`
   - `RATE_LIMIT_GENERAL_MAX` = `100`
   - `RATE_LIMIT_CHAT_MAX` = `20`
   - `RATE_LIMIT_UPLOAD_MAX` = `5`
4. Click **Deploy Web Service** and watch the **Logs** tab until you see:
   `Alpha server listening on http://localhost:...` and Render marks the service **Live**.

---

## 5. Verify the Live URL

Replace `<YOUR-APP>` with your Render URL (`https://alpha-rag-assistant.onrender.com`):

1. **Public health checks:**
   - Open `https://<YOUR-APP>/health` -> expect `{"status":"ok"}`.
   - Open `https://<YOUR-APP>/health/db` -> expect `{"status":"ok","db":"connected","pgvector":true}`.
2. **Access key lock:**
   - Open `https://<YOUR-APP>/api/documents` directly in the browser -> expect `401` `{"error":"Access key required."}`.
3. **UI workflow:**
   - Open `https://<YOUR-APP>/` -> you should see the **"Enter access key"** screen.
   - Enter your `ACCESS_KEY` -> Workspace unlocks cleanly (`sessionStorage` stores it for your browser tab).
   - Upload a small `.txt` or `.pdf`, wait for embedding, ask a question grounded in that file, verify clickable source chips appear, and test one out-of-domain question (`"I could not find this in the document."`).

---

## 6. Keeping Free Tier Warm & Redeploying

- **Free-tier spin-down:** Render Free Web Services sleep after ~15 minutes of inactivity, and Neon Free Postgres suspends after ~5 minutes idle. First wakeup takes `30–60s` (Alpha automatically shows a wake-up notice banner if initial loading takes `> 2.5s`).
- **Pre-demo warm-up:** Open your Render URL at least **5 minutes before** a viva/demo and send a quick reload or `/health/db` request.
- **Optional UptimeRobot monitor:** Create a free HTTP(s) monitor on [UptimeRobot](https://uptimerobot.com) pointing to `https://<YOUR-APP>/health` every `5` minutes during demo weeks (keeps Render warm; `/health` does not wake Neon unnecessarily unless you hit `/health/db`).
- **Redeploying:** Render auto-deploys on every `git push origin main`. To force a clean rebuild, click **Manual Deploy** -> **Clear build cache & deploy** in the Render Dashboard.

---

## 7. Troubleshooting

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| First load hangs for `20–50s` | Render free instance or Neon DB waking from sleep | Wait up to 60s and retry once; hit `/health/db` beforehand |
| `429 Daily chat limit reached` or `Daily embedding budget reached` | App-level safety cap hit (`DAILY_CHAT_LIMIT` / `DAILY_EMBED_BUDGET`) or Gemini `1,000` RPD cap exhausted | Increase env vars in Render only if quota allows, or wait until UTC / PT daily reset (`~13:30 IST`) |
| `422 Storage limit reached` | Total database chunks hit `MAX_TOTAL_CHUNKS` (`3000`) | Delete unused documents in the UI sidebar to free space |
| `503 Database health check failed` | Wrong `DATABASE_URL` or Neon DB paused cleanly recovering | Check Render env var `DATABASE_URL` (`?sslmode=require`), then retry `/health/db` |
| Render build fails (`vite` or `node` error) | Missing dependency or old Node version | Verify `package.json` `"engines": { "node": ">=20.0.0" }` and inspect the Render **Build Logs** |

---

## 8. Demo Day Checklist

- [ ] **Pre-ingest demo documents beforehand:** Upload your presentation PDFs/notes the night before (or morning of) so embedding quota is not spent live during the viva.
- [ ] **Verify `/health` and `/health/db` 5 minutes early** so both Render and Neon are warm.
- [ ] **Have your `ACCESS_KEY` ready** to unlock the browser tab cleanly on the presentation machine.
- [ ] **Prepare 3 viva test queries:**
  1. Single-fact question with exact page citation check.
  2. Multi-turn follow-up question showing `"Searched for: ..."` rewrite.
  3. Out-of-scope question proving grounded refusal (`"I could not find this in the document."`).
