# 4. API Documentation

Base path `/api`. JSON in and out. Mutating requests must send `X-HRM-Client: 1` (CSRF guard). Auth is by httpOnly cookie: `hrm_admin` (admins) or `hrm_emp` (employees). Errors: `{ statusCode, message }`.

## Public
| Method | Path | Body / notes |
|---|---|---|
| GET | `/public/health` | liveness |
| GET | `/public/tenant/:slug` | company name for branding |
| GET | `/public/setup` | `{configured, company: {name, slug} \| null}` |
| POST | `/public/setup` | first run only: `{companyName, timezone, employeeCodePrefix, adminName, email, password}` → MD cookie. 409 once the company exists |
| POST | `/public/login` | `{email, password}` → admin cookie |
| POST | `/public/attend/verify` | `{slug, token, employeeCode}` → employee cookie (45 min). 401 `reason`: invalid, expired, used, locked, wrong_code |
| POST | `/public/attend/request-link` | `{slug, employeeCode}` — always generic response; rate-limited |
| POST | `/public/portal/login` | `{slug, employeeCode, password}` → employee cookie (8 h) |
| GET | `/public/files?...` | HMAC-signed, 5-minute document download |
| GET/POST | `/public/webhooks/whatsapp` | Meta verification + signed status callbacks |

## Admin (permission in brackets; Super Admin has all)
| Method | Path | |
|---|---|---|
| GET | `/admin/me` · POST `/admin/logout` · POST `/admin/me/password` | session |
| GET | `/admin/dashboard` [dashboard.view] | totals, breakdowns, trend, recent |
| GET/POST/PATCH | `/admin/employees`, `/admin/employees/:id` [employees.view/create/edit] | list is paginated `{total,page,pageSize,rows}` |
| POST | `/admin/employees/:id/reset-portal-password` [employees.edit] | returns temporary password once |
| POST | `/admin/employees/:id/send-attendance-link` [attendance.view] | |
| POST/GET | `/admin/employees/:id/documents`, `/documents/:docId/url` [employees.documents] | multipart upload; signed URL |
| GET | `/admin/attendance/register?date=` · `/admin/attendance/events?date=` [attendance.view] | |
| POST | `/admin/attendance/corrections` · `/admin/attendance/events/:id/void` [attendance.correct] | append-only |
| GET | `/admin/requests?type=&status=&mine=1` [requests.view] | |
| POST | `/admin/requests/:id/decision` [requests.*.approve] | `{action: APPROVE|REJECT, note?}` |
| GET | `/admin/reports/:type?format=json|csv|xlsx|pdf` [reports.view; export needs reports.export] | types: daily, weekly, monthly, employee, department, location, late, hours, leave, permission, missed-punch. Employee-section exports (PDF with header, filters, summary and page numbers): `employee-details` (`status`), `attendance` and `attendance-detailed` (`date`, `month` or `from`+`to`; checked-in rows carry branch, time and GPS, not-checked-in rows carry the reason). All accept `officeLocationId` and `departmentId` |
| GET | `/admin/org/reference` | departments, designations, locations, shifts, leave types |
| POST/PATCH/DELETE | `/admin/org/{departments,designations,shifts,holidays,leave-types}` [org.manage] | |
| POST/PATCH | `/admin/org/locations` [Super Admin] | geofences |
| GET/POST/PUT/PATCH | `/admin/admins`, `/admin/admins/:id/permissions`, `/admin/admins/:id/reset-password` [Super Admin] | |
| GET/PUT | `/admin/settings` [Super Admin to write] | policies, modules, geofence, WhatsApp, face |
| GET/PUT/DELETE | `/admin/templates` [Super Admin] | message templates |
| GET/POST | `/admin/messages`, `/admin/messages/:id/retry` [notifications.view] | delivery log |
| GET | `/admin/audit` [Super Admin] | |
| GET/POST | `/admin/face/logs`, `/admin/face/:employeeId/delete` [face.manage] | |

## Employee portal
| Method | Path | |
|---|---|---|
| GET | `/portal/me` | profile, enabled modules and fields, face flags |
| GET | `/portal/attendance/today` | `canPunchIn`, `canPunchOut`, times |
| POST | `/portal/attendance/punch` | `{type, latitude, longitude, accuracy, positionTimestamp, deviceId, nonce(uuid), faceTicket?}` → `{accepted, reason, confidence, flags, distanceMeters, ...}` |
| GET | `/portal/attendance/history` · `/portal/attendance/monthly?month=` · `/portal/holidays?year=` | module-gated |
| GET/POST | `/portal/requests/{leave|permission|missed-punch|week-off}` · POST `/portal/requests/:id/cancel` · GET `/portal/leave/balances` | |
| POST | `/portal/face/challenge` · `/portal/face/enroll` · `/portal/face/verify` · `/portal/face/withdraw` | descriptors only |
| GET/POST | `/portal/notifications`, `/portal/notifications/read` | |
| POST | `/portal/password` · `/portal/logout` | |
