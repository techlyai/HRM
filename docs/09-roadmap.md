# 9. Roadmap

## Delivered (v1)
One-time company setup · RBAC · onboarding with OCR and documents · WhatsApp links and reminders · GPS geofence with confidence scoring · optional face verification · configurable modules and approvals · leave/permission/missed punch · dashboard · 11 reports with Excel/PDF/CSV/print · delivery log · audit log · light/dark UI.

## Next
1. **Product name and branding** — set in `apps/web/src/lib/brand.ts` and the default templates once the name is chosen.
2. **Scale-out readiness** — move face challenges/tickets to Postgres; separate worker process.
3. **Certified liveness provider** (e.g. AWS Rekognition Face Liveness) behind the existing provider interface.
4. **Payroll export** (monthly attendance → CSV for common payroll tools).
5. **Shift rosters** — rotating shifts and per-day assignments.
6. **Regularisation rules** — auto-flag repeated late arrivals, LOP calculation.
7. **Native wrapper / PWA install** with background location prompts.
8. **SSO for admins** (Google Workspace / Microsoft Entra).
9. **Multiple companies** (self-registration and billing), if needed later; data is already scoped per company.
