# SkyVolt Solar EPC Platform

## Workflow Features & Technical Specifications

**Product:** SkyVolt (SolarEPC) — offline-first rooftop solar EPC workflow management system
**Deployment:** Kurnool, Andhra Pradesh — Project `PROJ-001`
**Scale:** ~9,361 beneficiary households
**Production:** https://solarapp.brihaspathi.com (PM2, port 6001)
**Document type:** Product specification and pitch reference
**Prepared from:** Live application codebase at `/opt/skyvolt-app`

---

# Part 1 — Executive Summary

## 1.1 The Problem

Large-scale, government-subsidized rooftop solar programs must coordinate thousands of household installations across many villages while meeting strict compliance and audit requirements. Field teams face recurring challenges:

- **Poor or no connectivity** at rural installation sites, blocking data capture.
- **Traceability gaps** — no reliable link between the material serial numbers dispatched and the panels actually installed at a specific household.
- **Fragmented approvals** — surveys, installations, and government inspections handled on paper or across disconnected tools.
- **Weak accountability** — no single audit trail of who did what and when.

## 1.2 The Solution

SkyVolt is a single, end-to-end digital platform that manages the complete rooftop solar EPC lifecycle:

> **Site Survey → Manager Approval → Warehouse Dispatch → Village Issue → Field Installation → Government Inspection → Final Approval**

It combines beneficiary onboarding, feasibility assessment, serialized inventory management, a guided installation wizard, and dual-approval inspections into one role-based system that works fully offline in the field and synchronizes automatically when back online.

## 1.3 Key Differentiators

| Capability | Benefit |
|------------|---------|
| Offline-first PWA | Field teams capture surveys and installations with zero connectivity; data syncs automatically later. |
| GPS-stamped photos | Every site photo is stamped with location and timestamp for tamper-evident evidence. |
| Serialized material tracking | Panel and inverter serial/barcode traced from warehouse inward all the way to the installed household. |
| Role-based access control (RBAC) | 11 roles with per-module Create/View/Edit/Delete permissions, editable by admins. |
| Complete audit trail | Every survey, installation, and inspection carries an activity log; a unified admin activity log is also maintained. |
| Dual-approval inspections | Manager approval plus government inspection before final sign-off. |
| Single source of truth | Beneficiary roster, inventory, and field progress unified per project. |

## 1.4 Module Overview

| Module | Purpose |
|--------|---------|
| Dashboard | Project KPIs and recent activity |
| Surveys | Beneficiary onboarding, site feasibility, document capture |
| Installations | Guided 7-step installation wizard with material and photo capture |
| Warehouse | Serialized inventory: inward, dispatch, village issue, returns, reallocation, ledger |
| Inspections | Manager and government dual approval |
| Assignments | Assign installers to surveys and inspectors to inspections |
| Projects | Project master and team assignments |
| Users | User administration and role management |
| Settings | Role permission matrix, workflow mode, activity log |
| Sync | Offline queue status and manual sync |

---

# Part 2 — End-to-End EPC Workflow

## 2.1 Lifecycle Overview

```
  Survey  ->  Manager   ->  Warehouse  ->  Village  ->  Field       ->  Government  ->  Final
  Created     Approval      Dispatch       Issue        Installation     Inspection      Approval
```

Each stage is gated: an installation cannot begin until the survey is approved and supervisor site-readiness is confirmed; an inspection is only created after an installation is completed; final approval requires both manager and government sign-off.

## 2.2 Survey Workflow

Surveyors, engineers, or supervisors capture a household site survey. The survey moves through a defined status lifecycle:

| Status | Meaning |
|--------|---------|
| `pending` | Submitted, awaiting manager decision (default on creation) |
| `approved` | Approved by manager/supervisor; eligible for installation |
| `rejected` | Rejected with remarks |
| `completed` | Marked complete |

**Transitions:**

- New survey submitted → `pending`
- Manager/supervisor approves → `approved` (sets approval date)
- Manager rejects (remarks required) → `rejected`
- Manual completion → `completed`

