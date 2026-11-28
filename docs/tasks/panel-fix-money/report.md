# Panel Fix Batch 2 - Money Correctness (A6, A9, B26, B23, B27, B28, B19, B7)

- **Date:** 2026-11-26
- **Project:** `/Users/dipencil/Development/pencil/panel`
- **Source:** `docs/tasks/panel-full-audit/report.md`, ordered fix list item 2 (money correctness), plus `docs/tasks/panel-fix-auth/report.md` (batch 1, read first so nothing there was undone or duplicated)
- **Scope:** batch 2 only. Batches 3-5 (scheduled work, email, structural debt) are not started.
- **Method:** four parallel workers, one per area, each reading the cited files before editing. The coordinator then re-read every shared file the workers touched concurrently and verified the edits compose (see Verification). No terminal access exists on the Mac, so no `tsc`, `lint`, or test run was possible; that is an open verification item below.
- **Constraints honoured:** no secret value was read, printed, or copied; the existing admin account and its password were not changed; strict TypeScript, no `any` added, no `@ts-ignore`, no em dash (U+2014) in first-party content; minimal surgical edits only; auth code from batch 1 untouched except the one `updateCompany` addition B27 genuinely needed (its super-admin gate, password stripping, and blank-password handling were verified intact).
- **Line numbers:** as reported by each worker at verification time, plus the coordinator's own re-reads.

## Canonical definitions implemented (B26)

All revenue/outstanding figures in the panel now use one definition, in `lib/billing/money.ts`:

- **Collected revenue** = SUM of `completed` payments only, each converted to `company.currency`. Failed and refunded payments never count.
- **Outstanding** = SUM over invoices of `max(0, total - paid)`, where `paid` = that invoice's completed payments converted to the *invoice* currency. A partial invoice contributes only its unpaid remainder, never its full total.
- **Monthly collected** = collected revenue grouped by payment month, last 6 months, cents kept (`roundMoney`, no more `Math.round`).
- All three return `ConvertedTotal = { total: number | null; missingCurrencies: string[] }` - `total` is `null` when a needed rate is missing, so callers show "rate missing" instead of a wrong total.

## A6 / A9 - Partial payments can now be recorded and are visible

Why: a client paying in instalments could not be recorded except as fully paid, and a partially-paid invoice showed Amount Due = the full total.

- `components/invoices/record-payment-dialog.tsx` (new, 176 lines) - "Record payment" dialog wired to the existing `addPayment` context function: amount, method (card/cash/bank), date (defaults to today), notes. Client-side validation: amount must be > 0 and not more than the remaining balance (same 0.005 tolerance as the server guard); submit is disabled and an inline error shown otherwise. Header shows the remaining balance and already-paid amount.
- `app/dashboard/billing/invoices/[id]/page.tsx` - "Record payment" button in the toolbar (hidden once the invoice is paid); passes that invoice's payments to `InvoiceDisplay`; renders the dialog.
- `components/invoices/invoice-display.tsx` - New optional `payments?: Payment[]` prop (callers without it behave as before). `paidAmount` = sum of completed payments; `amountDue = total - paidAmount` (0 when paid, clamped at 0, rounded to cents). The Payments row now shows the actual paid amount instead of `-`. Header status shows `PARTIALLY PAID` in amber when `paymentStatus === 'partial'`.
- `components/invoices/status-badge.tsx` - Added `'partial'` state, amber styling, label "Partial".
- `app/dashboard/billing/invoices/page.tsx` - `getStatusBadge` shows an amber "Partial" badge for partial invoices instead of "Pending" (checked after Paid, before Overdue). The hidden PDF-export render now also receives that invoice's payments, so a PDF downloaded from the list shows the correct Amount Due.
- `app/dashboard/billing/dipencil-invoices/[id]/page.tsx` - Passes that invoice's payments to `InvoiceDisplay` (display/print/PDF correctness only; no Record-payment button there, out of scope).
- `lib/core/types.ts:113` - `Invoice.paymentStatus` is now `'paid' | 'partial' | 'unpaid'` (was `'paid' | 'unpaid'`). `:445` - added `notes?: string` to `Payment` (was missing, so notes could not be carried through the context type).
- `context/InvoiceContext.tsx:1782-1841` (`addPayment`) - Fixed the B43 notes bug: `notes: data.status` is now `notes: data.notes`. The invoice's `paymentStatus`/`status` is now refreshed locally: optimistic update on submit, re-confirmed from the server-returned payment amount, rolled back with an error toast if the server rejects it. Derivation mirrors the server rule (paid within 0.005 of total = paid, else partial; `status` only flips to `'paid'` when fully paid). `mapDbPayment` (:552) now keeps `notes` from the server row so notes survive reload. Note: the server returns only the payment row, not the updated invoice, so the invoice status is recomputed locally from the paid total.
- `lib/billing/export-invoice-pdf.ts` - Read, confirmed it screenshots `#invoice-content`, so the corrected Amount Due / Payments / PARTIALLY PAID flow into the PDF automatically. **Not changed.**
- Deliberately left undone: no Record-payment form on the payments page. Recording is invoice-anchored (needs an invoice, its remaining balance and client); the payments page is a history list with no invoice context, so adding it there would need an invoice picker. The dialog lives on the invoice detail page, where it belongs. Totals math, `calcTotals`, and the "Mark as Paid" path untouched, except the notes bug that lived in `addPayment`.

