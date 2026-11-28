# Verify After Run - Batch 2 (Money Correctness)

- **Date:** 2026-11-26
- **Project:** `/Users/dipencil/Development/pencil/panel`
- **Source:** `docs/tasks/panel-fix-money/report.md` (batch 2) and `docs/tasks/panel-fix-auth/report.md` (batch 1, read first so nothing there was undone)
- **Scope:** verify batch 2 after the owner ran the terminal checks himself and hit errors; find the problems in the changed code and fix them. Batch 3 (scheduled work) is NOT started.
- **Method:** read both batch reports first; uploaded the changed files to a scratch copy and read/grepped them; applied minimal surgical edits with exact-text edits; re-uploaded all 7 edited files, re-read every edited region, confirmed 0 em dash characters (U+2014) in each, and ran a TypeScript transpile (syntax-only) check on all 7 with TypeScript 5.7.3. No terminal access exists on the Mac, so no `tsc`, `lint`, `migrate`, or `dev` run was possible here. Only the owner can run the commands in section 5.
- **Constraints honoured:** no secret value was read, printed, or copied; `.env` and the admin account untouched; strict TypeScript, no `any` added, no `@ts-ignore`, no em dash (U+2014) in any content written; minimal surgical edits only; batch 1 auth code untouched.

## Files checked (read in full or grepped)

- `app/actions/billing/invoices.ts`, `app/actions/billing/payments.ts`
- `app/actions/services/domains.ts`, `app/actions/services/hosting.ts`, `app/actions/services/websites.ts`, `app/actions/services/vps.ts`, `app/actions/services/emails.ts`, `app/actions/services/transfers.ts`, `app/actions/services/mobile-apps.ts`, `app/actions/billing/subscriptions.ts`
- `app/actions/auth/company.ts` (B27 block and batch 1 guards)
- `lib/billing/money.ts`, `lib/billing/currency-utils.ts`, `lib/billing/billing-utils.ts`, `lib/core/types.ts`
- `context/InvoiceContext.tsx` (revenue helpers, `addPayment`, all `mapDb*` functions, data loading)
- `components/invoices/record-payment-dialog.tsx`, `components/invoices/invoice-display.tsx`, `components/invoices/invoice-form.tsx`, `components/invoices/invoices-table.tsx`, `components/invoices/send-invoice-dialog.tsx`, `components/invoices/status-badge.tsx`
- `app/dashboard/billing/invoices/[id]/page.tsx`, `app/dashboard/billing/invoices/page.tsx`, `app/dashboard/billing/dipencil-invoices/[id]/page.tsx`, `app/dashboard/billing/payments/page.tsx`, `app/dashboard/billing/financial-summary/page.tsx`, `app/dashboard/billing/page.tsx`, `app/dashboard/page.tsx`, `app/dashboard/settings/page.tsx`
- `components/dashboard/top-clients.tsx`, `components/dashboard/revenue-chart.tsx`, `components/dashboard/recent-invoices.tsx`
- `scripts/audit-integrity.ts`, `scripts/check-money-logic.ts`, `eslint.config.mjs`
- `prisma/schema.prisma`, `prisma/migrations/20261126210000_money_to_decimal/migration.sql`

## Problems found and fixed

All of F1-F7 are the same root cause: after the Decimal migration and client regeneration, Prisma money fields are `Decimal` objects, not `number`. `tsc` fails on arithmetic and on passing a Decimal where a `number` is typed. These are the errors the owner's `npx tsc --noEmit` run most plausibly reported (his terminal output was not visible from here, so this is the code-level evidence, not a quoted terminal error).

### F1 - `app/actions/billing/invoices.ts:345` (`updateInvoice`, subscription recurring-price sync)

- **Problem:** `(updatedInvoice.subtotal ?? 0) - (updatedInvoice.discountAmount ?? 0)` subtracts two Decimals. `tsc` error: operator `-` cannot be applied to `Decimal`.
- **Fix:** `toMoneyNumber(updatedInvoice.subtotal ?? 0) - toMoneyNumber(updatedInvoice.discountAmount ?? 0)`, and added `toMoneyNumber` to the `lib/billing/money` import (line 7).

