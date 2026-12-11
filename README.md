# HRM Portal

HRMS for a single company with **verified attendance**. There is no public sign-up: the company and its MD account are created once, on first run.

- **Admin web** for the MD (Super Admin) and managers with granular permissions: onboarding, attendance, approvals, reports, policies.
- **Employee mobile portal** opened from a one-time **WhatsApp link**: three buttons, **IN / OUT / VIEW**, with GPS geofencing, fraud checks and optional face verification.

> The product name is a placeholder. Change it in one place: `apps/web/src/lib/brand.ts` (plus `SMTP_FROM` in `apps/api/.env`).

## Stack
NestJS 11 · Prisma 6 · PostgreSQL 16 · Next.js 15 · React 19 · Tailwind 4 · Leaflet · face-api (in-browser) · Tesseract (in-browser OCR) · exceljs / pdfkit.

## Run locally
Requirements: Node 22+, Docker.

```bash
npm install
npm run db:up                       # Postgres on 5434, Mailpit on 1026 (UI http://localhost:8026)
cp apps/api/.env.example apps/api/.env
#   set JWT_SECRET to a long random string
#   set DATA_ENCRYPTION_KEY:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npx -w apps/api prisma migrate deploy
npm run local                       # builds, then starts API :4000 and web :3000
```

Open http://localhost:3000. On the first run you see **Set up your company**: enter the company name, timezone, code prefix and the MD's login. This screen works only once; after that, http://localhost:3000 opens sign-in (email + password).
Then: add an **office location** (map + radius) → review shifts → **onboard an employee** → use **Send attendance link** on the employee profile. In development the WhatsApp message is written to the API log and to **Messages** in the admin; open the link on a phone or browser to mark attendance.

### Demo data (local only)
```bash
npm run demo        # WIPES the local database, then loads a sample company
```
Loads "Demo Industries Pvt Ltd": 2 offices, 2 shifts, 5 departments, 14 employees and attendance from the 1st of last month to today (late arrivals, absences, rejected out-of-fence attempts, an admin correction, an approved missed punch), requests in every state, holidays, delivery log samples.

| Who | Sign in at | Login | Password |
|---|---|---|---|
| MD (Super Admin) | http://localhost:3000/login | md@demo.local | Demo@12345 |
| HR Manager (limited permissions) | http://localhost:3000/login | hr@demo.local | Demo@12345 |
| Employee portal | http://localhost:3000/demo-industries-pvt-ltd/portal | EMP0001 … EMP0014 | Demo@12345 |

`/login` is for admins only. Employees use their portal link (or the one-time WhatsApp attendance link).

The script refuses to run with `NODE_ENV=production`.

`npm run dev` (hot reload) also works but needs about 4 GB of free memory for Next.js dev compilation; `npm run local` is lighter.

### Tests
```bash
npm test          # 75 unit + integration tests against the hrm_test database
```

## Deploying
On Dokploy: **Create Service → Compose** with `docker-compose.prod.yml`, domain on service `hrm-web` port 3000. Step by step: [`docs/12-deploy-dokploy.md`](docs/12-deploy-dokploy.md).

## WhatsApp setup
Everything is built; connecting only needs keys from Meta, pasted in **Admin → WhatsApp** (Super Admin). No code or server-file changes and no restart.

Two ways to connect, picked on that page:
- **MSG91** (easiest): buy WhatsApp from MSG91, connect the number in their panel, paste the **auth key** and the number.
- **Meta directly**: Meta Business account, WhatsApp app, permanent System User token; paste the Phone number ID, WhatsApp Business Account ID, token and app secret.

1. Choose the provider and paste the keys plus the public HTTPS address of the app. Secrets are stored encrypted.
2. (Meta only) press **Verify connection**.
3. Create the five templates exactly as shown on that page (body, `{{1}}` order and sample values are listed with copy buttons), then **Send test**.
4. Optional: paste the callback URL and verify token shown there into Meta's webhook settings for Delivered/Read receipts.

Full guide: [`docs/11-whatsapp-setup.md`](docs/11-whatsapp-setup.md). The `.env` values (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `APP_PUBLIC_URL`) still work as a fallback.

Bulk links: Admin → **Attendance** → **Send attendance links** (not checked in / checked in but not out / everyone working today).

Without credentials in development, a logging driver records messages. In production, missing credentials make messages **FAILED** and alert the Super Admin; nothing fails silently.

## Documentation
`docs/` contains the SRS, architecture, ER diagram, API reference, UI/UX screen map, role–permission matrix, attendance workflow, security architecture, roadmap and testing strategy.

## Honest limitations
- Face liveness is a basic active challenge (turn left/right, blink) run in the browser. It is **not certified presentation-attack detection**; a certified provider can be plugged in.
- GPS spoofing on rooted devices cannot be fully prevented; layered checks and confidence scores make it visible and costly.
- Face challenges/tickets live in API memory: run one API instance (or move them to the database) until scale-out work is done.
- S3 storage needs real credentials; local private disk storage is the default.
- Real WhatsApp delivery needs Meta credentials and approved templates.
