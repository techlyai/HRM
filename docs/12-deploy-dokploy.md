# Deploying on Dokploy

Use **Compose**, not Application. The app is three containers that belong together: Postgres, the API and the web app. `docker-compose.prod.yml` in the repository root describes all three. Only the web app is public: it forwards `/api/*` to the API on the private network, so there is one domain and one HTTPS certificate, and login cookies work.

```
Internet ─HTTPS─► Traefik (Dokploy) ─► hrm-web:3000 ──/api/*──► hrm-api:4000 ──► hrm-db:5432
                                                             └─ volume hrm_files (uploads)
                                                    volume hrm_db (database)
```

## 1. Before you start
- A domain or subdomain, e.g. `hr.yourcompany.com`, with an **A record** pointing to the Dokploy server's IP.
- The server needs about **2 GB RAM** free for the build (the web build is the heavy part).
- GitHub connected in Dokploy (Settings → Git → GitHub) so it can read `techlyai/HRM`.

## 2. Create the service
1. Project **HRM** → environment **production** → **Create Service → Compose**.
2. Name: `hrm`. Compose type: **Docker Compose**.
3. **Provider:** GitHub → repository `HRM` → branch `main`.
4. **Compose path:** `./docker-compose.prod.yml` (not the default `docker-compose.yml`, which is for local development) → Save.

## 3. Environment variables
Open the **Environment** tab and paste the following, replacing the values:

```env
APP_PUBLIC_URL=https://hr.yourcompany.com
POSTGRES_PASSWORD=<long random password>
JWT_SECRET=<64 random characters>
DATA_ENCRYPTION_KEY=<32 bytes, base64>
# Email (optional, for password resets / reports)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=HR <no-reply@yourcompany.com>
```

Generate the secrets on any machine with:
```bash
openssl rand -hex 24      # POSTGRES_PASSWORD
openssl rand -hex 32      # JWT_SECRET
openssl rand -base64 32   # DATA_ENCRYPTION_KEY
```

> **Back up `DATA_ENCRYPTION_KEY` somewhere safe** (a password manager). It encrypts Aadhaar numbers, face data and the WhatsApp keys. If it is lost or changed, that data cannot be read again.

## 4. Domain
**Domains** tab → **Add domain**:
- Service: **hrm-web**
- Host: `hr.yourcompany.com`
- Path: `/`
- Container port: **3000**
- HTTPS: on, certificate: **Let's Encrypt**

Do not add a domain for `hrm-api` or `hrm-db`; they stay private.

## 5. Deploy
Press **Deploy**. The first build takes 5–10 minutes. On every start the API applies any new database changes by itself; they only add, never delete.

When it is green, open `https://hr.yourcompany.com/setup` **once** to create the company and the MD (Super Admin) account. The page refuses to run a second time. After that, admins sign in at `/login`.

## 6. After the first deploy
- **WhatsApp:** Admin → WhatsApp → choose MSG91 or Meta → paste the keys → Save → Send test. The public web address is already taken from `APP_PUBLIC_URL`.
- **Auto-deploy:** in the service's **General** tab, enable *Autodeploy* (or copy the webhook URL into GitHub → Settings → Webhooks) so every push to `main` redeploys.
- **Backups:** Dokploy → **Volume Backups** on the `hrm_db` volume to S3, daily. The attendance history lives there. Also back up `hrm_files` (uploaded documents and photos).

## Troubleshooting
| Symptom | Fix |
|---|---|
| Build stops with "Killed" or exit 137 | The server ran out of memory during the web build. Add swap (`fallocate -l 2G /swapfile`) or use a bigger server. |
| `api` keeps restarting, logs say `JWT_SECRET must be at least 32 characters` / `DATA_ENCRYPTION_KEY must be 32 bytes` | Fix the value in Environment and redeploy. |
| 404 or "Bad gateway" on the domain | Check the domain points at service **hrm-web**, port **3000**, and the DNS A record is right. |
| Login works but you're logged out at once | `APP_PUBLIC_URL` must be the exact `https://` domain. |
| Attendance links in WhatsApp open localhost | Set `APP_PUBLIC_URL`, or the Public web address in Admin → WhatsApp. |

Logs: Dokploy → service → **Logs**, choose `hrm-api` or `hrm-web`.
