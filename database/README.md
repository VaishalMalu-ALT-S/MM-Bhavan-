# Database

Numbered files, run in order: `001_schema.sql` (everything), `002_media.sql` (uploaded dish photos). New changes always arrive as a new numbered file, never as an edit to an old one. It is plain Postgres (no Supabase-only features), so the same file runs on the embedded database used for local work, on Supabase, and on any other Postgres 15 or newer. It is idempotent: running it twice changes nothing.

## Create the database

1. Create a Postgres database. On Supabase: New project, then copy the connection string from Project settings, Database.
2. Open the SQL editor (or `psql`) and run each numbered file once, in order.
3. Put the connection string in `mm-bhavan-erp/.env.local` as `DATABASE_URL`, plus `AUTH_SECRET` and `ERP_NO_SEED=1`. See `.env.example`.
4. Create the platform admin: set `PLATFORM_PASSWORD` in your shell (12 or more characters, letters and digits), then run `npm run bootstrap` in `mm-bhavan-erp`. Sign in at `/login` with workspace `platform`, code `PA1`, and create the first tenant from the Platform page. This writes no sample data and the password is never stored in a file.

For a trial with the sample Tamil Nadu outlet instead, leave `ERP_NO_SEED` empty, or run `npm run seed`.

The app applies the file itself on start as well, so step 2 is only needed if you want to inspect the schema first.

## How access is controlled

Scope (workspace, franchise group, branch) is enforced in the service layer, in every query, not by row level security. The app connects with one server-side role and never exposes the database to the browser. Do not put the connection string or any key in client code. If you later want database level enforcement as a second layer, add RLS policies keyed on `tenant_id`; every table carries it.

## Rules the database enforces on its own

| Rule | Mechanism |
|---|---|
| Gap free bill numbers per counter per financial year (BR-POS-01) | `next_bill_no()` updates the counter's `bill_series` row, which makes concurrent devices take turns |
| A paid bill cannot be edited (BR-POS-05) | trigger `guard_paid_order` |
| A closed shift cannot take new payments | trigger `guard_closed_shift` |
| A closed branch is read only (BR-BRN-04) | trigger `guard_closed_branch` |
| The audit log cannot be changed or deleted (BR-SET-01) | trigger `audit_immutable` |
| FSSAI is 14 digits, GSTIN is 15 characters | check constraints |

`legacy/` holds an earlier Supabase row level security draft. It is not used.

## Retention

Bills, refunds, credit notes, payments and audit rows are kept 8 years. Customer personal data can be erased on request (the row stays, the personal fields are cleared) so the bills stay valid.

`003_seating.sql` adds seating and booking rules (`floor_rules`), the automatic table time log (`table_log`) and the trigger that keeps joined tables in step. Run it after `002_media.sql`.
`004_layout.sql` adds table positions and area heights for the floor layout editor. Run it after `003_seating.sql`.
`005_waitlist.sql` adds the walk-in waiting list. Run it after `004_layout.sql`.
`006_notify.sql` adds guest messages (`notifications`) and the per-branch message setting. Run it after `005_waitlist.sql`.
`007_crud.sql` lets a wrong expense be voided with a reason instead of erased. Run it after `006_notify.sql`.
`008_kds.sql` adds who-took-a-ticket and call tracking for the kitchen screen. Run it after `007_crud.sql`.
`009_kds_manager.sql` lets branch managers act on the kitchen screen, not only view it.
`010_cook_role.sql` separates cooking from supervising in the kitchen and lets kitchen sections be any name.
`011_supabase_security.sql` turns on row level security and removes browser access, so Supabase's public API cannot read the tables. `supabase_all.sql` is every file above in one script, built by `npm run sql:bundle`. For Supabase paste that one file and run it once, then run `npm run bootstrap`.
