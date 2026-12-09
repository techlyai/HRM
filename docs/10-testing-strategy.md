# 10. Testing Strategy

## Layers
| Layer | Tooling | What it covers |
|---|---|---|
| Unit | Jest | Geofence and risk scoring (`verification.ts`), liveness and template matching, reminder windows, Verhoeff, phone normalisation, settings merge, CSV injection |
| Integration | Jest + Supertest against a real Postgres (`hrm_test`) | One-time company setup (including concurrent attempts), data isolation, RBAC and immediate revocation, CSRF, employee code allocation under concurrency, link lifecycle (wrong code, reuse, lock), punches inside/outside the fence, replay protection, append-only triggers, corrections and voids, approval workflow (multi-step, no self-approval, missed punch insertion), message retry/backoff/failure alerts, reports and exports, face enrol/verify |
| End-to-end smoke | Playwright (headless Edge) | Admin sign-in and every admin page; mobile portal sign-in; OUT punch with mocked geolocation; leave request submitted in the portal and approved in the admin; no console errors |

## Running
```bash
npm run db:up        # Postgres + Mailpit
npm test             # 75 tests: unit + integration (uses hrm_test)
```
Tests run with `--runInBand` (shared database, low memory). Integration tests truncate tables between suites and disable the background worker.

## Principles
- No mocks of the database: integrity rules live in Postgres, so tests exercise Postgres.
- Every bug fixed gets a regression test.
- Exact user-facing strings that the specification mandates (the geofence message) are asserted verbatim.