Approving or completing a survey records the approval date and writes an activity-log entry. Survey activity actions tracked: `submitted`, `status_changed`, `edited`, `installer_assigned`, `installation_created`, `inspection_submitted`.

**Required document uploads (10 keys):** Every survey requires the following photo/document uploads:

| Key | Label |
|-----|-------|
| `aadhaarCard` | Aadhaar card |
| `panCard` | PAN card |
| `bankProof` | Bank proof |
| `eBill` | E-bill |
| `beneficiaryPhoto` | Beneficiary photo |
| `siteLayout` | Site layout |
| `roofTerraceNorth` | Roof terrace (north) |
| `roofTerraceSouth` | Roof terrace (south) |
| `earthingAreaPic` | Earthing area |
| `inverterAreaPic` | Inverter area |

## 2.3 Survey Data Specification

**Beneficiary identity**

- Beneficiary name, service number (consumer number — used as the roster upsert key)
- Aadhaar number (12 digits), PAN number, mobile
- Contracted load

**DISCOM & system**

- DISCOM: `APSPDCL`, `APCPDCL`, `APEPDCL`
- Plant type: On Grid
- Building height, total roofs (`G`, `G+1`, `G+2`, `G+3`)
- Roof type: `RCC`, `Metal Shed`, `Cement Shed`, `Ground Mount`

**Site location**

- Circle, division, sub-division, section, mandal, village
- District, PIN code, state, city
- Latitude/longitude, electricity consumer number
- Connection type (Domestic/Other), phase (1/3), sanctioned load, average monthly bill

**Feasibility assessment (site details)**

- GPS coordinates, accuracy, capture timestamp
- Available roof area, shadow-free area, roof orientation, roof condition
- Roof ownership (Self/Joint/Rented), owner consent
- Shading objects and duration (Nil / <1 hr / 1–2 hrs / >2 hrs)
- Electrical feasibility: distance roof-to-meter, inverter space, existing earthing, earth-pit feasibility, cable routing
- Recommended system size (kW)
- **Overall feasibility: Feasible / Not Feasible** (with reason: Insufficient Space, Shading, Structural Issue, Consumer Not Willing)

**Bank details**

- Bank name, account number, IFSC, branch

## 2.4 Supervisor Readiness Gate

Before an installation can be created, a supervisor must confirm the site is ready for the engineer. This gate is satisfied when either:

- `supervisorCivilWorkStatus = completed` **and** `supervisorSiteConditionStatus = completed`, **or**
- `supervisorReadyForEngineer = true`

This is enforced server-side at installation creation (in pre-assigned workflow mode).

## 2.5 Installer Assignment — Two Modes

The platform supports two configurable installation workflow modes (project-level setting; default **self-service**):

| Mode | Behavior |
|------|----------|
| **Self-service** (default) | Installers browse and pick eligible surveys themselves; the Assignments module is hidden. Installers can claim a household on first installation creation. |
| **Pre-assigned** | Managers/supervisors assign installers to surveys in advance; the Assignments module is visible. District/location checks may apply. |

In self-service mode, installers are locked from editing installations that are already `completed` or `inspection_pending`.

## 2.6 Installation — 7-Step Wizard

Installations are captured through a guided wizard. Steps:

| # | Step | Content |
|---|------|---------|
| 1 | Visit | Link survey/consumer, engineer, site accessibility |
| 2 | Materials | Serialized/quantity materials, panel photos, BOM |
| 3 | Commissioning | Inverter/system commissioning data |
| 4 | Quality | Quality checks |
| 5 | Faults | Fault reporting |
| 6 | Photos | Installation site photo evidence (GPS-stamped) |
| 7 | Sign off | Beneficiary declaration and completion |

A **site-inaccessible fast-track** skips steps 2–6 and goes directly to sign-off. Drafts are stored offline and synced later.

## 2.7 Installation Status Transitions

