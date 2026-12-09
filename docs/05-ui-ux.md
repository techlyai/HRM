# 5. UI/UX Design

## Principles
- **Three-tap attendance.** The employee home is three large targets: **IN** (green), **OUT** (red), **VIEW** (deep green). Disabled states explain why ("Done for today", "Check in first").
- **Plain-language failures.** Every rejection says what to do next, and offers a missed-punch request.
- **Calm, premium admin.** Warm neutral surfaces, a deep green accent with a gold highlight, Geist + Geist Mono for tabular numbers, generous whitespace, light and dark themes.
- **Trust signals.** Confidence bars, risk flags, "shown once" passwords, audit notes on destructive actions.

## Screen map
```mermaid
flowchart TD
  L[/] -->|first run| S[Set up company]
  L -->|afterwards| LG[Admin sign in]
  S --> D
  LG --> D[Dashboard]
  D --> EMP[Employees] --> EN[Onboard wizard] & ED[Employee profile<br/>profile · attendance · documents · face]
  D --> AT[Attendance<br/>register · punch ledger · correct · void]
  D --> RQ[Requests inbox]
  D --> RP[Reports + export/print]
  D --> ORG[Organization<br/>structure · shifts · holidays · leave types]
  D --> LOC[Office locations map]
  D --> ADM[Admins & access]
  D --> MSG[Messages / delivery log]
  D --> SET[Policies & settings<br/>modules · geofence · WhatsApp · templates · face]
  D --> AUD[Audit log]
  WA[WhatsApp link] --> ATT[/attend: confirm code/] --> P[Portal home IN·OUT·VIEW]
  PL[Portal sign in] --> P
  P --> V[VIEW hub] --> M[Missed punch · Leave · Permission · History · Monthly · Shift · Holidays · Profile · Notifications]
```

## Punch flow states
Locating (pulsing pin) → optional face challenge → Verifying → Result sheet (check + time, or reason + distance + "Try again" / "Raise a missed punch").
