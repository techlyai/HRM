# 8. Security Architecture

| Area | Control |
|---|---|
| Authentication | bcrypt (cost 12); JWT in httpOnly, SameSite=Lax, Secure-in-production cookies; admin 10 h, employee link 45 min, password 8 h |
| Session revocation | `tokenVersion` on users/employees; admin record and permissions re-loaded on every request |
| Authorization | Global default-deny guard; `@Public`, `@AdminAccess(perm)`, `@SuperAdminOnly`, `@EmployeeAccess`; tenant always taken from the session |
| CSRF | Mutations require `X-HRM-Client: 1` (not sendable cross-site without CORS preflight); webhooks exempt and HMAC-verified |
| Rate limiting | Global throttler; tighter limits on login, link verify and link requests |
| Attendance links | 256-bit random tokens, only SHA-256 stored, single use (conditional update), expiry, 5-attempt lock, generic responses to avoid enumeration |
| Replay / races | Unique punch nonce; per-employee advisory transaction lock |
| PII | Aadhaar AES-256-GCM encrypted + last 4 + HMAC for duplicate detection; face templates encrypted; photos never uploaded |
| Files | Magic-byte type check, 10 MB limit, private storage, HMAC-signed 5-minute URLs (or S3 presigned) |
| Integrity | Postgres triggers forbid UPDATE/DELETE on `AttendanceEvent` and `AuditLog` |
| Audit | Every admin mutation recorded with actor, before/after and IP |
| Exports | CSV formula-injection neutralised |
| Headers | helmet on the API; X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy (geolocation/camera self) on the web |
| Secrets | `.env` only (git-ignored); config validated at boot. In production, missing WhatsApp/SMTP credentials mark messages FAILED (visible, alerted) instead of being silently logged |

## Known limitations
- Face liveness is a basic active challenge (turn left/right, blink) computed in the browser. It deters photos and replays but is **not certified presentation-attack detection**. The provider interface allows plugging in a certified service.
- GPS can be spoofed on rooted/jailbroken devices; the layered checks raise the cost but cannot make it impossible.
- Face challenges and tickets are held in process memory; run a single API instance or move them to Postgres/Redis before scaling out.
