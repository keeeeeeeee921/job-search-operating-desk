# CLAUDE.md

Rules for AI coding agents (and humans) working in this repository.
This repo is **public**: never commit emails, account names, tokens, connection
strings, real record exports or any other personal data.

## How a change ships

1. Every change goes on a new branch and opens a pull request. Never push to
   `main` and never merge your own PR: the owner reviews and merges on GitHub.
2. CI (`.github/workflows/ci.yml`) runs on every push and PR:
   lint → typecheck → unit tests → build + Playwright e2e.
   A PR is ready for review only when CI is green.
3. Merging to `main` deploys to production automatically through the Vercel
   GitHub integration (`vercel.json` only sets install and build commands).
   Preview deployments are posted on the PR by the Vercel bot.

Local gate before pushing (same as CI):

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

## Database migrations

- Migrations live in `drizzle/` (`0000`–`0010` so far) and are generated with
  `pnpm db:generate`. They are **never** run automatically, on purpose:
  preview deployments receive the production connection string, so an
  auto-migrate would let any branch change the production schema.
- A PR that adds a migration must say so at the top of its description.
  The owner pulls the branch on their own machine, runs `pnpm db:migrate`
  against production, and only then merges. Merging first breaks production
  (this happened once: a page returned 500 until the migration ran).
- Agents cannot pull production env vars on the owner's machine, so the owner
  runs migrations and every production-writing script in their own terminal.

## Writing production data

- Read-only preview first. Every script that changes data must default to a
  dry run and print what it would change; writing needs an explicit
  `-- --apply`, and only after the owner has read the preview.
- Keep a backup of old values before writing, plus a way to restore.
  `pnpm repair:extraction-noise` is the model: `--apply` saves old values to
  `.data/repair-backups/` (git-ignored) and `-- --restore <file>` undoes it.
- `pnpm archive:stale-active` follows the same dry-run / `-- --apply` pattern.

## Environment variables (names only)

- Required in production: `DATABASE_URL` (pooled, used by the app),
  `DATABASE_URL_UNPOOLED` (direct, used by migrations),
  `JOB_DESK_ACCESS_TOKEN` (the login token; every request is refused when it is
  missing in production).
- Optional: `JOB_DESK_ENABLE_SEED`, `JOB_DESK_DB_DIR`,
  `JOB_DESK_STRICT_MIGRATIONS`,
  `JOB_DESK_QUERY_CACHE_TTL_MS`, `JOB_DESK_QUERY_CACHE_MAX_ENTRIES`,
  `JOB_DESK_QUERY_CACHE_RECENT_MAX_ENTRIES`,
  `JOB_DESK_QUERY_CACHE_COUNT_MAX_ENTRIES`,
  `JOB_DESK_QUERY_CACHE_PAGE_MAX_ENTRIES`.
- Set by the platform: `VERCEL`, `NODE_ENV`, `CI`.
- `CRON_SECRET` is listed in `.env.example` but no code reads it.
- Production database: Neon Postgres via the Vercel integration. Local env
  files (`.env`, `.env.local`, `.env*.local`) are git-ignored; keep it that way.
- With `DATABASE_URL` empty the app uses a local file store under
  `JOB_DESK_DB_DIR` (seeded with demo records when `JOB_DESK_ENABLE_SEED=true`).

## Schema essentials (`lib/db/schema.ts`, Drizzle)

- `jobs`: one row per application. `pool` is `active` or `rejected`; `stage`
  defaults to `no_response`. `search_text` is filled by the DB trigger
  `jobs_set_search_text_before_write` (migration 0004) on every write; do not
  set it from app code. `resume_file` (migration 0010)
  holds the resume version (DA, DE/BI, Market, DS, Other; see
  `lib/resume-version.ts`); any other value, such as an old file name, reads as
  not set. `channel` and `posted_date` (also 0010) were removed from the UI and
  auto-inference but the columns are kept.
- `daily_goals`: per-day counts and targets for applications, connects, follows.
- `search_cycles` (migration 0009): label, start/end date, title, goals, note,
  image. A record belongs to the latest cycle that had started on its save date
  (New York time). New cycles are created on the Search Log page, no deploy.
- Latest migration: `0010`, already applied in production.

## Scheduled work and APIs

- No Vercel Cron and no scheduled GitHub Actions.
- Opening `/` or `/active` calls `runStaleArchiveSweepIfDue`, at most once per
  24 h per server instance: Active records with no reply for over a year move
  to Rejected.
- Endpoints: `/api/jobs/[id]` (delete, plus `/archive` and `/comments`),
  `/api/records/search?q=..&q=..` (up to 60 queries per call; used for
  duplicate checks before applying).

## Running e2e tests

- `pnpm test:e2e` wipes `.data/job-desk-e2e`, builds with an empty
  `DATABASE_URL` and seed data, then starts the production server with its own
  access token and runs `tests/e2e/` in Chromium. It never touches a real DB.
- In a sandbox with a preinstalled Chromium (not the Playwright download), use
  a scratch Playwright config that sets `executablePath` to that binary;
  do not commit it.

## CI token pitfall

CI exports `JOB_DESK_ACCESS_TOKEN=ci-token` for the whole job, so unit tests
inherit it. Any unit test that calls a server action must `delete
process.env.JOB_DESK_ACCESS_TOKEN` (see `tests/unit/actions.test.ts`), or it
passes locally and fails in CI with an auth error. Run unit tests locally with
the variable set to catch this before pushing.

## Known bugs and open items

- Email Match (`findRoleCompanyMatches`): a role on one line followed by a
  multi-word company on the next line is split into two searches. The new
  matching has not been validated against the full Active list.
- Removed 2026-12 as unused (do not rebuild without the owner asking):
  "Paste link" auto-extraction and batch links, the "From open page"
  bookmarklet, the Daily check-in widget, `/data-fixes`, the public demo mode,
  and the finished one-off import / stage-backfill / title-casing scripts.
  Records are added only through "Paste job text". The `daily_goals` table
  and its columns stay.
- Not wanted (decided): detail page for Rejected rows / move back to Active,
  home page in nav.
- Known UX gaps, not scheduled: thicker interview branch in the Search Log Sankey,
  Rejected pagination beyond Previous/Next, previous/next on the detail page,
  per-page browser tab titles.
- `scripts/backfill-stage-companies.json` stays in the repo by decision.

## Working style

- Implement only what the owner picked; list other ideas in the PR description
  instead of building them.
- Avoid `window.confirm` and other browser dialogs: the app is often operated
  through browser automation, which dialogs block. Use two-click confirms.
