# 2. System Architecture

```mermaid
flowchart LR
  subgraph Client
    A[Admin web<br/>Next.js]:::c
    E[Employee portal<br/>mobile web]:::c
  end
  subgraph Server
    W[Next.js server<br/>:3000<br/>/api rewrite]
    API[NestJS API :4000<br/>guards · services]
    WK[Outbound worker<br/>10s loop]
    SCH[Reminder scheduler<br/>30s cron]
  end
  DB[(PostgreSQL 16)]
  FS[(Private storage<br/>local disk or S3)]
  WA[WhatsApp Cloud API]
  SMTP[SMTP]
  A --> W
  E --> W
  W --> API
  API --> DB
  API --> FS
  SCH --> DB
  WK --> DB
  WK --> WA
  WK --> SMTP
  WA -- status webhook --> API
  classDef c fill:#eef3ef,stroke:#1f3a2e
```

## Monorepo
| Path | Contents |
|---|---|
| `apps/api` | NestJS 11 + Prisma 6. Modules: auth/tenant, admins, org, employees, storage, attendance, requests, notifications, face, reports, dashboard, portal, settings |
| `apps/web` | Next.js 15 (App Router) + Tailwind 4. `/setup` (first run only), `/login`, `/{tenant}/admin/*`, `/{tenant}/attend`, `/{tenant}/portal/*` |
| `docker-compose.yml` | Postgres (5434) and Mailpit (SMTP 1026, UI 8026) for local use |

## Key design decisions
- **Single company, scoped rows**: the product serves one company. Every row still carries `tenantId`, taken from the session and never the URL, so data stays scoped. The URL slug is only for routing and branding.
- **Postgres as the queue**: `OutboundMessage` rows are claimed with `FOR UPDATE SKIP LOCKED`, so multiple API instances can run workers safely without Redis.
- **Append-only attendance**: `AttendanceEvent` is the source of truth; `AttendanceDay` is a recomputed projection.
- **Pure verification core**: geofence, risk scoring, liveness and reminder windows are pure functions with unit tests.
- **Browser-side biometrics**: face descriptors are computed on the phone; images never leave the device.