| Status | Meaning |
|--------|---------|
| `pending` | Created, not yet started |
| `in_progress` | Installation started (records start time) |
| `completed` | Installation finished (records completion time) |
| `inspection_pending` | Submitted for inspection (creates an inspection record) |

**Transitions:**

- New → `pending`
- `pending` → `in_progress` (Start installation)
- `in_progress` → `completed` (Complete)
- `completed` → `inspection_pending` (Submit for inspection — creates the inspection if missing)
- Any non-pending → `pending` (Revert; clears timestamps)

## 2.8 Bill of Materials & Material Validation

The installation form uses a fixed BOM (16 preset materials). Each material is tracked by the appropriate method — serial set, single serial/barcode, length, or quantity.

| Material | Tracking | Default Qty |
|----------|----------|-------------|
| Solar PV Module | Panel serial set (4 slots) | 1 |
| Inverter | Serial or barcode | 1 |
| Mounting Structure | Quantity | 1 |
| Bolts Set | Quantity | 1 |
| DC Cable 4.0 Sqmm Black | Length (m) | 10 |
| DC Cable 4.0 Sqmm Red & Black | Length (m) | 10 |
| Earthing Wire 16 Sqmm Green | Length (m) | 25 |
| ACDB Box & DCDB Box | Quantity | 1 |
| MC4 Connectors Pack | Quantity | 1 |
| 45x45 PVC Channel | Quantity | 1 |
| PVC Pipe | Quantity | 8 |
| 1-inch Flexible Pipe | Quantity | 1 |
| AC Cable Red | Length (m) | 3 |
| AC Cable Red & Black | Length (m) | 3 |
| Earthing Kit | Quantity | 1 |
| Conduit Kit | Quantity | 1 |

**Validation rules:**

- Serials and barcodes must be unique across all material lines (no duplicates).
- Cables and earthing wire are validated by length in meters (not serial).
- Kit items are validated by quantity count.
- Solar PV modules require a set of panel serials/barcodes; inverter accepts serial **or** barcode.
- Human-readable errors are surfaced per invalid line.

## 2.9 Warehouse / Inventory Flow

Serialized materials move through the supply chain and are traced to each household:

```
  State/DC Warehouse -> Dispatch (DC) -> Village Issue -> Household Allocation -> Installation (consume)
                                                        -> Returns / Supplier RMA
                                                        -> Reallocation (household to household)
```

**Warehouse flow steps (server-enforced):**

1. **Inward (GRN):** receive stock with serial capture.
2. **Dispatch (DC):** move stock between warehouses (status `dispatched`).
3. **House allocation:** allocate materials to a household (status `allocated`).
4. **Installation complete:** mark matching deliveries `installed` and complete the installation.

**Warehouse status enums:**

| Entity | Statuses |
|--------|----------|
| Material Dispatch | `draft`, `dispatched`, `received` |
| Material Receipt | `received_full`, `partial`, `shortage` |
| House Material Delivery | `allocated`, `delivered`, `returned`, `reassigned`, `installed` |
| Supplier Material Return | `draft`, `sent_to_supplier`, `credited`, `closed` |

**Warehouse sub-modules:** Inward, Dispatch, Returns, Supplier Returns, Village Issue, Allotments, Reallocation (with allocation requests), Materials master, Stock Ledger, Stock Report, Maintenance (O&M spares).

**Validation:** serial uniqueness, barcode coverage, per-warehouse availability, dispatch must reference inward stock, field returns only for serials outstanding in the field.

## 2.10 Inspection Workflow

An inspection is created automatically when an installation moves to `inspection_pending`. It requires dual approval.

| Status | Meaning |
|--------|---------|
| `pending` | Created, awaiting review |
| `approved` | Government inspection approved |
| `rejected` | Rejected |
| `reopened` | Sent back after rejection |

**Transitions:**

- Created → `pending` (manager approval defaults to not approved)
- Manager approves/rejects → updates manager-approval record
- Government approves → `approved`
- Government rejects → `reopened`