### F2 - `app/actions/billing/invoices.ts:399` (`markInvoiceAsPaid`)

- **Problem:** `roundMoney(invoice.total - paidBefore)` subtracts a number from a Decimal before rounding. `tsc` error, and the same shape the batch 2 report listed as a re-check item.
- **Fix:** `roundMoney(toMoneyNumber(invoice.total) - paidBefore)`. The line above it (`roundMoney(alreadyPaid._sum.amount ?? 0)`, line 398) is already safe because `roundMoney` coerces its `MoneyInput` argument.

### F3 - `app/actions/billing/payments.ts:176` (`createPayment`)

- **Problem:** `roundMoney(invoice.total - paidBefore)`, same Decimal subtraction as F2.
- **Fix:** `roundMoney(toMoneyNumber(invoice.total) - paidBefore)`, and added `toMoneyNumber` to the import (line 6).

### F4 - `app/actions/billing/payments.ts:164,265` (`createPayment` / `deletePayment` paid-sums) and `lib/billing/currency-utils.ts`

- **Problem:** both paid-sum loops pass `row.amount` (a Prisma Decimal after migration) into `convertCurrencyWithRates(amount: number, ...)`. The batch 2 coordinator added `Number(amount)` coercion *inside* the function, but the parameter type was still `number`, so `tsc` still rejects the Decimal at the call sites.
- **Fix:** widened the amount parameter to `MoneyInput` in `convertCurrency` (line 14), `sumConverted` entries (line 67), and `convertCurrencyWithRates` (line 115), with `import type { MoneyInput } from './money';` (line 2). `MoneyInput` is `number | string | { toNumber(): number }`, and Prisma Decimal has `toNumber()`, so Decimal is assignable. Type-only import, so no runtime import cycle with `money.ts`. The existing `Number(amount)` coercion inside both functions does the runtime work; this fix makes the types match it. No call-site change needed.

### F5 - `app/actions/services/domains.ts:178` (`createDomain`, initial invoice)

- **Problem:** `vat: company?.taxRate || 0` passes a Decimal into `createInvoice` item input `vat?: number`. `tsc` error: Decimal is not assignable to `number`. (Also note `||` never triggers for a Decimal object, which is always truthy.)
- **Fix:** `vat: Number(company?.taxRate ?? 0)`. The `renewDomain` / `renewDomainWithSchedule` paths (lines 306, 393) were checked and need no change: they pass `taxRate` into `calcTotals` (which takes `MoneyInput`) and straight into Prisma `create` (which accepts Decimal).

### F6 - `app/actions/services/mobile-apps.ts:135` (`getMobileAppStats`)

- **Problem:** `revenue: revenue._sum.amount ?? 0` returns a Decimal from a server action to the client. Apart from the type mismatch, a Decimal must not cross the server-action boundary as-is (see the open item in section 4).
- **Fix:** `revenue: Number(revenue._sum.amount ?? 0)`. No other `_sum` / `aggregate` in the action files returns a money value to the client (only `invoices.ts:394-398`, already safe via `roundMoney`).

### F7 - `scripts/audit-integrity.ts` (the `pnpm db:audit` backstop)

- **Problem:** the script does arithmetic and comparisons directly on Prisma money values: `invoice.subtotal - invoice.discountAmount + invoice.vatAmount`, `Math.abs(expected - invoice.total)`, `value + Number.EPSILON` inside `round2`, `paid > invoice.total + EPSILON`, `paid + EPSILON >= invoice.total`, and `isTwoDecimals(payment.amount)`. After migration these are `tsc` errors, and at runtime `+` on a Decimal string-concatenates, so `pnpm db:audit` would report bogus violations. The batch 2 report listed this as a re-check item and deliberately left it unedited; it is fixed here.
- **Fix:** added a `toNum(value: unknown): number` helper (line 26, `Number(value ?? 0)`), and normalize the fetched rows at the boundary: invoice money fields coerced in a `.map()` after the `findMany` (lines 73-76), payment amounts coerced the same way (line 116). All downstream checks then run on plain numbers. No check logic changed.

### F8 - `app/dashboard/billing/payments/page.tsx:130-139` (dead canonical totals)

