# MM Bhavan Restaurant ERP: review and developer handoff

Figma file: https://www.figma.com/design/ZjGA4jXt4j4XlzHafmGqCj
Version to review: "For manager review" in Figma version history.

## What the prototype is

A clickable design. It has no database, logic or login. It shows how each control responds; the values do not change.

| Control | In the prototype | Developer must build |
|---|---|---|
| Sidebar, tabs, POS and kiosk categories, floors, kitchen stations | Opens the matching screen | Real filtering from data |
| Dropdowns and search | Opens a list of sample options; choosing one closes it | Selection, typing, results |
| Quantity steppers (POS) | Count moves 0 to 6 | Cart, tax and total recalculation |
| "+" on kiosk and phone | Counts 1 to 3 | Real cart; bill follows the cart |
| Kitchen ticket buttons | Start preparing, ready, served | Live status across kitchen, waiter and POS. Ticket #2319 moves screens instead |
| Approve, reject, user status, export | Label changes | Permissions, saving, file export |
| Forms and dialogs | Fixed sample values | Input, validation, saving |
| Pagination arrows | Page label moves 1 to 3; rows stay the same | Real paging |
| "−/+" on the waiter app | Count moves 0 to 6 | Order totals |
| Totals, stock, reports | Fixed sample values | All calculations |
| Sign in | Goes straight in | Authentication and roles |

## Screens

- Web app: page "01 Web App". 36 modules, login, dialogs, state boards.
- Tablet, mobile, kiosk and guest phone: page "02 Responsive".
- "Review · All screens" (first start point on each page) lists every screen for walkthroughs. It is not part of the product.
- Error and empty screens: open them from that list or the "J# errors" start points. The old "Demo ▶" chips are hidden layers named `demo:`.

## Added flows

- Takeaway: order, checkout, payment, takeaway counter, hand over.
- Forgot password, set new password, user menu with sign out.
- Edit user and edit menu item dialogs.

Checked by clicking in presentation mode: takeaway (to hand over), sign out, waiter sign-in to KOT sent, wastage record to approval. The other journeys were checked by tracing their links only.

## Added after the Easy Resto demo

- Collections (billed, paid, credit, cancelled) and payment by cash, card, UPI, online, voucher, loyalty, credit customer and non-chargeable.
- Delivery orders, customers, reservations, waiter and cashier assignment.
- Item availability, price list per service area, discounts and promo codes, kitchen groups, add-ons and notes, daily specials.
- Sales reports (history, X, Z, product, waiter, discounts, non-chargeable, cancelled items) and bank reconciliation.
- On the POS: cancel an item after KOT with a reason, reprint KOT, print KOT later.

These are sample-data screens. In the prototype every "Change" or "Edit" opens the same sample dialog.

Not added from the demo: Excel import and export of master data, AI item templates, menu translations, raw accounting vouchers, machine downtime, job cards and subcontracting.

## For the manager to confirm

- Decided (12 Dec 2026): delivery, credit customers, vouchers and loyalty are all in the first release.
- Still open: whether non-chargeable bills are in scope.
- Designed (12 Dec 2026): voucher list and issue, loyalty rules and points history, credit accounts and receiving payment, rider cash handover.
- Confirm these invented sample rules: 1 point per ₹10; 10 points = ₹1; minimum 500 points; at most 25% of a bill; points expire after 12 months; vouchers valid about 3 months; credit limit set per customer; oldest bill paid first; rider float ₹0.
- Designed (12 Dec 2026): part payment of a credit account, and a rider cash shortage with manager approval. Confirm that a shortage is recovered from the rider and that any amount of shortage needs approval.

- The takeaway token and hand-over steps.
- Password reset by SMS code.

- GST 5% (CGST 2.5% + SGST 2.5%), prices exclude tax, bills round to the nearest rupee.
- Cashier discount limit 10%. Refunds and cancellations after a KOT need a manager.
- Cash differences above ₹200 need approval. Purchase orders above ₹50,000 need the owner.
- Plan prices and limits are invented.
- Stock reduces from recipes at sale. Negative stock is blocked.
- Invoice series MB/25-26/. KOT numbers reset daily.
- Is self-ordering (kiosk, QR phone menu, "Ask MM" helper) in scope? Is pay-at-counter with a token right?
- The "Today's pick" offer text.
- Real floor, hall and table names and counts. All are sample data.
- Real menu, prices and dish photos. The photos are AI-generated placeholders.