Inspectors (government role) are assigned from the inspection detail page.

---

# Part 3 — Roles, Permissions & Operations

## 3.1 Roles

The system defines 11 roles. Six are actively surfaced in the settings UI; the remainder are retained for compatibility and future warehouse-hierarchy workflows.

| Role (key) | Label | Primary responsibility |
|------------|-------|------------------------|
| `admin` | Superadmin | Full access to all modules and settings |
| `manager` | Manager | Projects, surveys, installations, inspections, assignments; approvals |
| `store_manager` | Store Manager | Warehouse inventory operations |
| `supervisor` | Supervisor | Survey edits, warehouse ops, installation edits, staff assignment |
| `engineer` | Engineer | Survey edits, installation create/edit, staff assignment |
| `installer` | Installer | Installation create/edit (scoped), warehouse view |
| `surveyor` | Surveyor (legacy) | Create/view surveys |
| `government` | Government (legacy) | Inspections view/edit |
| `state_store_officer` | State Store Officer (hidden) | Warehouse |
| `district_store_incharge` | District Store Incharge (hidden) | Warehouse |
| `village_supervisor` | Village Supervisor (hidden) | Survey view, warehouse view, assign staff |

## 3.2 Role × Module Permission Matrix

Based on the static default permission set. Admins may extend permissions per role via the Settings → Roles matrix (persisted to the database). Legend: C = Create, V = View, E = Edit; blank = no default access.

| Module | Admin | Manager | Store Mgr | Supervisor | Engineer | Installer |
|--------|:-----:|:-------:|:---------:|:----------:|:--------:|:---------:|
| Dashboard | V | V | V | V | V | V |
| Surveys | C V E | C V E | V | V E | V E | V |
| Installations | C V E | C V E | V | V E | C V E | C V E |
| Warehouse | C V E | V | C V E | C V E | — | V |
| Inspections | C V E | V E | — | — | — | — |
| Projects | C V E | C V E | — | — | — | — |
| Users | C V E | — | — | — | — | — |
| Settings | C V E | — | — | — | — | — |

Additional legacy capability flags exist (e.g. `assign_staff`, `approve_surveys`, `approve_installations`, `perform_inspections`) and are granted to the relevant roles. Admin always receives the full permission set.

## 3.3 Assignments Hub

The Assignments module (visible in pre-assigned mode) centralizes:

- **Survey → Installer:** bulk-assign installers to surveys via a searchable picker.
- **Inspection → Inspector:** assign government inspectors.
- **Project team:** assign managers and surveyors to projects.

## 3.4 Dashboard & KPI Definitions

**Dashboard KPIs** (scoped to the active project):

- Total surveys, pending surveys
- Feasible vs not-feasible split (from `overallFeasibility`)
- Active installations (`pending`, `in_progress`, `inspection_pending`)
- Completed this month
- Recent surveys, installations, and pending inspections

**Installation KPIs:** counts by status (`pending`, `in_progress`, `completed`, `inspection_pending`, total), scoped per installer by workflow mode.

**Survey assignment KPIs** (admin/manager): total households, unassigned, assigned, installation started, installation completed, pending work.

**Installer portfolio KPIs** (self-service): assigned households, households completed, households pending work.

## 3.5 Activity Logging & Audit

- Each survey, installation, and inspection carries an inline activity array.
- A unified `activity_logs` table records system-wide actions.
- Admins/managers can search the activity log from Settings → Activity Log.

---

# Part 4 — Technical Specifications

## 4.1 System Architecture

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16, React 19 |
| Backend | Supabase (Auth, Postgres, Storage) |
| Offline | IndexedDB outbox + sync engine |
| PWA | `@ducanh2912/next-pwa` (installable, offline fallback) |
| Runtime | Node.js ≥ 20.9 |
| Process manager | PM2 (`skyvolt-app`, port 6001) |

## 4.2 Data Model — Core Entities

