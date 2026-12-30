# Auto Detailing CRM & Automation System (`04-builds/auto-detailing-crm`)

Multi-platform (**Web + Mobile + Desktop**) personalized CRM and automation system built on a **\$0/month Cloudflare free-tier stack**.

## Project Layout
- `packages/shared/` — Shared TypeScript types and default `auto_detailing` `niche_config`
- `apps/api/` — Hono API Worker, Cloudflare D1 SQLite migrations, demo seed, dual Cookie/Bearer auth
- `apps/web/` — Mobile-first React + TypeScript + Vite + Tailwind CSS UI shell

---

## Step-by-Step Guide to Test Phase 1 (Before Starting Phase 2)

### Step 1: Install & Run Automated Tests + Production Build
Run from `e:\PROJECT M5\Automations\04-builds\auto-detailing-crm`:
```powershell
npm install
npm run test:api
npm run build
```
**Expected result:**
- `test/auth.test.ts` passes all 8 security, auth, cookie/Bearer, CORS, and rate-limit tests.
- `@crm/shared`, `@crm/api`, and `@crm/web` typecheck and build cleanly (`apps/web/dist/` generated).

### Step 2: Apply D1 Schema & Demo Seed Locally
```powershell
npm run db:migrate:local
```
**Expected result:** `0001_init.sql` (10 tables + indexes) and `0002_seed.sql` (demo shop, owner/tech accounts, 2 sample vehicles/jobs) apply cleanly with green checkmarks.

### Step 3: Start the Local API & Frontend
Open **Terminal 1** (Cloudflare Worker API + local D1):
```powershell
npm run dev:api
```
Open **Terminal 2** (Vite Mobile-First Frontend):
```powershell
npm run dev:web
```

### Step 4: Verify Live API Health & Auth via Browser
1. Open `http://localhost:5173` in your browser.
2. Open DevTools (`F12`) and toggle **Device Toolbar** (`375×812` mobile phone and `768×1024` tablet) to verify zero horizontal scroll, 48px touch targets, bottom tab bar on mobile, and icon rail on tablet.
3. Click **Fill Owner** (or enter `owner@apexdetail.demo` / `DemoOwner!2026`) and click **Sign In**.
4. **Expected result:**
   - Top badge displays **`D1 Connected (<ms>)`**.
   - Business name **`Apex Precision Detailing`** and all **7 bay stages** load from Cloudflare D1.
   - Refreshing the browser (`F5`) keeps you signed in via the `HttpOnly` `crm_session` cookie (check `Application → Cookies` — `HttpOnly` is checked and `localStorage` has no leaked token).
5. Click **Sign Out**, then refresh (`F5`) — you should remain logged out on the Sign In screen.

5. **Verify Dual Bearer Token Auth (Mobile/Desktop Mode)**
In PowerShell while `npm run dev:api` is running:
```powershell
$login = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8787/api/auth/login" -ContentType "application/json" -Body '{"email":"tech@apexdetail.demo","password":"DemoTech!2026"}'
Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/auth/me" -Headers @{ Authorization = "Bearer $($login.token)" }
```
**Expected result:** Returns `Devon Brooks` (`role: "tech"`) and `Apex Precision Detailing` config.

---

## Step-by-Step Guide to Test Phase 2 (Shop Board, Live Car Tracker & Real-Time Sync)

### Step 1: Run Automated Tests & Build
```powershell
npm run test:api
npm run build
```
**Expected result:** 13/13 tests pass across `auth.test.ts` and `jobs.test.ts`; `@crm/shared`, `@crm/api`, and `@crm/web` build cleanly.

### Step 2: Test Responsive Shop Board (Mobile, Tablet & Desktop)
1. Open `http://localhost:5173/` and sign in (`owner@apexdetail.demo` / `DemoOwner!2026`).
2. **Mobile (`375px`):** Verify bottom tab bar (`Bays`, `Leads`, `+ New`, `Settings`), filter pills (`Active`, `In Bay`, `Ready`), 1-column cards, `Advance`, and `Send Link`.
3. **Tablet (`768px`):** Verify split master-detail view (car list left, live Job Workspace right).
4. **Desktop (`>= 1024px`):** Verify 5-column Kanban board and slide-over Job Drawer.

### Step 3: Test Real-Time Cross-Window Sync (`< 1s`)
1. Open `http://localhost:5173/` in **Window A (Shop)** and open `http://localhost:5173/t/trk_9f8a7b6c5d4e3f2a1b0c9d8e` in **Window B (Customer Live Car Tracker)** side by side.
2. In **Window A**, click **`Advance`** on `2023 BMW M3 (Sapphire Black)` (or open it and tap `Coating / Detailing` or `Ready for Pickup`).
3. **Expected result:** **Window B** updates its stage pill, progress bar, and vertical checklist automatically within ~1 second without refreshing—and clicking **`Undo`** within 5 seconds in Window A reverts it in both windows.

### Step 4: Test New Job Creation & \$0 SMS/WhatsApp Deep-Links
1. Tap **`+ New`** (mobile) or **`New Job`** (tablet/desktop), enter a customer, car, plate, and price, and submit.
2. Tap **`Send Link`** on the new card to copy the tracker link, preview `/t/:token`, or trigger pre-filled `sms:` / `wa.me` deep-links.

---

## Step-by-Step Guide to Test Phase 3 (Photo Issues, Customer Approvals & Synced Billing)

### Step 1: Apply Phase 3 Migration & Run Tests
```powershell
npm run db:migrate:local
npm run test:api
npm run build
```
**Expected result:** `0003_media.sql` applies cleanly; 16/16 API tests pass; full build passes.

