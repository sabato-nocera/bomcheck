# bomcheck

bomcheck is a web app for checking Bills of Materials, built for a Master's course on Embedded Systems. Students sign in and upload a CycloneDX 1.7 JSON BOM. bomcheck validates the file against the official CycloneDX 1.7 JSON schema. It then checks the 17 data fields of the [CISA 2026 Minimum Elements for an SBOM](https://www.cisa.gov/) for every component (software, hardware and AI) and shows the result. Every upload is recorded so the instructor can follow each group over time.

The rules are described in [docs/rules.md](docs/rules.md).

## How it works

```mermaid
flowchart LR
  S[Student browser<br/>GitHub Pages app] -- check in a Web Worker,<br/>gzip, upload --> SB[(Supabase EU<br/>Postgres + Storage)]
  SB -- repository_dispatch --> GA[GitHub Actions<br/>official re-check]
  GA -- result, summary, diff --> SB
  A[Instructor browser] -- dashboard, exports --> SB
```

- **Web app** (`app/`): a static React page published on GitHub Pages. It runs the checker in the browser (so large files do not freeze the page), shows the result at once, then compresses the file and stores it.
- **Checker** (`packages/checker/`): one TypeScript library used by both the browser and the server. It covers the schema, the CISA 2026 fields, field states and scores.
- **Supabase** (free plan, Frankfurt region): accounts, groups, uploads and interaction events in Postgres, protected by row-level security. Files are kept in Storage. The Edge Function `admin-users` imports the roster and resets passwords.
- **GitHub Actions**: `verify` re-checks every upload with the same checker and stores the official result together with the comparison against the group's previous upload. It is triggered by the database right after each upload and also runs every hour as a fallback. `keepalive` pings the database daily. `deploy-app` and `deploy-supabase` handle deployment, and `test` runs the tests.

## One-time setup

### 1. Supabase project

1. Open **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. Accounts are created only by importing the roster.
2. Collect these values:
   - the **project ref** (the id in the dashboard URL, `supabase.com/dashboard/project/<ref>`)
   - the **Project URL** (`https://<ref>.supabase.co`)
   - the **publishable key** (`sb_publishable_…`) and a **secret key** (`sb_secret_…`), both under **Project Settings → API Keys**
   - the **database password** (if you lost it, reset it under **Project Settings → Database**)
3. Create a **personal access token** at <https://supabase.com/dashboard/account/tokens>.

### 2. GitHub token for the verification trigger

Create a **fine-grained personal access token** under **Settings → Developer settings → Personal access tokens → Fine-grained tokens**:

- Repository access: only `sabato-nocera/bomcheck`
- Repository permissions: **Contents: Read and write** (needed to send `repository_dispatch` events)

When it expires, official checks still run by the hourly schedule. Renew the token and run `deploy-supabase` again to restore immediate checks.

### 3. Repository secrets

Add these under **Settings → Secrets and variables → Actions → New repository secret**. Never paste them anywhere else.

| Secret | Value |
|---|---|
| `SUPABASE_PROJECT_REF` | project ref |
| `SUPABASE_ACCESS_TOKEN` | Supabase personal access token |
| `SUPABASE_DB_PASSWORD` | database password |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` |
| `ADMIN_EMAIL` | your email address (the first administrator) |
| `ADMIN_PASSWORD` | your password for bomcheck, at least 8 characters |
| `ADMIN_NAME` | your name as shown in the app |
| `DISPATCH_TOKEN` | the GitHub fine-grained token from step 2 |

### 4. GitHub Pages

Open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.

### 5. Deploy

1. **Actions → deploy-supabase → Run workflow**. This creates the tables, policies and storage buckets, deploys the Edge Function, creates your administrator account and stores the dispatch token in Supabase Vault.
2. **Actions → deploy-app → Run workflow**. This builds and publishes the app at `https://sabato-nocera.github.io/bomcheck/`.
3. Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Then go to **Accounts → Import roster** and paste or upload a CSV with a header row: `full_name` (or `nome` + `cognome`), `email`, `student_id` (or `matricola`), and an optional `role` column. Commas and semicolons both work.

Students sign in with their email and their student ID as the password, and must choose a new password straight away. They then create a group, or join one with its code, and upload.

Both workflows run again by themselves when their files change on `main`.

## Running the course

- **Roles**: `student`, `viewer` (staff, read-only) and `admin`. Change a role under **Accounts**.
- **Groups**: students create or join groups, one group at a time. Under **Groups**, the admin can rename groups, lock membership and move students between groups even when a group is locked. The full membership history is kept.
- **Passwords**: **Accounts → Reset password** sets a password back to the student ID and forces a change at the next sign-in.
- **Backups**: the free plan keeps no backups. **Export** downloads a ZIP containing every table as CSV (long format, ready for R or Python), the same rows as JSON, and optionally every submitted file and official result. Export regularly and keep the ZIPs.
- **Keep-alive**: free projects pause after a week without activity, so `keepalive` pings the database every day. GitHub disables scheduled workflows in public repositories after 60 days without activity in the repository. If that happens, re-enable `keepalive` and `verify` in the Actions tab, or push a commit.
- **Limits** (free plan): 500 MB of database, 1 GB of file storage and 5 GB of egress per month. Uploads may be up to 100 MB of JSON (at most 50 MB once compressed).

## What is recorded

- **Uploads**: the file (compressed), uploader, group, time, IP address, browser, session, the required note, the browser result, the official result, and the comparison with the group's previous upload.
- **Events**: sign-in and sign-out, page visibility and a one-minute heartbeat, file selection, checks started, finished or failed, filter changes, components expanded, tabs opened, group creation, joining and leaving, password changes, and admin actions.
- **Membership history**: every join, leave and move, with who made it.

## Development

```sh
npm install                 # also downloads the CycloneDX 1.7 schemas and verifies their checksums
npm test                    # checker tests
npm run build               # web app (needs VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY)
npm -w app run dev          # dev server; put the two VITE_ variables in app/.env.local
DATABASE_URL=postgres://… bash scripts/test-db.sh   # database scenario on a throwaway PostgreSQL
```

## Licence

Apache-2.0. Some checks are ported from sbom-tools (MIT) and sbomqs (Apache-2.0), and the CycloneDX schemas are Apache-2.0. See [NOTICE](NOTICE).