```
  projects
     |-- surveys ---- installations ---- inspections
     |       |             |                  |
   profiles (users): submitter, installer, engineer, inspector

  warehouses -- material_inward
             -- material_dispatch -- material_receipt
             -- material_issue_village -- house_material_delivery -- (installed_ref -> installations)
             -- village_allotments
             -- material_returns
```

Primary lifecycle chain: **Survey → Installation → Inspection**. Surveys carry a denormalized latest-installation reference for assignment views. Household material deliveries link inventory serials to households and, on installation, to the installation record.

## 4.3 Status Enums Reference

| Domain | Values |
|--------|--------|
| `app_role` | admin, manager, store_manager, supervisor, engineer, installer, surveyor, government, state_store_officer, district_store_incharge, village_supervisor |
| `user_status` | active, inactive |
| `survey_status` | pending, approved, rejected, completed |
| `installation_status` | pending, in_progress, completed, inspection_pending |
| `inspection_status` | pending, approved, rejected, reopened |
| DISCOM | APSPDCL, APCPDCL, APEPDCL |
| Roof types | RCC, Metal Shed, Cement Shed, Ground Mount |

## 4.4 API Surface

REST endpoints under `app/api/` (service-role backed after bearer-token authorization):

| Area | Endpoints |
|------|-----------|
| Surveys | create, update, finalize, status, installer, list, next-id, upload-file, delete, sync-chunk, assignment-kpi |
| Installations | create, update, finalize, list, next-id, upload-file, kpi, sync-chunk |
| Warehouse | flow (step-based: inward, dispatch, house_allocation, installation_complete) |
| Profile | GET, PATCH (self-service fields) |
| Settings | workflow-mode (GET), project (GET/PATCH) |
| Activity logs | list (admin/manager) |

Inspections and most warehouse CRUD are handled via the Supabase client rather than dedicated REST routes.

## 4.5 Offline Sync Specification

- **Outbox:** IndexedDB queue for survey/installation mutations and photo blobs.
- **Per-photo upload:** each photo is uploaded individually (resilient on weak mobile data), then a finalize call submits metadata.
- **Compression:** images compressed to roughly 100 KB JPEG before upload.
- **Retries:** up to 5 attempts per item.
- **Auto-sync:** queue drains automatically when connectivity returns; a header badge shows pending count.
- **Sync endpoints:** `surveys/sync-chunk` and `installations/sync-chunk`.

## 4.6 Authentication & Authorization

- **Login:** Supabase email/password (GoTrue); email normalized, friendly error mapping.
- **Session:** middleware validates the Supabase session cookie; unauthenticated users are redirected to `/`. Offline fallback allows a cached user when the network is down but a cookie exists.
- **API authorization:** `Authorization: Bearer <JWT>` verified against `profiles` by `auth_user_id`; tokens proactively refreshed before API calls.
- **Idle timeout:** configurable client idle sign-out (default ~11 hours).
- **RBAC:** static defaults merged with a database-backed `role_permissions` map (cached briefly server-side); route/sidebar gating from the route-permission map.

## 4.7 File Upload Requirements

- **Storage:** public `solar_bucket`.
- **Survey uploads:** the 10 required keys listed in section 2.2.
- **Installation uploads:** overall photos, per-material photos, panel serial slots, and beneficiary signature.
- **Flow:** reserve an ID → upload each file → finalize with metadata.
- **Authorization:** upload routes require the module's create or edit permission.

## 4.8 Validation Rules (Summary)

- **Surveys:** Aadhaar 12 digits, PAN format, DISCOM enum, required site location (district, PIN), bank details, 10 required uploads.
- **Installations:** customer name and address minimums, wizard fields (checklist, commissioning, quality, faults, signature), BOM material validation.
- **Inventory:** serial uniqueness, barcode coverage, per-warehouse availability, dispatch-references-inward, field-return-outstanding.

---

# Part 5 — Deployment & Data Operations

