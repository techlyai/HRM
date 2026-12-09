# 1. Software Requirements Specification (SRS)

## 1.1 Purpose
A single-company HRMS focused on **verified attendance**. The company and its MD account are created once, on first run; there is no public sign-up. Employees mark attendance from a one-time WhatsApp link (or a password login) using GPS geofencing with layered fraud checks and optional face verification. Admins manage onboarding, requests, reports and policy.

## 1.2 Actors
| Actor | Description |
|---|---|
| MD | Creates the company in first-run setup and becomes **Super Admin**. Holds every permission and is the only role that can manage admins, office locations, policies and the audit log. |
| Manager / Admin | Created by the Super Admin with an explicit list of granular permissions. |
| Employee | Uses the mobile portal: **IN / OUT / VIEW**. |
| System | Reminder scheduler, outbound message worker, retention purge. |

## 1.3 Functional requirements
| ID | Requirement | Status |
|---|---|---|
| FR-1 | One-time company setup creating the company and the MD (Super Admin); refused once done. A default shift and leave types (CL, SL, EL, LOP) are created | Done |
| FR-2 | Data scoping: every query is scoped by the company id from the session (defence in depth) | Done |
| FR-3 | Super Admin creates admins and grants/revokes granular permissions; revocation is immediate | Done |
| FR-4 | Employee onboarding with Aadhaar name/number (Verhoeff-validated, encrypted), contact, department, designation, shift, office, manager | Done |
| FR-5 | Unique employee codes, generated atomically, **never reused** (employees are never hard-deleted) | Done |
| FR-6 | Document upload (PDF/JPG/PNG, 10 MB, magic-byte checked), private storage, signed short-lived download links | Done |
| FR-7 | Optional browser OCR to prefill Aadhaar details (admin confirms every field) | Done |
| FR-8 | WhatsApp attendance link sent N minutes (default 5) before shift start; skipped on holidays, weekly offs, approved leave | Done |
| FR-9 | One-time link + employee code verification; expiry, single use, lock after 5 wrong codes; employee can request a new link | Done |
| FR-10 | IN/OUT punch with GPS geofence. Outside the fence the exact message is shown: *"You are outside your assigned office location. Please reach your office location to mark attendance."* | Done |
| FR-11 | Layered verification and confidence score (accuracy, stale fix, near-boundary, impossible travel, repeated identical reading, new device, office IP, face) | Done |
| FR-12 | Every attempt (accepted or rejected) is stored; history is append-only; corrections are new rows; voids cancel without deleting | Done |
| FR-13 | Optional face verification with consent, active liveness challenge, encrypted template, retention and withdrawal | Done (basic liveness, see limitations) |
| FR-14 | Configurable employee modules (on/off), request fields (reason label/required), up to 10 custom fields, limits, multi-step approval workflow | Done |
| FR-15 | Leave (with balances, half-day), Permission, Missed Punch requests; approval with no self-approval; approved missed punch is inserted into the ledger | Done |
| FR-16 | Notifications: WhatsApp (Cloud API templates), email (SMTP), in-app; queue with retries; failures are visible and alert the Super Admin | Done |
| FR-17 | Dashboard: totals, present/absent/late, checked in/out, pending requests, department/location breakdowns, 7-day trend, live punches | Done |
| FR-18 | Reports (daily, weekly, monthly, employee, department, location, late, hours, leave, permission, missed punch) with Excel, PDF, CSV and print | Done |
| FR-19 | Audit log of every admin action, append-only at the database level | Done |

## 1.4 Non-functional requirements
- **Security**: httpOnly SameSite cookies, CSRF header, default-deny guard, rate limiting, bcrypt, AES-256-GCM for PII, HMAC-signed file URLs. See `08-security-architecture.md`.
- **Integrity**: no dummy data; attendance and audit tables reject UPDATE/DELETE via Postgres triggers; idempotent punches (nonce) and per-employee advisory locks.
- **Reliability**: outbound messages never fail silently (retry with backoff, FAILED state, admin alert, manual retry).
- **Usability**: mobile-first portal with three large actions; responsive admin; light/dark themes; print styles.
- **Time zones**: the company has an IANA timezone; work dates and shifts (including overnight) are computed in it.