- **Problem:** batch 2 computed `totalAllTime`, `totalThisYear`, and `totalThisMonth` "for reuse" but the page renders the search total instead, so the three consts are never read. That is dead code (CONSTITUTION.md, Article V.7) and a likely `pnpm lint` `no-unused-vars` error.
- **Fix:** removed the three consts and their comment block, removed the now-unused `getPaidRevenue` from the `useInvoiceData()` destructure (line 40), and removed the now-unused `getCollectedRevenue` import (line 35). Nothing rendered changes; the search total (`sumConverted`) is untouched.

## Verified OK, no change needed

- `lib/billing/money.ts`: `roundMoney` / `isMoney` / `formatMoney` coerce via `toMoneyNumber`; `getOutstandingRevenue` already uses `toMoneyNumber(invoice.total)`; canonical helpers return `ConvertedTotal` with `null` on missing rates.
- `lib/billing/billing-utils.ts`: `calcTotals` coerces price/discount/vat via `toMoneyNumber`. All renewal paths that use it (`generateInvoiceFromSubscription`, `renewHosting`, `renewDomain*`, `renewSubscription*`) are Decimal-ready.
- `lib/billing/currency-utils.ts` runtime behaviour: `convertCurrency` / `convertCurrencyWithRates` already coerce with `Number(amount)`; `parseExchangeRates` and `sumConverted` present and correct.
- `context/InvoiceContext.tsx`: revenue helpers delegate to the canonical functions with the `ConvertedTotal` / `revenue: number | null` types; every money field in every `mapDb*` function is coerced with `Number(...)` (domain/website/email/VPS/hosting/subscription/invoice/payment/transfer/company/mobile-app); the remaining `as number` casts are non-money fields (storage, RAM, CPU, quantity, ports) and are unaffected by the migration; `addPayment` has the notes fix (`notes: data.notes`, no `notes: data.status` remains) plus the optimistic status refresh with rollback.
- `components/invoices/record-payment-dialog.tsx`: exists, correctly imported and wired by `app/dashboard/billing/invoices/[id]/page.tsx` (button, open state, `InvoiceDisplay` receives that invoice's payments).
- All `ConvertedTotal` callers use `.total` with a null check and show "Rate missing" instead of a wrong total: billing home, Financial Summary, Settings stats, Dashboard monthly revenue, Top Clients, Revenue Chart tooltip. No caller treats the result as a plain number.
- `components/invoices/invoice-display.tsx` and `record-payment-dialog.tsx` do arithmetic on frontend `Invoice` / `Payment` types whose money fields are `number` (via the `InvoiceContext` mappers), so they are safe provided the rows cross the server boundary as numbers (see section 4).
- `prisma/migrations/20261126210000_money_to_decimal/migration.sql`: 19 ALTERs, matching the 19 Decimal fields in `schema.prisma` (0 `Float` left); nullability and defaults match the schema (`taxRate` DECIMAL(5,2) NOT NULL DEFAULT 0, the rest DECIMAL(12,2) with matching NOT NULL / NULL / DEFAULT 0). Sane for MySQL/MariaDB. DOUBLE to DECIMAL(12,2) rounds values with more than 2 decimals; `pnpm db:audit` (step 1 in section 5) is the check for that.
- `scripts/check-money-logic.ts`: pure functions on literal numbers, no DB values, no change needed.
- `app/actions/services/hosting.ts` and `app/actions/billing/subscriptions.ts` renewal paths: Decimal values flow only into `calcTotals` (`MoneyInput`) or Prisma `create` (accepts Decimal). Safe.
- `app/actions/auth/company.ts`: batch 1 super-admin gate, password stripping, and blank-password handling intact; B27 base-currency-clears-rates block present (lines 254-265).
- `WebsiteMigration.dataSize`: no code usage found outside schema/migration (display only, no arithmetic).
- No em dash (U+2014) in any file edited here; verified 0 in all 7 edited files after the edits.

## Open item: Decimal values crossing the server-action boundary

- **What:** after the migration and client regeneration, query actions return raw Prisma rows that contain Decimal fields: `getAllInvoices`, `getInvoiceById`, `getInvoicesByClient`, `getOverdueInvoices`, `getAllPayments`, `getAllSubscriptions`, `getAllDomains`, `getAllHosting`, `getAllVPS`, `getAllEmails`, `getAllWebsites`, `getAllMobileApps`, `getAllTransfers`, `getCompanies` / `getCompany` (`taxRate`), and mutation returns (`createInvoice`, `updateInvoice`, `markInvoiceAsPaid`, `duplicateInvoice`, `generateInvoiceFromSubscription`, `createPayment`, renewals, `createDomain`, and the other create/update returns). `InvoiceContext` loads all of these at startup and maps them with `mapDb*`, but the mapping runs on the client *after* the rows cross the server-action boundary.
- **Why it matters:** Prisma Decimal objects are not serializable across the React Server Action boundary or as Client Component props. Published evidence for this exact stack (Next.js 16 + React 19 + Prisma 7) reports silent failures, `undefined` return values, hydration mismatches, and "Only plain objects" errors. `tsc` does not catch this, and `pnpm dev` starting proves nothing about it.
- **Smoke test (owner, after the commands in section 5):** restart dev, open the Dashboard and Billing > Invoices. If the lists load with real numbers, the boundary is fine and nothing more is needed. If lists come back empty, show `undefined`, or the browser/terminal shows a Decimal / "Only plain objects" serialization error, stop and report it: the fix is a recursive `serializeDecimals` helper (convert Decimal-like values to plain numbers) applied at each action return listed above, or equivalent serialization at the Prisma client level. That is a systematic change across many return sites and was deliberately not done blind here, without a failing smoke test to verify against.
- **Also unknown from the file side:** whether `pnpm db:migrate` actually applied `20261126210000_money_to_decimal` (the migration folder exists; the live DB state needs `prisma migrate status`). If it did not apply, the client is still Float, F1-F7 are prophylactic, and the serialization item does not apply yet.

## Still needs the owner's terminal (exact commands)

Run in `/Users/dipencil/Development/pencil/panel`:

```
cd /Users/dipencil/Development/pencil/panel
npx prisma migrate status
npx tsc --noEmit
pnpm check:money
pnpm lint
pnpm db:audit
pnpm dev
```

- `npx prisma migrate status` confirms whether `20261126210000_money_to_decimal` is applied. If it is not, run `pnpm db:migrate` first (after the `pnpm db:audit` pre-check for `>2 decimals` rows, per the batch 2 report), then re-run the checks above.
- `npx tsc --noEmit` is the real verification for F1-F7: it must pass with no errors. If it reports any remaining Decimal error, paste the exact error; the fix is the same pattern used here (`toMoneyNumber(...)` / `Number(...)` at the arithmetic or call site).
- `pnpm check:money` and `pnpm db:audit` must both pass. `pnpm lint` must pass (the em-dash check and the unused-vars fix in F8 are covered here).
- Then the smoke test from section 4, plus the batch 2 test checklist items 1-8 in `docs/tasks/panel-fix-money/report.md` (partial payment flow, cross-currency payment, rate removal, base-currency change, 19.99 at 14% renewal giving vat 2.80 / total 22.79).

## Files changed in this verification pass

| File | Change |
| --- | --- |
| `app/actions/billing/invoices.ts` | F1 (line 345), F2 (line 399), `toMoneyNumber` import |
| `app/actions/billing/payments.ts` | F3 (line 176), `toMoneyNumber` import |
| `lib/billing/currency-utils.ts` | F4: amount params widened to `MoneyInput` (lines 2, 14, 67, 115) |
| `app/actions/services/domains.ts` | F5 (line 178): `vat: Number(company?.taxRate ?? 0)` |
| `app/actions/services/mobile-apps.ts` | F6 (line 135): `revenue: Number(...)` |
| `scripts/audit-integrity.ts` | F7: `toNum` helper + boundary normalization of fetched invoices/payments |
| `app/dashboard/billing/payments/page.tsx` | F8: removed unused canonical totals, `getPaidRevenue` destructure, `getCollectedRevenue` import |
| `docs/tasks/panel-fix-money/verify-after-run.md` | This file |