## 5.1 Environment Variables

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | Public API URL (browser + middleware) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only admin operations |
| `SUPABASE_URL` | Optional internal URL for service-role speed |
| `NEXT_PUBLIC_IDLE_SESSION_MS` | Client idle sign-out |
| `ACTIVE_PROJECT_ID` | Active project (default `PROJ-001`) |

## 5.2 Production Deployment

- Managed by **PM2** as `skyvolt-app` on **port 6001**, fronted by nginx.
- Built with a dedicated dist directory for live deploys.
- PWA disabled in the PM2 production profile via `DISABLE_PWA=1`.

## 5.3 CSV Roster Import (Non-Destructive)

Beneficiary rosters are synced from CSV using `service_no` (Consumer Number) as the upsert key.

**Guarantees:**

- Never deletes data from surveys or installations.
- Never mutates installations during survey import.
- Uses `ACTIVE_PROJECT_ID` by default.
- Maps all source statuses to `pending`.

**Process:** dry-run first (review inserts/updates/skipped and the installation safety check), then apply, then post-check that installations are unchanged and there are no write errors.

## 5.4 Known Gaps & Roadmap Notes

- The in-app Help/FAQ page currently references only 5 roles; the platform now supports 11 roles including the warehouse hierarchy. (Help page content is due for an update.)
- Manager-approval action for inspections exists in the data layer but is not yet exposed in the inspection UI (government approval/rejection is exposed).
- The active project ID (`PROJ-001`) is assumed in many paths; full multi-project support would require broader changes.
- RBAC is hybrid (static defaults plus DB overrides); admin always receives the full permission set.

---

# Appendix

## A. Application Routes (59 pages)

**Core:** `/dashboard`, `/surveys`, `/surveys/new`, `/surveys/[id]`, `/surveys/[id]/edit`, `/installations`, `/installations/new`, `/installations/[id]`, `/installations/[id]/edit`, `/inspections`, `/inspections/[id]`, `/inspections/[id]/edit`

**Assignments:** `/assignments`, `/assignments/survey-installers`

**Projects:** `/projects`, `/projects/new`, `/projects/[id]/edit`

**Users:** `/users`, `/users/new`, `/users/[id]`, `/users/[id]/edit`

**Settings:** `/settings`, `/settings/roles`, `/settings/activity-log`, `/roles`

**Utility:** `/`, `/signup`, `/logout`, `/profile`, `/help`, `/sync`, `/~offline`

## B. Warehouse Sub-Module Routes

`/warehouse`, `/warehouse/inward` (+ new/[id]/edit), `/warehouse/dispatch` (+ new/[id]/edit), `/warehouse/returns` (+ new/[id]/edit), `/warehouse/supplier-returns` (+ new), `/warehouse/villages` (+ new), `/warehouse/allotments` (+ new), `/warehouse/reallocation` (+ allocations/[id]/edit), `/warehouse/materials`, `/warehouse/stock-ledger`, `/warehouse/stock-report`, `/warehouse/maintenance`

## C. Related Internal Documentation

- Supabase integration plan — `docs/SUPABASE_FRONTEND_BACKEND_PLAN.md`
- Self-hosted quickstart — `docs/SELFHOSTED_QUICKSTART.md`
- Seed users & Kurnool — `docs/SEED_USERS_AND_KURNOOL.md`
- CSV import mapping — `docs/IMPORT_LIST_DATA.md`
- Deployment & ports — `docs/DEPLOY_PORTS.md`
- Database migrations & storage — `db/README.md`

## D. Using This Document as a Slideshow

Each top-level part and numbered section is structured to map cleanly to presentation slides:

- **Opening slides:** Part 1 (Problem, Solution, Differentiators, Module Overview).
- **Workflow slides:** Part 2 sections, one per workflow stage.
- **Roles & KPIs slides:** Part 3.
- **Technical appendix slides:** Parts 4–5 (optional, for technical audiences).

To present, copy section headings and bullets into PowerPoint or Google Slides, or import this document and apply a slide template.
