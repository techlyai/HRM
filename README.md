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

## WhatsApp Cloud API setup
1. In Meta Business Manager create a WhatsApp Business app, a phone number and a permanent access token.
2. Set in `apps/api/.env`: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, and `APP_PUBLIC_URL` (the public HTTPS URL of the web app).
3. Create and get approval for message templates (Utility category). Each `{{placeholder}}` in a template body becomes a positional parameter in order. Default bodies are under **Policies & settings → Message templates**; enter each approved template name there.
   | Key | Sent when | Placeholders |
   |---|---|---|
   | `SHIFT_REMINDER` | N minutes before shift start | name, company, shift_start, link |
   | `OUT_REMINDER` | at shift end if not checked out | name, company, shift_end, link |
   | `ATTENDANCE_LINK` | admin/employee requests a link | name, company, valid_minutes, link |
   | `REQUEST_DECISION` | request approved/rejected | name, request_type, period, decision, note |
   | `WELCOME` | employee onboarded | company, name, employee_code |
4. Webhook: callback URL `{APP_PUBLIC_URL}/api/public/webhooks/whatsapp`, verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`. Delivery/read/failed statuses then appear in **Messages**.

Without credentials in development, a logging driver records messages. In production, missing credentials make messages **FAILED** and alert the Super Admin; nothing fails silently.

## Documentation
`docs/` contains the SRS, architecture, ER diagram, API reference, UI/UX screen map, role–permission matrix, attendance workflow, security architecture, roadmap and testing strategy.

## Honest limitations
- Face liveness is a basic active challenge (turn left/right, blink) run in the browser. It is **not certified presentation-attack detection**; a certified provider can be plugged in.
- GPS spoofing on rooted devices cannot be fully prevented; layered checks and confidence scores make it visible and costly.
- Face challenges/tickets live in API memory: run one API instance (or move them to the database) until scale-out work is done.
- S3 storage needs real credentials; local private disk storage is the default.
- Real WhatsApp delivery needs Meta credentials and approved templates.