## B26 - One canonical revenue/outstanding definition

Why: collected/outstanding was computed three different, mutually inconsistent ways, with no currency conversion anywhere in stats.

- `lib/billing/money.ts` - Added `ConvertedTotal`, `getPaidForInvoice`, `getCollectedRevenue`, `getOutstandingRevenue`, `getMonthlyCollectedRevenue` (see canonical definitions above).
- `context/InvoiceContext.tsx` - `getTotalRevenue`/`getPaidRevenue` now both return canonical collected (both names kept for existing callers); `getPendingRevenue` returns canonical outstanding; `getMonthlyRevenue` returns monthly collected with cents. Context type updated to `ConvertedTotal` / `revenue: number | null`.
- `app/dashboard/billing/financial-summary/page.tsx` - All-time/year/month totals and outstanding use the canonical helpers. Revenue by Service now sums completed payments joined to their invoice (converted, missing-rate payments excluded and listed) instead of paid-invoice totals. Recent-payments rows now show each payment's own currency. KPI values show "Rate missing" when a rate is absent.
- `app/dashboard/settings/page.tsx` - Stats use canonical collected/outstanding (Quick Revenue box and System Stats & Logs tab). Previously "Paid" summed paid-invoice totals and outstanding summed full totals of unpaid invoices.
- `app/dashboard/page.tsx` - Pending count is now `paymentStatus !== 'paid'` (partial counts as pending); `RevenueChart` gets `currency={company?.currency}`; `TopClients` gets `payments` + `company`.
- `app/dashboard/billing/page.tsx` - No more hardcoded `'USD'` (only the `|| 'USD'` fallback remains): Total Revenue, collected/pending bars and amounts use the company currency; recent-payment rows use each payment's own currency.
- `components/dashboard/top-clients.tsx` - Ranks by collected revenue (completed payments, converted) when payments + company are provided; clients whose total cannot convert sort last and show "Rate missing"; falls back to invoiced totals for callers without payment data.
- `components/dashboard/revenue-chart.tsx` - New `currency` prop; tooltip uses `formatCurrency(value, currency)` instead of hardcoded `$`, "Rate missing" for unconvertible months.
- `app/dashboard/billing/payments/page.tsx` - Year/month totals now use `getCollectedRevenue` (completed only, converted); `totalAllTime` is the canonical `getPaidRevenue()`. Note: the canonical totals are computed for reuse; the page renders the search total line (see B28), not these totals, in its current layout.
- Deliberately left undone: MRR/ARR and subscription margin in Financial Summary still sum subscription prices raw in mixed currencies. Those are price run-rates, not collected/outstanding; converting them is a separate decision. The payments-page Refunds tab legitimately totals refunded payments, so completed-only was not forced there.

## B23 - Cross-currency payments are converted before comparing

Why: `createPayment` compared a payment amount in one currency directly against an invoice total in another, and the paid-sum aggregated amounts regardless of currency.

