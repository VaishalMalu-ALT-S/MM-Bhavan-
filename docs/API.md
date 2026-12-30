# API contract

All screens talk to the server through three routes. Everything is JSON over HTTPS with an httpOnly session cookie (`mm_session`). There is no token in the browser and nothing for a script on the page to read.

## Sign in and out

| Route | Body | Result |
|---|---|---|
| `POST /api/auth/login` | Counter staff: `{ mode: "pin", workspace, staffCode, pin }`. Back office: `{ mode: "password", workspace, who, password, code }` where `code` is the one time code when two step is on | `200 { data: { ok: true } }` and the session cookie. `401` with a plain message on a wrong PIN or password. Five wrong PINs lock the account for 15 minutes. |
| `POST /api/auth/logout` | none | Ends the session on the server and clears the cookie |
| `POST /api/device` | `{ token }` from device registration, or `{ unbind: true }` | Binds this browser to a registered device (counter, KDS, captain tablet) |

## Actions: `POST /api/rpc/<action>`

Body is a JSON object of arguments. Success is `200 { "data": ... }`. Failure is the status below with `{ "error": { "code", "message" } }`; the `message` is written for the person using the screen.

| Status | Meaning | Codes you will see |
|---|---|---|
| 400 | The input is not valid | `invalid`, `reason_required`, plus the field specific codes of each action |
| 401 | Signed out or session expired | `signed_out` |
| 403 | The role cannot do this, or the branch is outside its access | `forbidden`, `scope`, `limit`, `self_approval`, `bad_approval_pin` |
| 404 | Not found, or not in your workspace | `not_found` |
| 409 | The state does not allow it | `approval_required` (retry with `approvalPin`, see below), `unpaid_bill`, `no_open_shift`, `expired`, `duplicate`, `month_locked` and others |
| 500 | A bug. The error is logged on the server and the message is generic | |

**Manager approval.** Sensitive actions (discount over the limit, void or refund, stock adjustment, over receipt, credit account, cash difference at shift close) return `409 approval_required` until the same call is repeated with `approvalPin` set to another user's PIN and a `reason`. The approver must hold a role that can approve, in scope for that branch, within their own limit. The approver is written to the audit log next to the user. A bill reprint needs a reason, which is logged, but not a PIN.

**Scope.** Workspace, franchise group and branch are applied inside each service from the session. A request cannot name another tenant, and a branch id outside the session's branches is a `403`.

**Idempotency.** Actions that can be retried by a device that lost its connection carry a client generated id: `order.save` (`offlineId`), `offline.sync` (per bill `offlineId`, so a replayed bill is acknowledged and not duplicated), `delivery.receive` (platform and platform order id).

## Live updates: `GET /api/events`

Server sent events for the signed in user's workspace and branches only. Events: `order`, `kot`, `table`, `delivery`, `shift`, `menu`, each with `branchId` and an id. The screens reload the affected list when one arrives; the browser reconnects after 2 seconds if the line drops.

## Downloads: `GET /api/export/<kind>`