### Step 2: Raise a Photo-Backed Issue Request
1. Open `http://localhost:5173/` and open `2023 BMW M3 (Sapphire Black)`.
2. Tap **`+ Issue`** (`+ Raise Issue`).
3. Tap a quick chip (e.g., **`Rim Curb Rash Repair`**), pick any image from your phone/PC (verify original KB shrinks to `< 300 KB`), set price `180`, and tap **`Send to Customer`**.

### Step 3: Approve / Decline on Live Car Tracker & Watch Sync
1. Open `http://localhost:5173/t/trk_9f8a7b6c5d4e3f2a1b0c9d8e` in another window/tab.
2. **Expected result:** An amber **`Permission Requested by Shop`** card displays the photo, description, and **`Approve (+$180)`** / **`Decline`** buttons.
3. Click **`Approve (+$180)`**.
4. **Expected result:** Customer service total updates immediately, and the open shop window updates the invoice line items, total, and issue status badge to **`APPROVED`** in under 1 second.

### Step 4: Edit & Email Bill Across Devices
1. In the shop Job Workspace, add a line item, set discount or tax, switch payment status to **`Paid — Card`**, and click **`Save Bill`**.
2. Click **`Email Bill`** (check `dev:api` terminal for the `[dev-email]` log when Resend/Brevo keys are not configured).

---

## Step-by-Step Guide to Test Phase 4 (60-Second Quote Funnel, Direct Google Review Loop & Cron Automations)

### Step 1: Run Full Phase 4 Tests & Build
```powershell
npm run test:api
npm run build
```
**Expected result:** 19/19 API tests pass across `auth`, `jobs`, `issues-invoice`, and `automations`; full build succeeds.

### Step 2: Test the 60-Second Quote Form & Speed-to-Lead
1. Open `http://localhost:5173/quote/apex-detailing` (or click **Automations → Open Quote Form** inside the CRM).
2. Pick a service, enter a vehicle (`2024 Rivian R1S`), fill name/email, check the T1 consent box, and click **`Get My Quote`**.
3. **Expected result:**
   - Shop board updates in `< 1s` with the new **`New Lead`** card.
   - `dev:api` terminal logs the immediate `<60s` Speed-to-Lead email (`[dev-email]`).
   - **Automations** tab shows `Lead Follow-Up (Day 2)` and `Lead Follow-Up (Day 5)` queued during local daytime (`09:00–19:00`).
4. Move that new lead to **`In Bay`** and refresh **Automations** — both pending lead follow-ups automatically change to **`cancelled`**.

### Step 3: Test Delivery, Tracked Direct Google Review & 180-Day Reactivation
1. Open a car in the shop and advance it to **`Delivered`**.
2. Open **Automations** — verify `Direct Google Review (+2h)`, `Google Review Reminder (+72h)`, and `6-Month Maintenance Check-In` are queued.
3. Open the customer tracker (`/t/:token`) and click **`Leave Us a Google Review`** (`http://localhost:5173/r/...`).
4. **Expected result:** Redirects directly (`302`) to Google Business Profile (`placeid=...`) and automatically cancels `Google Review Reminder (+72h)`.

### Step 4: Test One-Click Unsubscribe
Open any `/unsubscribe/<token>` URL (for example `http://localhost:5173/unsubscribe/unsub_demo_elena_9f8a7b6c5d4e`) — confirms unsubscribe and cancels all remaining pending automations for that contact.

---

## Step-by-Step Guide to Test Phase 5 (PWA, Multi-Platform Packaging & \$0 Production Deploy)

### Step 1: Verify All 20 Automated Tests & PWA Build
```powershell
npm run test:api
npm run build
```
**Expected result:** 20/20 tests pass (`auth`, `jobs`, `issues-invoice`, `automations`, `business`); `apps/web/dist/` emits `manifest.webmanifest`, `sw.js`, and `workbox-*.js`.

### Step 2: Test Installable PWA Locally
1. Open `http://localhost:5173/` and open **Settings** (`Setup` on mobile).
2. Edit shop name, T1 country/currency, timezone, or Google Place ID and click **`Save Shop Settings`**.
3. On Chrome/Edge/Android, verify the **Install App** option appears in the browser address bar or **Install Mobile & Desktop App** card (`Settings`), or use `Add to Home Screen` on iOS Safari.

### Step 3: Deploy \$0 Cloud Stack (Cloudflare Workers + D1 + Pages)
1. Create free D1 database: `npx --workspace=@crm/api wrangler d1 create auto-detailing-crm-db`, paste the returned `database_id` into `apps/api/wrangler.toml`, then run `npx --workspace=@crm/api wrangler d1 migrations apply DB --remote`.
2. Deploy API + Cron + Durable Objects: `npx --workspace=@crm/api wrangler deploy` (add optional free secrets via `wrangler secret put RESEND_API_KEY` / `TELEGRAM_BOT_TOKEN`).
3. Deploy Web + PWA to **Cloudflare Pages** (root `04-builds/auto-detailing-crm`, build command `npm run build`, output `apps/web/dist`, Pages env var `API_ORIGIN=https://<your-worker>.workers.dev`).

### Step 4: Build Android APK & Windows/Mac/Linux Desktop Installers (\$0 via GitHub Actions)
Push to GitHub and manually run **Actions → Build Multi-Platform Apps (\$0 Free Runners)** with your Worker URL—downloads `.apk` (Capacitor) and `.msi` / `.dmg` / `.AppImage` (Tauri v2) artifacts at \$0.
