# MM Bhavan Restaurant ERP: design coverage report

Date: 11 December 2026
Figma file: https://www.figma.com/design/ZjGA4jXt4j4XlzHafmGqCj

## File structure

The Figma Starter plan allows 3 pages per file, so the requested 16 pages are grouped into 3.

| Page | Contents |
|---|---|
| 00 Foundations | Product overview, workflow, business rules to confirm, design system, components, brand logo components, 5 character illustrations |
| 01 Web App | Login, 36 desktop screens, dialogs, drawer, state boards, prototype |
| 02 Responsive | 4 tablet and 6 mobile layouts with their own links |

## What is covered

- All 36 screens, plus a restaurant login screen.
- Waiter app (screen 13) as 4 mobile frames: login, floor, take order, order status.
- Over 50 dialogs, including split payment, refund, approvals and onboarding steps; one drawer (order detail).
- A state board for each of the 36 screens (empty, loading, error, success, confirm, validation, permission).
- Sub-views for ledgers, financial reports and completed/cancelled orders.
- Prototype links: sidebar, module tabs, buttons, dialogs, toasts, organization and branch switchers.
- Color variables, text styles, and components for buttons, badges, fields, toasts and the two sidebars.

## Brand and visual update

- Original English logo imported as vectors. Components: `Brand/Logo mark` and `Brand/Logo full`.
- Palette taken from the logo: green #02553B, gold #986F2A.
- Logo on the sidebars, restaurant login, waiter login and tablet/mobile headers.
- Floor & Tables: compact table grid grouped by AC hall, Non-AC hall and Garden seating, with a color legend and view/print icons. The area names and table grouping are sample data.
- POS (and its three error/empty variants): category rail with food thumbnails and an image-first item grid.
- Illustrated characters on login, 8 module banners, 7 empty-state screens, the floor side panel and 30 state-board cards.

## Second visual pass (competitor references)

- Floor & Tables (desktop and tablet) is now a top-down seating map: each table is drawn with its chairs and colored by status. This replaces the square-tile grid and its view/print icons described above.
- Pill buttons, rounder cards, hero banners on POS and Dashboard, veg marks and quantity stickers on POS items.
- New, outside the original 36 screens (page 02): self-order kiosk (menu, order, token) and guest QR phone menu (menu, "Ask MM" menu helper, order, token). Prototype start points: "Kiosk self-order" and "Guest QR menu".
- The kiosk and phone carts are fixed samples: "+" buttons and categories do nothing, and the helper chat is a static mock.
- To confirm: whether self-ordering and a menu assistant are in scope, pay-at-counter with a token number, and the "Today's pick" offer text.
- Only the 6 existing food photos and 5 characters are used, so images repeat.

## Journeys

Each has a named starting point in presentation mode.

| Journey | Note |
|---|---|
| 1 Restaurant onboarding | Organization, branch, admin, plan, login, dashboard |
| 2 Dine-in | Waiter, KOT, kitchen status, bill, payment. Only ticket #2319 moves through the kitchen statuses |
| 3 Takeaway | Uses the "Parcel" ticket; there is no separate packing screen |
| 4 Split payment | Complete |
| 5 Replenishment | Request, approval, quotation, PO, GRN, stock |
| 6 Wastage | Record, approve, stock updated |
| 7 Production | Plan, execute, report |
| 8 Financial closing | Close shift, finance, day-end |
| 9 Subscription | Assign plan, activate, renewals |

## Not covered or simplified

- The nine journeys have 24 full error and empty states, each with a recovery link. Enter them from the dashed "Demo ▶" chips (prototype-only layers named `demo:`, delete before handoff) or from the "J# errors" start points.
- Recovery links return to the normal flow; they do not simulate a second failure.
- Other states, and all loading states, are compact cards on the state boards, not full screens.
- Search, dropdowns, filters and pagination are drawn but do not change data. The POS cart does not recalculate.
- These are labels only: POS categories, floor tabs, branch setup tabs, kitchen station filters, take-order categories.
- Tables, tabs, dialogs and charts are repeated layouts, not Figma components. Dropdown open states are not designed.
- Focus and error states exist for fields only.
- There are only 5 illustrated characters, reused across screens. The Figma AI credit limit was reached; it resets on 12 December 2026.
- Not given an illustration banner: most module screens beyond the 8 listed above.
- The Tamil and 3D logo versions are not used in the design. Receipts and invoices were not updated with the logo.
- Tablet and mobile cover the main role tasks, not all 36 screens. Tablet POS keeps its earlier layout (no category rail).
- Avatars are initials. The six food photos are AI-generated placeholders; replace them with real MM Bhavan dishes.

## Review done

- Automated check after the redesign: 1,707 prototype links on the two screen pages, none pointing to a missing frame.
- Screenshots reviewed for a sample of screens, not every frame.
- The prototype has not been clicked through in presentation mode.
- No earlier MM Bhavan prototype or requirements file was found in the project folder, so the brief was the only reference.

## Business rules to confirm

- GST 5% (CGST 2.5% + SGST 2.5%), prices exclude tax, bills round to the nearest rupee.
- Cashier discount limit 10%. Refunds and cancellations after a KOT need a manager.
- Cash differences above ₹200 need approval. Purchase orders above ₹50,000 need the owner.
- Plan prices and limits are invented.
- Stock reduces from recipes at sale. Negative stock is blocked.
- Invoice series MB/25-26/. KOT numbers reset daily.

## For development

Each organization's data must be isolated in the backend and database. Hiding it in the interface does not secure it.