| Kind | Query | File |
|---|---|---|
| `report` | `report`, `from`, `to`, `branchId`, `channel`, `format=xlsx` or `print` | Excel file, or a print ready page (use the browser's Save as PDF) |
| `accounts` | `format=tally` or `zoho`, `month=YYYY-MM`, `branchId` | Tally voucher XML, or Zoho Books CSV |
| `backup` | none | Workspace data as JSON |

Report scope is applied from the session, never from the query.

## Action list

**session**: `me`, `setLanguage`, `heartbeat`

**alerts**: `alerts.count`

**pos**: `pos.catalog`

**order**: `order.save`, `order.kot`, `order.bill`, `order.pay`, `order.confirmUpi`, `order.cancel`, `order.cancelItem`, `order.refund`, `order.hold`, `order.stepBack`, `order.split`, `order.equalShares`, `order.get`, `order.list`, `order.reprint`, `order.advanceDue`, `order.takeAdvance`, `order.releaseAdvance`, `order.mergeTables`, `order.transferTable`, `order.moveItems`

**offline**: `offline.reserve`, `offline.sync`, `offline.release`

**shift**: `shift.open`, `shift.current`, `shift.cashMove`, `shift.report`, `shift.close`, `shift.reopen`, `shift.dayEnd`, `shift.dayStatus`, `shift.openOrders`, `shift.history`

**floor**: `floor.state`, `floor.setStatus`, `floor.captain`, `floor.captains`, `floor.reserve`, `floor.reservations`, `floor.cancelReservation`

**kds**: `kds.tickets`, `kds.allDay`, `kds.act`, `kds.pass`, `kds.history`

**customer**: `customer.lookup`, `customer.save`, `customer.list`, `customer.profile`, `customer.marketing`, `customer.feedback`, `customer.erase`, `customer.export`, `customer.reports`

**collections**: `collections.register`, `collections.importSettlement`, `collections.credit`, `collections.saveCredit`, `collections.ageing`, `collections.receive`, `collections.refunds`, `collections.deposit`, `collections.payouts`, `collections.savePayout`, `collections.settlements`, `collections.deposits`

**menu**: `menu.list`, `menu.categories`, `menu.saveItem`, `menu.approveLocal`, `menu.availability`, `menu.publishPrice`, `menu.priceHistory`, `menu.priceLists`, `menu.saveRecipe`, `menu.recipe`, `menu.pick`, `menu.reports`

**inventory**: `inventory.stores`, `inventory.materials`, `inventory.saveMaterial`, `inventory.stock`, `inventory.low`, `inventory.issue`, `inventory.wastage`, `inventory.transfer`, `inventory.confirmTransfer`, `inventory.transfers`, `inventory.countSheet`, `inventory.submitCount`, `inventory.approveCount`, `inventory.counts`, `inventory.reports`, `inventory.setLevels`

**purchase**: `purchase.vendors`, `purchase.saveVendor`, `purchase.indent`, `purchase.decideIndent`, `purchase.indents`, `purchase.createPO`, `purchase.orders`, `purchase.receive`, `purchase.invoice`, `purchase.approveInvoice`, `purchase.invoices`, `purchase.reports`

**production**: `production.plan`, `production.plans`, `production.start`, `production.close`, `production.qc`, `production.dispatch`, `production.batches`, `production.reports`

**finance**: `finance.addExpense`, `finance.expenses`, `finance.payables`, `finance.paySupplier`, `finance.gst`, `finance.daily`, `finance.pnl`, `finance.closeMonth`, `finance.reopenMonth`, `finance.monthStatus`, `finance.generateRoyalty`, `finance.royalty`, `finance.approveRoyalty`, `finance.royaltyPayment`, `finance.export`, `finance.invoices`, `finance.enterInvoice`, `finance.approveInvoice`

**delivery**: `delivery.board`, `delivery.receive`, `delivery.accept`, `delivery.reject`, `delivery.progress`, `delivery.platform`, `delivery.zone`, `delivery.rider`, `delivery.status`, `delivery.settleCash`, `delivery.issue`, `delivery.sync`, `delivery.reports`

**dashboard**: `dashboard.get`, `dashboard.ack`

**mis**: `mis.catalog`, `mis.run`, `mis.drill`, `mis.saveView`, `mis.views`, `mis.deleteView`

**users**: `users.list`, `users.save`, `users.unassign`

**roles**: `roles.list`, `roles.save`, `roles.matrix`

**devices**: `devices.list`, `devices.register`, `devices.active`

**audit**: `audit.list`

**branches**: `branches.list`, `branches.save`, `branches.setup`, `branches.checklist`, `branches.goLive`, `branches.close`, `branches.copy`, `branches.counter`, `branches.area`, `branches.table`

**franchise**: `franchise.list`, `franchise.save`

**settings**: `settings.get`, `settings.save`, `settings.integration`, `settings.template`, `settings.supportAccess`

**platform**: `platform.tenants`, `platform.createTenant`, `platform.support`

The arguments of each action are the types of the service function it calls, in `mm-bhavan-erp/src/server/svc/` (the route table is `src/server/rpc.ts`). `src/server/pages.test.ts` calls the common ones with the exact payloads the screens send.
