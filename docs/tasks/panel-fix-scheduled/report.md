# Panel Fix Batch 3 - Scheduled Work (A7, B20, A8)

- **Date:** 2026-11-26
- **Project:** `/Users/dipencil/Development/pencil/panel`
- **Source:** `docs/tasks/panel-full-audit/report.md`, ordered fix list item 3 (scheduled work), plus `docs/tasks/panel-fix-auth/report.md` (batch 1) and `docs/tasks/panel-fix-money/report.md` + `docs/tasks/panel-fix-money/verify-after-run.md` (batch 2, read first so nothing there was undone or repeated)
- **Scope:** batch 3 only. Batches 4-5 (email honesty, structural debt) are not started.
- **Method:** three parallel workers, one per item (A7, B20, A8), each reading the cited files before editing. The coordinator then re-uploaded every edited file, diffed it against the pre-edit copy, verified the concurrent edits compose (workers 1 and 2 both touched `subscriptions.ts` and `billing-utils.ts`; workers 2 and 3 both touched `InvoiceContext.tsx`), fixed one leftover issue found in that pass (unused import, see Verification), and ran a TypeScript transpile (syntax-only) check on all 12 edited files with TypeScript 5.7.3. No terminal access exists on the Mac, so no `tsc`, `lint`, `migrate`, or `dev` run was possible; that is an open verification item below.
- **Constraints honoured:** no secret value was read, printed, or copied; panel/.env was never opened; the existing admin account and its password were not changed; strict TypeScript, no `any` added, no `@ts-ignore`, no em dash (U+2014) in any first-party content; minimal surgical edits only; batch 1 auth guards and batch 2 money code untouched except where batch 3 genuinely needed a change (verified intact afterwards).
- **Line numbers:** as reported by each worker at verification time, plus the coordinator's own diffs.

## A7 - Scheduled billing now actually runs

Why: `runSubscriptionAutoRenewals` and `markOverdueInvoices` existed but had no caller anywhere, no cron existed, yet the subscriptions page promised renewal invoices are created automatically. Invoices stayed pending past due date and subscriptions sat past `endDate` still marked active.

The panel is self-hosted (local Next.js + MariaDB), not on Vercel, so Vercel Cron does not apply. The mechanism built is a server-only shared runner plus two triggers: a Bearer-secret cron route for a system scheduler, and a super-admin "Run now" button in the UI.

