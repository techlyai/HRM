# 6. Role–Permission Matrix

Super Admin (MD) implicitly has every permission. Admins have only what is granted. Changes apply on the next request (sessions are re-checked against the database).

| Capability | Permission key | Super Admin | Admin (if granted) | Employee |
|---|---|:-:|:-:|:-:|
| View dashboard | `dashboard.view` | ✓ | ✓ | |
| View employees | `employees.view` | ✓ | ✓ | own profile |
| Onboard employees | `employees.create` | ✓ | ✓ | |
| Edit / deactivate employees, reset portal password | `employees.edit` | ✓ | ✓ | |
| Upload / download documents | `employees.documents` | ✓ | ✓ | |
| View attendance, send links | `attendance.view` | ✓ | ✓ | own |
| Add corrections, void punches | `attendance.correct` | ✓ | ✓ | |
| View requests | `requests.view` | ✓ | ✓ | own |
| Approve leave | `requests.leave.approve` | ✓ | ✓ | |
| Approve permission | `requests.permission.approve` | ✓ | ✓ | |
| Approve missed punch | `requests.missed_punch.approve` | ✓ | ✓ | |
| Approve week off | `requests.week_off.approve` | ✓ | ✓ | |
| View reports | `reports.view` | ✓ | ✓ | |
| Export reports | `reports.export` | ✓ | ✓ | |
| Manage departments, shifts, holidays, leave types | `org.manage` | ✓ | ✓ | |
| View delivery log, retry messages | `notifications.view` | ✓ | ✓ | |
| Face logs / delete templates | `face.manage` | ✓ | ✓ | withdraw own |
| Office locations (geofences) | — | ✓ | | |
| Admins & permissions | — | ✓ | | |
| Policies, modules, templates | — | ✓ | | |
| Audit log | — | ✓ | | |

Approval rules: nobody can approve their own request; a `REPORTING_MANAGER` step is satisfied by the admin linked to the employee's manager record, or by any approver when no manager is set.
