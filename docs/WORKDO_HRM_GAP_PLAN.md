# WorkDo HRM SaaS reference and gap plan

Reference: https://workdo.io/documents/user-manual-hrm-saas/
Authenticated demo inspection is not verified. This plan is based on the public manual and repository component inspection, not a full backend audit.

## Verified repository observations
- MobilityModule.tsx initializes promotion history from mockPromotions. Replace mock records with tenant-scoped persistent records; verify all other mock surfaces.
- SuperAdminDashboard.tsx already includes asset and asset category CRUD configuration, including category depreciation rate. Extend existing functionality rather than duplicate it.
- Existing OrgChartModule, TrainingManagement, ReviewsModule, AuditLogsModule and People Operations surfaces must be assessed before adding overlapping features.

## Implementation sequence
1. Lifecycle: awards, promotions, transfers, warnings, resignations, terminations and business travel. Record effective dates, approval history, supporting documents; apply approved changes once and audit them.
2. Confidential complaints: restricted case handlers, investigation, deadlines, resolution and follow-up; keep anonymous reporter identity out of unauthorized responses.
3. Contracts and documents: templates, renewal and expiry notifications, employee acknowledgment records by document version.
4. Assets: maintenance schedule, warranty reminders, depreciation reports, assignments and returns.
5. Talent: review cycles, goals, indicators, training assessments and certificates.
6. Administration: calendar, media library, login history and granular permission matrix.
7. UX: grouped expandable navigation, KPI summaries, filters, pagination and accessible responsive detail pages.

## Release gates
For every module add or extend server-side authorization, tenant-scoped persistence, input validation, audit trail, loading/error/empty states, and role-specific tests. Managers see only authorized teams; employees see their own permitted records. Test cross-tenant denial and approval idempotency. Preserve existing subscription, Paystack, licensing and renewal behavior. Do not import proprietary code or demo records. Verify current feature coverage before declaring modules missing. No production migration or deployment is authorized by this planning document.
