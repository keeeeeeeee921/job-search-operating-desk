# Public demo deployment

A second Vercel project serves a read-only copy of the desk on seed data, so the work can be shown without opening the real records.

## What the demo does

With `JOB_DESK_PUBLIC_DEMO=true`:
- No sign-in is needed. The access-token check is skipped.
- Data comes from the bundled seed set (`lib/seed.ts`) held in memory. `DATABASE_URL` is ignored.
- Every write (save, stage change, archive, comments, goals, data fixes) is refused with 403, and the buttons show as disabled.

## One-time setup (Vercel dashboard)

1. **Add New → Project**, then import `job-search-operating-desk` again. Give it a different project name, for example `job-desk-demo`.
2. Under **Environment Variables**, set `JOB_DESK_PUBLIC_DEMO` = `true` for Production.
3. Leave out `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `JOB_DESK_ACCESS_TOKEN`. Do not connect the Neon/Postgres integration to this project. The demo never needs them, and leaving them out means a misconfiguration can never expose real records.
4. Deploy. The demo follows `main` like the real project, so it updates on every merge.

## Check after deploy

- Opening the demo URL lands on the home page, not `/login`.
- `/active` shows seed companies such as Aurora Labs, Northgate Logistics and IBM Canada, with none of the real applications.
- "Review job", "Archive to Rejected" and "Save details" are disabled or answer with the read-only message.

If the demo ever shows real records, remove the database variables from the demo project and redeploy.
