# Skyvolts offline-first patch

Build-verified (`npm run build` succeeds).

## Apply to `/opt/skyvolt-app`

The app directory is owned by `root`. Fix permissions once, then apply:

```bash
sudo chown -R "$(whoami):$(whoami)" /opt/skyvolt-app
/home/seerpk5bbSQR/skyvolt-offline-patch/apply-offline-patch.sh /opt/skyvolt-app
cd /opt/skyvolt-app && npm run build
```

## What this adds

- IndexedDB outbox for surveys + installations (photos included)
- Per-photo upload API (works on weak mobile data)
- Auto-sync when back online + header "pending" badge
- PWA install hints (Android + iOS)
# skyvolts-solar-epc-kurnool-pwa

## Survey CSV sync runbook (non-destructive)

Use `scripts/sync-surveys-from-csv.mjs` to sync roster data into `surveys` using
`service_no` (`Consumer Number` in CSV) as the upsert key.

### Important guarantees

- Never deletes data from `surveys` or `installations`
- Never mutates `installations`
- Uses `ACTIVE_PROJECT_ID` by default (or `--project-id`)
- Maps all source statuses to app status `pending`

### Required env

- `NEXT_PUBLIC_SUPABASE_URL` or `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ACTIVE_PROJECT_ID` (unless `--project-id` is passed)

### Step 1: dry-run (recommended first)

```bash
cd /opt/skyvolt-app
node scripts/sync-surveys-from-csv.mjs --dry-run --url "https://docs.google.com/spreadsheets/d/e/2PACX-1vRZcHRKQxRjj6roFbugV8HA0_EF5PpAwmnxHPDX9_T8N7ne9TwcSfNMDJY9iouvNKOn21uFE4lhD_dU/pub?output=csv"
```

Review JSON output fields:

- `plan.inserts`, `plan.updates`, `plan.skipped`
- `missingFields`
- `sourceDuplicateServiceCount`
- `installationSafetyCheck` (before/after should match)

### Step 2: apply sync

```bash
cd /opt/skyvolt-app
node scripts/sync-surveys-from-csv.mjs --apply --url "https://docs.google.com/spreadsheets/d/e/2PACX-1vRZcHRKQxRjj6roFbugV8HA0_EF5PpAwmnxHPDX9_T8N7ne9TwcSfNMDJY9iouvNKOn21uFE4lhD_dU/pub?output=csv"
```

### Step 3: post-check

Confirm in the JSON report:

- `applied.inserts` / `applied.updates` are expected
- `installationSafetyCheck.unchanged` is `true`
- `applied.writeErrors` is `0`