## Developer notes

- Colors and text styles are Figma variables and styles. Green #02553B, gold #986F2A.
- Components exist for buttons, badges, fields, toasts, sidebars, logo and the interactive controls (`Action/…`, `Control/Quantity`). Tables, cards, tabs and dialogs are repeated layouts, not components.
- Each organization's data must be isolated in the backend and database. Hiding it in the interface does not secure it.

---

## Requirements alignment (19 Dec 2026) — status

Source: "MM Bhavan Restaurant ERP Requirements" (Draft 0.1, 18 Dec 2026, Suma). Same visual UI kept; content and flows changed.

### Aligned to the requirements doc in Figma
| Module | Screens changed or added |
|---|---|
| Dashboard | Rebuilt tiles, channels, hourly, top 10, low stock, alerts with acknowledge; Branch comparison; Today's pick dialog; no-sales-rights state |
| POS Billing | Own delivery, hold/recall, customer phone, split, preview bill, cancel bill, manager PIN on discount, offline mode and back-online |
| Floor & Tables | 8 table statuses, table detail, assign captain, cannot-free-table |
| Orders | Open/Completed/Cancelled, 8 status chips, timeline, advance orders, held orders |
| Collections | Tabs: Payment register, Reconciliation, Credit accounts, Advances, Refunds, Aggregator payouts, Cash deposits; pay by Cash/UPI/Card/Wallet/Credit account; UTR check; over-limit; approve credit |
| Delivery Orders (Phase 2) | Live board, incoming-order accept, assign rider, menu sync, zones and charges, issues log, rider cash |
| Customers | Profiles, profile detail, loyalty (1% of bill as points), feedback, marketing lists with consent |
| Cashier Shift | Denomination close, cash in/out, drop, handover, X/Z, difference over ₹100 approval, day end, reopen |
| Kitchen Display | Dosa tawa / Meals counter / Beverages / Sweets, pass screen, token screen, recall, offline printer fallback, all-day count |
| Menu & Recipes | Item master (EN/TA/HI, short code, SAC 9963, window, station), price lists, combos, Today's pick, versions with effective date, recipes with yield, wastage, versions |
| Inventory | Overview, item master, stock, daily count with variance approval, in transit, batch and expiry, wastage |
| Purchase (Phase 2) | Indent → PO → GRN (short/excess/rejected) → invoice match → returns; approved vendors with GSTIN/FSSAI |
| Production (Phase 2) | Plan, batches with QC, dispatch challan, reports |

### NOT yet done (the Figma tool call limit was reached on the Starter plan)
- Finance (replace ledger screens with sales posting, expenses, settlements, GST data, e-invoice, royalty, branch P&L, Tally/Zoho export)
- MIS & Reports library, audit log
- Users & Roles (permission matrix, approval limits, devices and PIN)
- Branch Setup (wizard, go-live checklist), Settings (branding, languages, business rules, change log)
- Platform/Subscription screens (remove invented plan prices), Captain app PIN sign-in, Login, responsive page text
- Link audit, reachability check, presentation-mode click-through of new flows, saved version
- Screens still shown in the old form: Finance, MIS, Users, Branch Setup, Settings, Captain, Login.

### Parked (not in the requirements)
Vouchers, Non-chargeable, Supplier quotation, Chart of accounts, Balance sheet, Open/Close shift old modals (replaced). Finance journals were meant to be parked but that step did not run.

### Open questions (show as unconfirmed, not decided)
Franchise terms; customer data ownership; central kitchen; payment provider and Tally/Zoho; aggregators; Tamil+English bills; hardware; service charge; outside-restaurant pricing; timeline; suggested additions (reservations, kiosk, own online ordering, campaigns, franchise hub, subscription billing, forecasting, attendance).
Sample numbers, limits (e.g. ₹100 cash difference, discount %) and prices in the screens are placeholders for Suma to confirm.
