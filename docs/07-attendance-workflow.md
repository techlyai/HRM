# 7. Attendance Workflow

```mermaid
sequenceDiagram
  autonumber
  participant S as Scheduler (30s)
  participant Q as Outbound queue
  participant WA as WhatsApp
  participant E as Employee phone
  participant API as API
  participant DB as Postgres
  S->>DB: employees whose shift starts in N min (skip holiday / leave / weekly off)
  S->>DB: create one-time token (SHA-256 stored) + message (dedupe key)
  Q->>WA: template message with link (retry 30s·4^n, max 4)
  WA-->>API: delivered / read / failed webhook
  E->>API: open /attend?t=… + employee code
  API->>DB: consume token atomically (expiry, single use, 5-try lock)
  API-->>E: 45-minute session cookie
  E->>E: GPS fix (high accuracy) [+ face challenge]
  E->>API: punch {type, lat, lng, accuracy, timestamp, deviceId, nonce, faceTicket}
  API->>DB: advisory lock per employee; nonce unique
  API->>API: verify layers → confidence
  API->>DB: insert event (accepted or rejected) + recompute day
  API-->>E: result + reason
```

## Verification layers
| Check | Effect |
|---|---|
| No office assigned / inactive | reject |
| GPS accuracy worse than the location's limit | reject |
| Fix older than `maxPositionAgeSeconds` | reject (stale) |
| Distance > radius + tolerance | **reject with the mandated message** |
| Near the boundary (accuracy circle crosses it) | confidence penalty |
| Impossible travel since last punch | flag + penalty |
| Identical coordinates/accuracy to last punch | flag (possible spoof) + penalty |
| New device id | flag, or reject if `blockNewDevice` |
| Request from a trusted office IP | confidence boost |
| Face verified via single-use ticket | boost; required if policy says so |
| Final confidence < `minConfidence` | reject |

## Day calculation
First accepted IN to last accepted OUT (voided events excluded); overnight shifts are matched to the open session within 20 hours. Late if first IN > shift start + grace. Status: PRESENT (≥ min minutes), INCOMPLETE, ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF.

## Corrections
Admins never edit history. A correction inserts a new `ADMIN_CORRECTION` event; a void inserts an event referencing the wrong one; an approved missed punch inserts a `MISSED_PUNCH` event. All are audited.
