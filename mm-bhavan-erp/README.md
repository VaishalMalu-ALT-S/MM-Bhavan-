# MM Bhavan Restaurant ERP

Multi-tenant, white-label restaurant ERP for a South Indian counter-service chain: billing, tables, kitchen display, inventory, purchase, production, delivery aggregators, collections, finance, reports. Built from `MM Bhavan Restaurant ERP Requirements.docx`; every rule ID in it is traced in [`../docs/VERIFICATION.md`](../docs/VERIFICATION.md).

Next.js 16 (App Router), React 19, Tailwind 4, Postgres. Business logic is in `src/server/svc`, one RPC route serves the screens, and a server-sent events route keeps the floor, kitchen and order lists live.

## Run it

```
npm install
npm run dev          # http://localhost:3000, opens on the sign in page
```

With no environment set it runs on an embedded Postgres (`.data/pg`) and loads a sample Tamil Nadu outlet: menu with Tamil names, recipes, tables, staff and a few shifts. The staff codes and PINs are in `src/server/seed.ts` (`SEED_LOGINS`). Workspace code is `mmbhavan`. A second workspace (`spiceroute`) shows an outside restaurant with its own branding, and `platform` is the platform admin.

### Signing in

Counter staff sign in with a **staff code and a PIN of 4 to 6 digits** (the sign in page shows four dots and adds more as you type). The sample outlet's PINs are four digits; a manager can set a longer one for any user in Staff and access. Office staff use a password, and some accounts also need a 6 digit code from an authenticator app. The sample codes, PINs and passwords are listed only in `src/server/seed.ts` (`SEED_LOGINS`). They are for local testing and are never created by `npm run bootstrap`. The restaurant code is pre-filled from `NEXT_PUBLIC_DEFAULT_WORKSPACE` in `.env.local`.

For a real database see [`../database/README.md`](../database/README.md) and `.env.example`.

## Commands

| | |
|---|---|
| `npm test` | billing rules (GST, rounding, royalty, financial year) |
| `npm run test:server` | database, services, every page's reads and writes, acceptance checks |
| `npm run typecheck` | TypeScript |
| `npm run seed` | reset and load the sample outlet |
| `npm run matrix` | rebuild `docs/VERIFICATION.md` |
| `npm run build` | production build |

## Where things are

```
src/app/(app)/<module>/page.tsx   one folder per module of the requirements document
src/app/login                     workspace, staff code and PIN, or password and one time code
src/app/api/rpc/[action]          every screen action, one handler per name in src/server/rpc.ts
src/app/api/events                live updates (orders, KOT, tables, delivery)
src/app/api/export/[kind]         Excel and print reports, Tally and Zoho exports, backup
src/server/core.ts                sessions, permissions, manager PIN approval, encryption
src/server/svc/*                  orders, shift, crm, menu and inventory, purchase and production, finance and delivery, admin, reports
src/lib/billing.ts                tax, rounding, bill numbers, royalty (pure functions, tested)
src/lib/offline.ts                reserved bill numbers and the browser queue for offline billing
src/lib/receipt.ts                58 mm and 80 mm bill, ESC/POS raster print
```

## Design

The visual language follows the Figma design for this product: warm paper background, deep green and brass, large touch targets (48 px), rounded pills, raised white cards that press down when tapped, kitchen tickets drawn as clipped chits, Tamil beside English. A tenant's own colours and logo replace the defaults across the app and on printed bills. There are no emoji anywhere.

## What is not done

See the last section of `docs/VERIFICATION.md`. In short: the kitchen screens need the server (no branch-local mode yet), Swiggy and Zomato run in a queue until partner credentials are connected, e-invoice IRN needs a GST Suvidha Provider, and the Tally and Zoho exports have not been imported into a live company.