- `app/actions/billing/payments.ts:128-172` (`createPayment`) - The entered amount (in the input currency, or the company base currency when none is given) is converted to the invoice currency with `convertCurrencyWithRates` before the overpayment check, and the payment is **stored in the invoice currency**. If the rate is missing, the payment is rejected with a clear error naming both currencies and pointing to Settings, Currency & Rates. The paid-sum inside the transaction now converts each completed payment to the invoice currency instead of the raw `_sum` aggregate (also used for the post-create status).
- `app/actions/billing/payments.ts:242-275` (`deletePayment`) - Same conversion-aware recompute applied: deleting a payment can no longer misstate the invoice status because of an unconverted legacy payment. Consequence to know: `deletePayment` now throws (rolling back the delete) if a legacy payment on the invoice cannot be converted because its rate is missing. That surfaces a real data problem rather than mis-stating the status, but a delete can now fail for that reason until the rate is set.
- `lib/billing/currency-utils.ts:83,108` - Added `parseExchangeRates` (parses the company row's JSON rates string, never throws) and `convertCurrencyWithRates` (strict rate-table conversion returning `null` when a rate is missing, for server code that only has parsed rates).
- Deliberately left undone: **no FX-rate field on the Payment model.** `prisma/schema.prisma` has no field for it, and adding one needs a migration (out of scope for this batch). Per the fix, payments are converted and stored in the invoice currency instead; the FX rate itself is not recorded.

## B27 / B28 - Currency conversion no longer fails silently

Why: changing the base currency silently corrupted all stored rates, and a missing rate was treated as 1:1.

New `convertCurrency` contract (`lib/billing/currency-utils.ts`): `convertCurrency(amount, from, to, company): number | null`. Returns `null` when the amount is non-finite, or when any rate the conversion needs is missing, zero, or non-finite. Same-currency conversion still returns the amount with no rate needed. There is no `|| 1` fallback anywhere anymore. New helper `sumConverted(entries, to, company): { total: number | null; missingCurrencies: string[] }` sums mixed-currency amounts; `total` is `null` and the offending currencies are listed when any conversion fails.

- `lib/billing/currency-utils.ts` - `convertCurrency` rewritten to the contract above (rate validated finite and > 0 via a `rateFor` helper); added `sumConverted`. All 3 call sites were found and updated (invoice form, invoices search total, payments search total - verified by reading each candidate file; `InvoiceContext.tsx`, financial-summary, billing home, dashboard, invoice-display, send-invoice-dialog, invoices-table, revenue-chart, top-clients, recent-invoices, export-invoice-pdf contain no `convertCurrency` calls).
  - Invoice form: the currency switch is refused entirely (prices and currency label stay as they were) plus a destructive toast naming the missing pair and pointing to Settings, Currency & Rates.
  - Invoices/payments search totals: the "Total pricing" line is replaced by a red "Total unavailable: exchange rate missing for {CUR}. Set it in Settings, Currency & Rates." line (same `*-search-total` id, so the search input's `aria-describedby` still resolves).
- `components/invoices/invoice-form.tsx` - Currency change refuses the switch with a destructive toast when any item conversion returns `null`; prices are never left unconverted under a new label.
- `app/dashboard/billing/invoices/page.tsx` - Search total now uses `sumConverted`; shows the red "rate missing" message instead of a silent 1:1 total.
- `app/dashboard/billing/payments/page.tsx` - Same change as the invoices page.
- `components/settings/currency-converter.tsx` - Rates state is `Record<string, number | undefined>`; clearing a field deletes the key (never saves 0); input shows `rates[curr] ?? ''` so a stored 0 displays as `0` instead of blank; save validates every filled rate is finite and > 0, refuses with a toast naming the invalid currencies, marks those fields with a red border and per-field error text; only defined rates are sent to `onUpdateRates`.
- `app/actions/auth/company.ts` (B27 block ~261-274) - In `updateCompany`, when the submitted `currency` differs from the stored company currency and the call carries no explicit `exchangeRates`, stored `exchangeRates` is set to `null` (cleared; the column is `String? @db.Text` JSON, and `mapDbCompany` already maps null to `{}`, so the cleared state propagates to local state via the server response). An explicit `exchangeRates` payload in the same call is respected as-is. Batch 1's super-admin gate, password stripping, and blank-password handling in this file were verified intact.
- `components/settings/company-tab.tsx` - Picking a different currency shows an amber warning under the select that saved rates will be cleared and Generate Rates must be pressed afterwards; after a successful save with a changed currency, a toast repeats the notice.
- `app/api/exchange-rates/route.ts` - `fetchLiveRates` now returns `{ data, source }` with the hostname that actually answered, and the response reports it instead of the hardcoded `'exchangerate-api.com'`.
- Generate Rates after a base change, verified: `handleGenerate` fetches `/api/exchange-rates?base=${baseCurrency}` where `baseCurrency = company.currency || 'USD'`, so after a base-currency save the context's reconciled `company` makes Generate fetch rates for the new base. No change needed there.
- Deliberately left undone: no automatic re-fetch of rates on base change; the chosen fix is clear + force Generate Rates. No server-side validation of `exchangeRates` values in `updateCompany` - validation lives in the converter UI. A caller bypassing the UI could still persist a 0/negative rate; `convertCurrency` now treats those as missing (returns `null`) instead of 1:1, so the damage is a visible error, not a wrong amount. Edge case noted, not fixed: if the user is mid-edit in the Currency & Rates tab (dirty) when the base currency is changed elsewhere, the converter's sync effect skips the update and the stale fields linger until refresh.

## B19 - Renewal VAT now routes through `calcTotals`

Why: two renewal paths computed VAT by hand with no rounding (19.99 at 14% stored vat 2.7986 / total 22.7886).

- `app/actions/billing/invoices.ts` (`generateInvoiceFromSubscription`, ~504-511, ~523-526) - Replaced `vatAmount = subscription.price * (taxRate / 100)` with `calcTotals([{ price: subscription.price, quantity: 1, discount: 0, vat: taxRate }])`; the invoice create now stores subtotal/discountAmount/vatAmount/total from `totals`. 19.99 at 14% now stores vat 2.80 / total 22.79. No new import needed (`calcTotals` was already imported).
- `app/actions/services/hosting.ts` (`renewHosting`, ~386-393, ~416-419) - Same change; same rounding fix for hosting renewals. `calcTotals` was already imported.
- Other renewal paths checked, left alone (already correct): `renewDomain` and `renewDomainWithSchedule` (`app/actions/services/domains.ts`), `renewSubscription` and `renewSubscriptionWithSchedule` (`app/actions/billing/subscriptions.ts`, auto-renew calls `renewSubscription`), `renewHostingWithSchedule` (`hosting.ts:300`), and `createInvoice`/`updateInvoice` (`invoices.ts:187,269`). VPS, Email, Website and MobileApp action files have no renew function at all (renewals go through subscriptions). Final files contain zero remaining `* (taxRate / 100)`, `vatAmount =`, or `price + vatAmount` hand-computation in `invoices.ts` / `hosting.ts`.

## B7 - Decimal migration: prepared, NOT run

Why: all money is `Float` (DOUBLE in MySQL); rounding is only policed by a script.

### Code changes (Decimal-tolerant, backward-compatible with the current Float client)

- `lib/billing/money.ts` - Added `MoneyInput = number | string | { toNumber(): number }` and `toMoneyNumber(value: unknown): number` (null/undefined/non-numeric become 0; `Number(n) === n` on plain numbers, so current behaviour is unchanged). `roundMoney`, `isMoney`, `formatMoney` now take `MoneyInput` and coerce via `toMoneyNumber` first. This matters because `Number.isFinite(Decimal)` is false, so the old `roundMoney` would have returned 0 for a Decimal.
- `lib/billing/billing-utils.ts` - `calcTotals` signature widened to `{ price: MoneyInput; quantity: number; discount: MoneyInput; vat: MoneyInput }[]`; each item's price/discount/vat is coerced with `toMoneyNumber` before arithmetic. Every renewal/invoice path that already uses `calcTotals` is Decimal-ready, including the two B19 fixes above.
- `context/InvoiceContext.tsx` - All money `as number` casts in the `mapDb*` functions replaced with `Number(... ?? 0)`: domain price (338), website plan price (370), email price (391), VPS price (408), hosting price (439), subscription price (459), invoice item price/discount/vat (487-489), invoice subtotal/discountAmount/vatAmount/total (525-528), payment amount (547), transfer price (567), company taxRate (720), mobile-app price (739). After regeneration, Decimal objects are converted to plain numbers at the boundary instead of leaking into frontend state (where `+` on a Decimal would string-concatenate). No money `as number` cast remains in the map functions. `mapDbSubscription.providerPrice` already used `Number()` and was left alone.
- Coordinator fix (during verification): `convertCurrency` and `convertCurrencyWithRates` in `lib/billing/currency-utils.ts` now coerce the amount with `Number(amount)` before the `Number.isFinite` check. Without this, `createPayment`/`deletePayment` would break after the Decimal migration: their paid-sums pass Prisma `row.amount` (a Decimal object after regeneration) into `convertCurrencyWithRates`, and `Number.isFinite(Decimal)` is false, so every payment on an invoice with existing payments would be rejected as "no exchange rate". The coercion is a no-op for plain numbers today.

### Migration files prepared (nothing has run)

- `prisma/schema.prisma` - All 19 Float fields converted, same line numbers, zero `Float` left: `Company.taxRate` (line 76) to `Decimal @db.Decimal(5, 2) @default(0)`; service `price` fields (lines 211, 244, 268, 307, 335, 399), `Website.planPrice` (366), `Subscription.price` / `providerPrice?` (437/439), `Invoice` subtotal/discountAmount/vatAmount/total (486-489), `InvoiceItem` price/discount/vat (519-521), `Payment.amount` (529), `WebsiteMigration.dataSize` (601) to `Decimal @db.Decimal(12, 2)` (defaults/nullability preserved). `dataSize` is not money (migration size), but was in the B7 field list, so it was converted the same way.
- `prisma/migrations/20261126210000_money_to_decimal/migration.sql` (new, 20 lines, 19 ALTERs) - Follows the existing migration style (`-- AlterTable` + backticked `ALTER TABLE ... MODIFY COLUMN ...`), timestamp chosen after the latest migration (`20261125192139_add_must_change_password`). Each statement preserves the init migration's nullability/default, e.g. `ALTER TABLE \`Company\` MODIFY COLUMN \`taxRate\` DECIMAL(5, 2) NOT NULL DEFAULT 0;`.
- **State this plainly: the migration has NOT run and the Prisma client has NOT been regenerated.** `schema.prisma` now says Decimal, but the generated client on the Mac is still the old Float client and the database columns are still DOUBLE. The running app is unaffected today: all code edits are no-ops on plain numbers, and the DB is untouched until the owner runs the commands below.

### Exact owner commands (run on the Mac, in `/Users/dipencil/Development/pencil/panel`)

Correction to the usual wording: **`pnpm verify` does not exist in this repo** - `package.json` has no `verify` script. Use `npx tsc --noEmit` instead.

```bash
cd /Users/dipencil/Development/pencil/panel
# 0. Back up the database first (mysqldump of dipencil_panel) and keep the backup.
# 1. Pre-check: existing rows must have no >2-decimal money values, or the
#    DOUBLE -> DECIMAL conversion can fail in MySQL/MariaDB strict mode.
pnpm db:audit
# 2. Apply the prepared migration (also regenerates the Prisma client).
pnpm db:migrate
# 3. Verify.
npx tsc --noEmit
pnpm check:money
pnpm lint
pnpm db:audit
# 4. Restart dev and smoke-test.
pnpm dev
```

**If `pnpm db:migrate` fails:** stop immediately. Do NOT run `prisma migrate reset`, `db:push`, or `db:reset`, do NOT delete the migration folder, keep the backup, and report the exact error to us. If `pnpm db:audit` (step 1) reports `>2 decimals` rows, those rows must be rounded/fixed first (they predate the B19 fix) before migrating. Also check stored values fit DECIMAL(12,2) (max 9,999,999,999.99) and taxRate fits DECIMAL(5,2) (max 999.99); `WebsiteMigration.dataSize` values with more than 2 decimals would be rounded by the conversion.

### Code spots to re-check after client regeneration

`npx tsc --noEmit` after step 2 will flag most of these; fix by wrapping the Decimal value with `toMoneyNumber(...)` / `Number(...)` before arithmetic:

- `app/actions/billing/invoices.ts` - `markInvoiceAsPaid`: `invoice.total - paidBefore` (subtraction happens before `roundMoney`, so a raw Decimal reaches `-`); `updateInvoice`: recurring-price calc `(updatedInvoice.subtotal ?? 0) - (updatedInvoice.discountAmount ?? 0)`. (`duplicateInvoice` and the B19 item `price: subscription.price` only pass values into Prisma create, which accepts Decimal - fine.)
- `app/actions/billing/payments.ts` - `createPayment`: `roundMoney(invoice.total - paidBefore)` (same subtraction-before-rounding pattern); `deletePayment`: same shape. The `roundMoney(aggregate._sum.amount ?? 0)` calls are already safe via `MoneyInput`.
- `app/actions/services/domains.ts` - `createDomain`: `vat: company?.taxRate || 0` is passed into typed `createInvoice` input (`vat?: number`), so a Decimal `taxRate` will be a type error there; wrap with `Number(...)`. (The `renewDomain*` paths pass `vat: taxRate` straight into Prisma create - fine.)
- `app/actions/services/mobile-apps.ts` - `getMobileAppStats`: `revenue._sum.amount ?? 0` will be a Decimal returned to the client; coerce it.
- `scripts/audit-integrity.ts` - **will false-alarm after regeneration if untouched**: it does `value + Number.EPSILON` and `invoice.total + EPSILON`, where `+` on a Decimal string-concatenates. Needs `Number(...)` coercion in `round2`/`isTwoDecimals` and the paid/total comparisons. Deliberately not edited (kept as the backstop), but it needs that small pass or `pnpm db:audit` will report bogus violations.
- `context/InvoiceContext.tsx` - revenue helpers (`getTotalRevenue`/`getPaidRevenue`/`getPendingRevenue` and the monthly rollup) are safe only because `mapDbPayment`/`mapDbInvoice` now coerce to numbers - confirm they still receive numbers. Also verify `createPayment`/`createInvoice` return values still arrive in the client as numbers (server-action serialization of Decimal) at the `amount: data.amount` / payment-status call sites.
- Not fully surveyed: any server component that passes Prisma invoice/payment/subscription rows directly to a client component without going through the `InvoiceContext` mappers, and all `WebsiteMigration.dataSize` usages (display is fine; arithmetic needs a check). `scripts/check-money-logic.ts` (pure functions on literal numbers), `lib/billing/invoice-utils.ts` (frontend `number` types), `lib/core/types.ts` (frontend types stay `number`), and `lib/db/prisma.ts` need no change.

## Coordinator verification (concurrent-edit composition)

Four workers edited the same project at the same time. The coordinator re-read every file more than one worker touched and confirmed the edits compose with no duplication, no lost change, and no conflicting logic:

- `app/dashboard/billing/invoices/page.tsx` - `sumConverted` import appears once; search total uses `sumConverted` with the red "rate missing" message; `getStatusBadge` has the amber Partial branch; the hidden PDF render receives that invoice's payments. All three workers' changes present exactly once.
- `app/dashboard/billing/payments/page.tsx` - canonical year/month totals via `getCollectedRevenue` plus the `sumConverted` search total, both present.
- `context/InvoiceContext.tsx` - `addPayment` refresh + notes fix, canonical revenue helpers, and the `Number(...)` money coercions in `mapDb*` all present in disjoint regions; the B7 worker diffed before/after and confirmed the payment-status changes intact.
- `lib/billing/money.ts` - canonical revenue helpers and the Decimal `toMoneyNumber`/`MoneyInput` helpers coexist; `getOutstandingRevenue` uses both.
- `lib/billing/currency-utils.ts` - strict `convertCurrency`/`sumConverted` plus `parseExchangeRates`/`convertCurrencyWithRates` coexist; plus the coordinator's Decimal coercion fix (see B7).
- `lib/core/types.ts` - `'partial'` in `Invoice.paymentStatus` and `notes?: string` on `Payment` present.
- `app/actions/auth/company.ts` - batch 1's super-admin gate, password stripping, and blank-password handling intact; B27 clear-rates block added below them.
- `prisma/schema.prisma` - Invoice money fields verified Decimal; migration file verified in place (`prisma/migrations/20261126210000_money_to_decimal/migration.sql`, 19 ALTERs).
- New files verified in place: `components/invoices/record-payment-dialog.tsx`, `prisma/migrations/20261126210000_money_to_decimal/migration.sql`.
- One worker recorded a failed `exec` (exit code 1) during its run; its work was verified by re-reading, and no `tsc`/`lint` run exists for any part of this batch, so the owner must run the checks below.

## Deliberately NOT changed / left undone (batch scope)

- No `tsc` / `lint` / test run: no terminal access exists on the Mac. Verification was re-reading every changed file. The owner must run `npx tsc --noEmit` and `pnpm lint` on the Mac.
- The Decimal migration has NOT run (see B7 above); the schema file and migration SQL are prepared only.
- No FX-rate field on Payment (see B23); payments are stored in the invoice currency instead.
- MRR/ARR and subscription margin in Financial Summary still sum raw subscription prices (see B26).
- No Record-payment form on the payments page (see A6/A9); no FX-rate recording; no automatic re-fetch of rates on base change (see B27/B28).
- `scripts/audit-integrity.ts` deliberately not edited (see B7 re-check list).
- No auth code touched except the B27 `updateCompany` addition; no totals math changed except B19; no invoice display changed except A9; `deleteUser`/`deleteRole` guards from batch 1 follow-up are still open (not batch 2 scope).

## Risks / follow-ups for the parent

- **Return-type change:** `getTotalRevenue`/`getPaidRevenue`/`getPendingRevenue` changed from `() => number` to `() => ConvertedTotal`, and monthly `revenue` is now `number | null`. Every caller found was updated, but no content grep is possible on the Mac, so **run `tsc` on the Mac and check for any other caller** treating them as numbers - it will fail loudly at compile time, not silently.
- **`deletePayment` can now fail** for a legacy unconvertible payment (see B23): it throws and rolls back the delete until the missing rate is set.
- **Optimistic payment status** in `addPayment` uses the entered amount briefly before the server confirms; if the payment currency differs from the invoice currency, the optimistic status can be wrong for a moment, then corrected from the server response (which is in invoice currency).
- **Invoice display paid amount** sums stored payment amounts as-is; this is correct for all payments recorded after B23 (stored in invoice currency). A legacy invoice with payments stored in different currencies could misstate the displayed paid amount; the server-side invoice status remains authoritative.
- `pendingInvoices` on the dashboard is computed but never rendered (dead local); fixed anyway per the audit.

## Test checklist for the owner

Run on the Mac, in the panel folder (restart the dev server first so the new code loads, then run `npx tsc --noEmit` and `pnpm lint` and fix any new type errors first):

1. Open an unpaid client invoice, click **Record payment**, enter an amount smaller than the total (e.g. half), pick a method/date, add a note, submit. Confirm **Amount Due drops** by the paid amount, the **Payments row shows the paid amount**, and the header reads **PARTIALLY PAID**. Go back to **Invoices** list: confirm that invoice's badge is amber **Partial**, not Pending. Reload: confirm the partial state persists and the payment appears in Payment History; then record the remaining balance and confirm the invoice flips to **Paid**.
2. With rates set (Settings, Currency & Rates), open Dashboard, Billing, Financial Summary, and Settings, System Stats & Logs: Total/Collected Revenue and Outstanding must agree on all three pages. Record a partial payment and confirm Outstanding drops by only the paid part (not to zero, not by the full total).
3. Create an invoice in EGP (e.g. 500 EGP), then record a $100 payment against it: it must be accepted only if $100 converts to less than the remaining balance, and the remaining balance shown afterwards must be in EGP and reflect the converted amount (invoice is `partial`, not `paid`).
4. Remove one currency's rate in Settings, then record a payment in that currency and reload Financial Summary: the payment must be rejected with the "no exchange rate" error, and the summary must show "Rate missing" instead of a wrong total. On the dashboard, check Top Clients order matches collected (paid) amounts, not invoice totals, and hover the revenue chart: tooltips must show the company currency, not `$`, with cents preserved.
5. Clear a rate and save: Settings, Currency & Rates, clear one rate field, Update Rates. It must save with that rate removed (field stays blank after reload). Then type `0` in a rate field, Update Rates. It must be refused with an error naming the currency, and the field must show red with an inline message.
6. Change base currency: Settings, Client Invoices, change Default Currency (e.g. USD to EGP). A warning must appear under the select before saving; after saving, a toast must say rates were cleared, and Currency & Rates must show empty fields. Press Generate Rates - it must fill rates for the new base (e.g. `1 EGP = ...`), not the old one.
7. With a rate missing, open an invoice in a currency needing that rate and change its currency in the form. The switch must be refused with an "Exchange rate missing" toast and prices must stay unchanged. On Invoices/Payments, search for an invoice/payment in the currency with the missing rate - the total line must read "Total unavailable: exchange rate missing for ...", never a plain amount. Regression: with all rates set, change an invoice's currency - prices must convert and toast "Currency Converted"; search totals must show a normal converted total.
8. B19 (can test now, before the migration): set a company tax rate to 14%, give a subscription/hosting a price of 19.99, run a subscription renewal and a hosting renewal. Confirm the created invoice shows subtotal 19.99, vatAmount 2.80, total 22.79 (and `total == subtotal - discountAmount + vatAmount` exactly). Repeat for a domain renewal as a control (was already correct). Then run `pnpm db:audit` - no `>2 decimals` complaints for the new invoices.
9. Decimal (only after running the commands in B7 above): `npx tsc --noEmit` passes (after fixing any spots from the re-check list it flags), `pnpm check:money` passes, `pnpm db:audit` passes, and the same 19.99/14% renewal still produces 2.80 / 22.79.

## Files changed (summary)

| File | Change |
| --- | --- |
| `components/invoices/record-payment-dialog.tsx` | New Record Payment dialog wired to `addPayment` |
| `app/dashboard/billing/invoices/[id]/page.tsx` | Record payment button; passes payments to `InvoiceDisplay` |
| `components/invoices/invoice-display.tsx` | `payments` prop; Amount Due = total - paid; PARTIALLY PAID header |
| `components/invoices/status-badge.tsx` | Added `partial` state |
| `app/dashboard/billing/invoices/page.tsx` | Partial badge; search total via `sumConverted`; PDF render gets payments |
| `app/dashboard/billing/dipencil-invoices/[id]/page.tsx` | Passes payments to `InvoiceDisplay` |
| `lib/core/types.ts` | `'partial'` in `Invoice.paymentStatus`; `notes?` on `Payment` |
| `context/InvoiceContext.tsx` | `addPayment` notes fix + local invoice-status refresh; canonical revenue helpers; `Number(...)` money coercions in `mapDb*` |
| `lib/billing/money.ts` | Canonical revenue helpers; `MoneyInput` / `toMoneyNumber`; `roundMoney`/`isMoney`/`formatMoney` Decimal-tolerant |
| `lib/billing/currency-utils.ts` | Strict `convertCurrency` (null, never 1:1); `sumConverted`; `parseExchangeRates`; `convertCurrencyWithRates`; coordinator Decimal coercion fix |
| `lib/billing/billing-utils.ts` | `calcTotals` takes `MoneyInput`, coerces via `toMoneyNumber` |
| `app/actions/billing/payments.ts` | `createPayment` converts to invoice currency before overpayment check, stores in invoice currency; `deletePayment` conversion-aware recompute |
| `app/dashboard/billing/financial-summary/page.tsx` | Canonical totals/outstanding; Revenue by Service from completed payments |
| `app/dashboard/settings/page.tsx` | Stats use canonical collected/outstanding |
| `app/dashboard/page.tsx` | Pending counts partial; currency passed to chart and TopClients |
| `app/dashboard/billing/page.tsx` | No hardcoded USD; company currency used |
| `components/dashboard/top-clients.tsx` | Ranks by collected revenue |
| `components/dashboard/revenue-chart.tsx` | `currency` prop; tooltip uses company currency |
| `app/dashboard/billing/payments/page.tsx` | Year/month totals canonical; search total via `sumConverted` |
| `components/invoices/invoice-form.tsx` | Currency switch refused when a conversion returns null |
| `components/settings/currency-converter.tsx` | No zero rates persisted; save validates rates > 0 |
| `app/actions/auth/company.ts` | B27: base-currency change clears stored rates |
| `components/settings/company-tab.tsx` | Base-currency change warning + post-save toast |
| `app/api/exchange-rates/route.ts` | Reports the provider that actually answered |
| `app/actions/billing/invoices.ts` | B19: `generateInvoiceFromSubscription` via `calcTotals` |
| `app/actions/services/hosting.ts` | B19: `renewHosting` via `calcTotals` |
| `prisma/schema.prisma` | All 19 money fields `Decimal` (prepared; migration not run) |
| `prisma/migrations/20261126210000_money_to_decimal/migration.sql` | New, 19 ALTERs (prepared; migration not run) |