- `lib/billing/scheduled.server.ts` (new, 207 lines) - Server-only shared worker, no session or cookie reads. Holds the session-free cores moved verbatim from the actions file: `renewSubscriptionInternal` (:33), `runSubscriptionAutoRenewalsInternal` (:145, 7-day window, skip when an unpaid invoice exists, same renew path), and the shared runner `runScheduledBillingForCompany` (:193) which runs `markOverdueInvoices` then the renewal loop and returns `{ overdueMarked, renewedCount, renewedIds }`. Renewal rules, VAT and totals are unchanged (still `calcTotals`).
- `app/actions/billing/subscriptions.ts` - `renewSubscription` (:256) and `runSubscriptionAutoRenewals` (:365) keep their `requireTenantAccess` guards and now delegate to the lib cores; new super-admin-only action `runScheduledBillingNow(companyId)` (:386, `requireSuperAdminSession` batch-1 pattern, 404 when the company does not exist, returns counts only). Import line :3 swapped the unused `requireSession` for `requireSuperAdminSession`; the pure helper `subscriptionInvoiceLineName` moved to `billing-utils.ts` so both the actions file and the lib worker can use it. Coordinator fix: removed the now-unused `computeEndDate` import (its only use moved into the lib worker).
- `app/api/cron/renewals/route.ts` (new, 62 lines) - `GET /api/cron/renewals[?companyId=...]`, `force-dynamic`. Auth is ONLY `Authorization: Bearer <CRON_SECRET>`; it returns 401 when `CRON_SECRET` is unset or the token is missing or does not match, with no session fallback and no default secret (fail closed). Without `?companyId=` it runs for every company; with it, only that company (404 when unknown). Returns a JSON summary per company.
- `lib/billing/billing-utils.ts` - Only addition: exported pure helper `subscriptionInvoiceLineName` (:99-104), moved here from the actions file. No money logic touched. (The `generateNextInvoiceNumber` transaction parameter in the same file is B20's change, below.)
- `app/dashboard/billing/subscriptions/page.tsx` - Imports `runScheduledBillingNow` (:48); `handleRunRenewalsNow` + `runningRenewals` state (:58-78) toasts the returned counts via the page's existing sonner pattern and reloads after 1.5s only if something changed (the context exposes no refresh function, so lists would otherwise stay stale). The false "Auto-generation Active" card is retitled "Scheduled Renewals" (:319) with corrected copy (:322-326, states nothing runs on panel open) and the "Run renewals now" button inside it (:328-335, disabled while running or with no company).
- `.env.example` - `CRON_SECRET` placeholder added (:23-27, no value).
- `context/InvoiceContext.tsx` (:937-939) - The dashboard-load comment now points at `runScheduledBillingNow` and `GET /api/cron/renewals` instead of "an explicit admin or scheduled worker".

Counts only cross the action/route boundary (`overdueMarked`, `renewedCount`, `renewedIds`), so no Prisma Decimal crosses it, which sidesteps the open Decimal-serialization item from the batch-2 verify doc.

False-claim hunt: the dashboard page, billing home, reminders page, reminder-email settings page, subscriptions detail page, settings page, and InvoiceContext were checked for "automat / Auto-generation / syncs". Only the subscriptions card lied; it is fixed. Left as-is with reasons: settings copy about "Automated expiration and renewal reminder templates" and "Line items and totals update automatically" describes template rendering when a reminder or invoice email is sent, not automatic renewal invoicing; the reminder-email "table is built automatically" is the same.

## B20 - Creating a domain is now one transaction

Why: domain, then subscription, then invoice were three separate writes. If subscription creation failed the Domain already existed; if invoice creation failed, Domain + Subscription persisted. The context `addDomain` also swallowed the error with no toast, so a retry created a duplicate domain.

- `lib/billing/billing-utils.ts` - `generateNextInvoiceNumber` takes optional `tx?: Prisma.TransactionClient` (:11); reads via `const db = tx ?? prisma` (:18).
- `app/actions/billing/subscriptions.ts` - `createSubscription(input, tx?)` (:120); all reads and writes inside it (client, domain, company, subscription create) now use `db` (:123). No other function in the file touched except the A7 delegation above.
- `app/actions/billing/invoices.ts` - `createInvoice(input, tx?)` (:150); all reads and writes use `db` (:153), and it passes `tx` through to `generateNextInvoiceNumber`. No other function touched.
- `app/actions/services/domains.ts` - `createDomain` rewritten (:86-200): domain create + `createSubscription(..., tx)` + `tx.domain.update` linking `subscriptionId` (with `include: { subscription: true }`) + `createInvoice(..., tx)` all run inside one `prisma.$transaction` (:114). `createSubscription` / `createInvoice` return `{success:false}` objects instead of throwing, so `createDomain` converts those into `throw new Error(...)` inside the transaction callback, which rolls everything back. Any failure now returns plain `{success:false, error}` and persists nothing, so a retry cannot duplicate a half-created domain. The pre-transaction reads (client/company lookup) stay outside the transaction because they write nothing. Old partial-failure branches and both orphan `console.error` lines removed; the F5 fix (`vat: Number(company?.taxRate ?? 0)`) is intact; batch-1 tenant checks (client belongs to company) still run first, before the transaction. Success return shape is unchanged: `{ domain, subscription, invoice }`, domain with subscription included.
- `context/InvoiceContext.tsx` - `addDomain` failure branch now toasts the server error (:1610) and a new `.catch` rolls back the optimistic domain and toasts (:1612-1615); `addDomainAsync` toasts on failure (:1659) and in its catch (:1665). Both still roll back the optimistic domain, so a failed create leaves nothing in local state.
- `app/dashboard/domains/transfer/page.tsx` - The one remaining sync `addDomain` caller, switched to `addDomainAsync` (destructure :30; `handleSubmit` now async :86; awaited call :112). On failure it returns early: no transfer is created, no success toast, form keeps its values for retry. On success the transfer now links the real server domain id (`res.data.domain.id`, :133-136) instead of the old optimistic temp id.
- `app/dashboard/domains/new/page.tsx` - Removed its duplicate failure toast (:256-257); `addDomainAsync` already shows the server error, so the page would have toasted twice. Success toast and redirect unchanged. (The remaining error toast in the `catch` block fires only on an unexpected throw, not on a `{success:false}` return.)

Threading pattern: each threaded function does `const db = tx ?? prisma` once and uses `db` for every Prisma call. With no `tx` passed, behaviour is the old behaviour, so all existing callers work unchanged. `tx` is only ever passed server-side inside `createDomain`; no client-component code touches it. `Prisma.TransactionClient` is the type from `@prisma/client` v7; `prisma.$transaction(async (tx) => ...)` infers it, exactly as `renewDomain` already does.

## A8 - Client delete refuses clearly instead of lying

Why: `Invoice.clientId` and `Payment.clientId` are `onDelete: Restrict`, so `deleteClient` threw for any billed client, while the context optimistically removed the client locally and the page toasted "deleted" and claimed deletion also deletes all invoices and records. The client reappeared on reload.

- `app/actions/clients/clients.ts`, `deleteClient` (:102-137) - Before deleting, it now counts invoices, payments, and active subscriptions (all tenant-scoped by `companyId`, :113-117). If any exist it returns `{ success: false, error }`, e.g. "Cannot delete this client: 3 invoices, 2 payments, 1 active subscription exist. Delete or transfer those records first." (colon, commas, singular/plural handled). Zero records: deletes as before. `requireTenantAccess` guard and "Client not found" check kept.
- `context/InvoiceContext.tsx`, `deleteClient` (:1256-1271) - Optimistic removal removed. It now awaits the server: on success it removes the client plus its invoices/domains/subscriptions from local state and toasts "Client deleted."; on failure it toasts the server error and leaves local state untouched; network failure toasts "Network error: client could not be deleted". Signature stays `(id: string) => void`.
- `app/dashboard/clients/page.tsx` - `handleDeleteConfirm` (:40-47) no longer toasts "deleted" unconditionally; success/error toasts now come from InvoiceContext. Dialog copy (:146) now says deletion is blocked while invoices, payments or active subscriptions exist and those records are kept, while other services are deleted with the client. The now-unused `toast` import was removed (it was the only toast use in the page, so no unused-import lint error).

Non-financial relations decision (from `prisma/schema.prisma`): Block (Restrict): `Invoice.clientId`, `Payment.clientId`, counted in the pre-check and named in the refusal message. Cascade (deleted with the client, allowed to proceed): Domain, DomainTransfer, Hosting, VPS, Email, Website, MobileApp, Subscription. Exception: active subscriptions still block, because the DB would otherwise silently cancel a live subscription; cancelled/expired/suspended subscriptions cascade away with the client. Neither blocks nor cascades: `ReminderLog.clientId` and `BusinessEmail.clientId` are plain string columns with no relation to Client, so orphaned string values remain after a delete (left as-is, see below).

## Coordinator verification

- Re-uploaded all 12 edited files from the Mac and diffed each against its pre-edit copy. A8 diffs (`clients.ts`, clients page) and B20 diffs (`billing-utils.ts`, `invoices.ts`, `domains.ts`, transfer page, new page) show only the intended edits. The `subscriptions.ts` diff shows both workers' edits composing: worker 2's `createSubscription` tx threading intact and worker 1's renewal delegation plus `runScheduledBillingNow` intact, with the local `subscriptionInvoiceLineName` removed and imported from `billing-utils.ts` instead. `billing-utils.ts` final state is byte-identical across both workers' passes.
- Read `scheduled.server.ts` (207 lines) and the cron route (62 lines) in full: the moved `renewSubscriptionInternal` body matches the old `renewSubscription` body, the auto-renewal loop calls the internal renew function (not the session-guarded one), and the route fails closed on a missing or mismatched secret. `runScheduledBillingForCompany` throws on a renewal failure so callers report it instead of silently returning a partial success.
- Found and fixed one leftover: after the renewal move, `computeEndDate` was imported but unused in `subscriptions.ts`. The project tsconfig has `strict: true` but no `noUnusedLocals`, so this is not a `tsc` error, but it is a lint risk and dead weight; removed from the import line. No other unused imports were found in the edited files.
- Transpile (syntax-only) check with TypeScript 5.7.3 on the VM: all 12 edited files pass. This checks syntax only, not types or module resolution; the real `tsc` run still belongs to the owner (below).
- 0 em dash characters (U+2014), 0 `any`, 0 `@ts-ignore` in all 12 edited files (the substring counts were re-checked properly; the only `any` matches are inside words like "company").
- Batch 1 guards verified intact: `requireSuperAdminSession` exists in `lib/auth/auth-guard.ts` (:70) and is the guard used by the new action; `updateCompany` super-admin gate, password stripping, and blank-password handling untouched. Batch 2 money code untouched except the `tx` threading, which changes no totals logic; the F5 `vat: Number(...)` fix is intact.
- Note: files written to the Mac via the file channel arrived with the macOS quarantine flag set; content is unaffected, but the owner may notice it in Finder.

## Deliberately left undone

- **A7:** No launchd/crontab files created on the Mac (owner machine config, out of repo scope); setup sketch is in the owner commands below. No role plumbing to hide the "Run renewals now" button from non-super-admins: the context exposes no role/super-admin flag, and adding one would reach beyond A7. A non-super-admin clicking it gets the batch-1 redirect to `/dashboard` (same as `updateCompany`). The cron route stops at the first company whose run throws (returns 500); later companies are skipped until the next run. Re-running the route covers them.
- **B20:** `renewDomain` / `renewDomainWithSchedule` untouched (they already use `$transaction`; their pre-transaction `generateNextInvoiceNumber` call is a pre-existing race, out of B20 scope). The sync `addDomain` is still exported from the context: only the transfer page used it and that caller was switched, but the Mac file tools match names only, so zero other callers could not be proven. Keeping it is safe now that it toasts, rolls back, and catches rejections instead of swallowing them. No money logic touched.
- **A8:** No archive flow (the audit offers it as an alternative; the task is the clear refusal). No other delete functions touched. No schema change for the orphaned `ReminderLog` / `BusinessEmail` clientId strings (out of scope, needs a product decision). On success the same four collections as before (clients, invoices, domains, subscriptions) are pruned from local state; hosting/VPS/emails/websites/mobile-apps local state was already not pruned optimistically and still refreshes on reload. Unexpected DB errors (e.g. a record created between the count and the delete) still return the raw `String(error)` from the pre-existing catch block.
- Batches 4-5 not started.

## Open verification items (owner terminal only)

Run in `/Users/dipencil/Development/pencil/panel`:

```
cd /Users/dipencil/Development/pencil/panel
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

- `npx tsc --noEmit` is the real verification for the `tx` threading, the lib move, and the new action/route. `pnpm lint` must pass (em-dash check and unused imports are covered here). `pnpm check:money` and `pnpm db:audit` must both pass.
- Cron setup: generate the secret and put it in the panel `.env` (never commit a real value), then smoke-test the route with the dev server running:

```
openssl rand -base64 32
curl -s http://localhost:3000/api/cron/renewals -H "Authorization: Bearer <CRON_SECRET>"
curl -s "http://localhost:3000/api/cron/renewals?companyId=<company-id>" -H "Authorization: Bearer <CRON_SECRET>"
```

- Schedule it (pick one; sketch only, nothing installed). crontab, daily 02:00:

```
0 2 * * * curl -fsS http://localhost:3000/api/cron/renewals -H "Authorization: Bearer <CRON_SECRET>" >> /tmp/panel-cron.log 2>&1
```

- Or a launchd agent at `~/Library/LaunchAgents/com.dipencil.panel-renewals.plist` with `StartCalendarInterval` Hour 2 Minute 0 and `ProgramArguments` `curl -fsS http://localhost:3000/api/cron/renewals -H "Authorization: Bearer <CRON_SECRET>"`, then `launchctl load` it. In production, replace `http://localhost:3000` with the deployed URL. The route only runs while the panel server is up, so the schedule assumes the server is running at that hour.

## Owner test checklist

1. Subscriptions page as super-admin: click "Run renewals now"; expect a toast naming how many renewal invoices were created and how many invoices were marked overdue; lists refresh when something changed.
2. Cron route: with no token expect 401 and nothing runs; with a wrong token expect 401; with the right token expect a JSON summary per company.
3. Overdue marking: set an invoice due date in the past (pending, unpaid), run the trigger, expect its status to become overdue.
4. Auto-renewal: a subscription with autoRenew on and end date within 7 days (or past) and no unpaid invoice linked should get a renewal invoice and an extended end date; one with an unpaid invoice linked should not get a second invoice.
5. Domain creation: create a domain from Domains > New; domain + subscription + invoice should all appear. Force a failure (e.g. submit with a price that fails server-side, or stop MySQL briefly) and confirm the toast shows the server error, no domain appears in the list, and retrying creates exactly one domain.
6. Domain transfer with status Completed: confirm the transfer links to the real domain (not a temp id) and no duplicate domain appears.
7. Client delete with invoices/payments/an active subscription: expect the refusal toast naming the counts and the client still present after reload. Delete a client with none of those: expect "Client deleted." and the client staying gone after reload.

## Files changed (summary)

| File | Change |
| --- | --- |
| `lib/billing/scheduled.server.ts` | New: session-free renewal cores + shared scheduled-billing runner |
| `app/actions/billing/subscriptions.ts` | Renewals delegate to lib cores; new super-admin `runScheduledBillingNow`; `createSubscription` tx threading; unused `computeEndDate` import removed by coordinator |
| `app/api/cron/renewals/route.ts` | New: Bearer CRON_SECRET cron route, all companies or one |
| `lib/billing/billing-utils.ts` | `subscriptionInvoiceLineName` moved here; `generateNextInvoiceNumber` tx parameter |
| `app/dashboard/billing/subscriptions/page.tsx` | "Run renewals now" button + handler; false auto-generation card corrected |
| `.env.example` | `CRON_SECRET` placeholder |
| `app/actions/billing/invoices.ts` | `createInvoice` tx threading |
| `app/actions/services/domains.ts` | `createDomain` in one `$transaction` |
| `context/InvoiceContext.tsx` | `addDomain`/`addDomainAsync` toast + rollback; `deleteClient` server-confirmed; scheduled-run comment |
| `app/dashboard/domains/transfer/page.tsx` | Switched to `addDomainAsync`, links real domain id |
| `app/dashboard/domains/new/page.tsx` | Duplicate failure toast removed |
| `app/actions/clients/clients.ts` | `deleteClient` refuses with counts when financial records exist |
| `app/dashboard/clients/page.tsx` | Delete dialog copy fixed; toasts from context |
| `docs/tasks/panel-fix-scheduled/report.md` | This file |
