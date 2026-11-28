# Panel fix: Decimal serialization across all server actions

- Task: `panel-fix-decimal-all`
- Date: 2026-11-27
- Panel root: `/Users/dipencil/Development/pencil/panel`
- Status: code changes applied and verified by re-reading only. NOT runtime verified. The user must still run the terminal checks in section 9.

## 1. Problem

After migration `20261126210000_money_to_decimal`, Prisma returns money as Decimal objects. Next.js flight serialization rejects Decimal values passed from Server Components or server actions to Client Components, so any raw Decimal in a returned row crashes the page with: "Only plain objects can be passed to Client Components. Decimal objects are not supported."

The first crash was `Company.taxRate`, fixed earlier by the parent in `app/actions/auth/company.ts` (`withoutMailPasswords` converts `taxRate` to `Number`). Client-side `Number()` casts in `context/InvoiceContext.tsx` `mapDb*` functions cannot fix this, because serialization happens before any client mapping runs. This task applied the same server-side fix to every other server action under `app/actions/**`.

## 2. Method

- Every file under `app/actions/**` was read in full, plus the Decimal field definitions in `prisma/schema.prisma`.
- Each file got server-side serializers placed next to the returns, following the same destructure pattern as `withoutMailPasswords` in `company.ts`.
- Every Decimal converts via `Number(value ?? 0)`. The only nullable money field is `Subscription.providerPrice`, which stays `null` when null, because the schema field is nullable and the client type expects `number | null`. All other money fields are non-nullable in the schema, so a missing value becomes `0`.
- Decimals inside nested `include:` relations are converted at the same return site.
- Strict TypeScript, no `any`, no `@ts-ignore`, no business-logic changes.
- Work was done by three parallel workers (billing, services, clients/auth/communications/search) and spot-checked by the coordinator, who confirmed the serializers exist in `billing/invoices.ts`, `billing/subscriptions.ts`, and `services/domains.ts` by re-reading them.

## 3. Schema ground truth (from `prisma/schema.prisma`)

- `Company.taxRate`: Decimal, non-nullable (already fixed, not touched here).
- `Domain.price`, `DomainTransfer.price`, `Hosting.price`, `VPS.price`, `Email.price`, `Website.planPrice`, `MobileApp.price`: Decimal, non-nullable, `@default(0)`.
- `Subscription.price`: Decimal, non-nullable. `Subscription.providerPrice`: Decimal, nullable.
- `Invoice.subtotal`, `Invoice.discountAmount`, `Invoice.vatAmount`, `Invoice.total`: Decimal, non-nullable.
- `InvoiceItem.price`, `InvoiceItem.discount`, `InvoiceItem.vat`: Decimal, non-nullable.
- `Payment.amount`: Decimal, non-nullable.
- `WebsiteMigration.dataSize`: Decimal, non-nullable (see section 7, open item).
- `Client`, `ClientGroup`, `User`, `Role`, `ReminderLog`, `BusinessEmail`: no Decimal fields.
- Client types in `lib/core/types.ts` expect plain `number` for all money fields.

## 4. Files changed (12)

### 4.1 Billing

**`app/actions/billing/invoices.ts`** - 9 functions fixed. Serializers: `serializeInvoiceTotals`, `serializeInvoiceItem`, `serializePayment`, `serializeSubscription`.
- `getAllInvoices`: invoice totals + `items` (price/discount/vat) + `payments` (amount). Nested subscription select `{id, serviceType, serviceName}` has no Decimal and passes through.
- `getInvoiceById`: totals + items + payments + full nested subscription (price, providerPrice).
- `getInvoicesByClient`: totals + items + payments.
- `getOverdueInvoices`: totals (client select has no Decimal).
- `createInvoice`, `duplicateInvoice`, `generateInvoiceFromSubscription`: totals + items.
- `updateInvoice`: totals + items.
- `markInvoiceAsPaid`: `{invoice, payment}` - invoice totals + payment amount.

**`app/actions/billing/subscriptions.ts`** - 9 functions fixed. Serializers: `serializeSubscription`, `serializeInvoiceItem`, plus invoice serializers.
- `getAllSubscriptions`, `getExpiringSubscriptions`, `getOverdueSubscriptions`, `createSubscription`, `updateSubscription`, `cancelSubscription`: `price` + `providerPrice` (null preserved).
- `getSubscriptionById`: subscription fields + nested invoices (take 5) totals.
- `renewSubscription`: was a straight pass-through of `renewSubscriptionInternal` (`lib/billing/scheduled.server.ts`, not edited). Now serialized at the action boundary: invoice totals + items + nested subscription, plus the updated subscription. Error branch returned unchanged.
- `renewSubscriptionWithSchedule`: same shape from its transaction - invoice totals + items + nested subscription, plus updated subscription.

**`app/actions/billing/payments.ts`** - 5 functions fixed. Serializer: `serializePayment`.
- `getAllPayments`: payment `amount` + nested invoice select `total` (converted inline).
- `getPaymentById`: payment amount + nested full invoice totals + its items.
- `getPaymentsByClient`, `getPaymentsByInvoice`: payment `amount` (invoice select in the former is `{id, number}`, no Decimal).
- `createPayment`: returned payment `amount`.

### 4.2 Services

Each file got a `Decimal serialization` helper block next to the imports: `serializeSubscription`, `serializeInvoice` (invoice + items), `serializeInvoiceTotals`, and in mobile-apps additionally `serializePayment` and `serializeSubscriptionWithInvoices`.

**`app/actions/services/domains.ts`** - `getAllDomains`, `getDomainById`, `getExpiringDomains`, `createDomain`, `updateDomain`, `renewDomain`, `renewDomainWithSchedule`: `Domain.price` + nested subscription price/providerPrice + renewal invoice totals (and items where included).

**`app/actions/services/hosting.ts`** - `getAllHosting`, `getHostingById`, `createHosting`, `updateHosting`, `renewHosting`, `renewHostingWithSchedule`: same fields as domains.

**`app/actions/services/vps.ts`** - `getAllVPS`, `getVPSById`, `createVPS`, `updateVPS`, `renewVPS`: `VPS.price` + subscription/invoice as above.

**`app/actions/services/emails.ts`** - `getAllEmails`, `getEmailById`, `createEmail`, `updateEmail`, `renewEmail`: `Email.price` + subscription/invoice.

**`app/actions/services/websites.ts`** - `getAllWebsites`, `getWebsiteById`, `createWebsite`, `updateWebsite`, `renewWebsite`: `Website.planPrice` (not `price`) + subscription/invoice.

**`app/actions/services/mobile-apps.ts`** - `getAllMobileApps`, `getMobileAppsByClient`, `createMobileApp`, `updateMobileApp`, `updateMobileAppStatus`, `renewMobileApp`, `getMobileAppById`: `MobileApp.price` + subscription/invoice. `getMobileAppById` was the deepest leak: app price + subscription price/providerPrice + each nested invoice's subtotal/discountAmount/vatAmount/total + each nested `Payment.amount`.

**`app/actions/services/transfers.ts`** - `getAllTransfers`, `getTransferById`, `createTransfer`, `updateTransfer`, `completeDomainTransfer`: `DomainTransfer.price` (+ created `Domain.price` in `completeDomainTransfer`).

### 4.3 Clients and communications

**`app/actions/clients/clients.ts`** - `getClientById` only. The `Client` row itself has no Decimal, but its `include:` relations did. The return is now mapped server-side:
- `domains`: `price: Number(d.price ?? 0)`
- `hosting`: `price: Number(h.price ?? 0)`
- `vps`: `price: Number(v.price ?? 0)`
- `emails`: `price: Number(e.price ?? 0)`
- `websites`: `planPrice: Number(w.planPrice ?? 0)`
- `subscriptions`: `price: Number(s.price ?? 0)`, `providerPrice: s.providerPrice == null ? null : Number(s.providerPrice)`
- `invoices`: `subtotal`, `discountAmount`, `vatAmount`, `total`, each `Number(x ?? 0)`
- `payments`: `amount: Number(p.amount ?? 0)`

Note: invoices here have no `items` include, so no `InvoiceItem` conversion was needed, and `mobileApps` are not included in this query.

**`app/actions/communications/reminder-emails.ts`** - `getReminderItems`, 3 branches:
- Subscription branch: `price: sub.price` changed to `price: Number(sub.price ?? 0)`.
- Website fallback branch: `price: w.planPrice ?? 0` changed to `price: Number(w.planPrice ?? 0)`. The old `?? 0` did not convert anything, because a Decimal object is truthy.
- Mobile App fallback branch: `price: m.price ?? 0` changed to `price: Number(m.price ?? 0)`. Same `?? 0` trap.

## 5. Files checked, no leak found, left untouched

- `app/actions/auth/company.ts`: already fixed by the parent. Not touched.
- `app/actions/billing/invoice-email.ts`: `sendInvoiceToClientEmail` returns only `{success: true}` or error strings. Every Decimal it reads is already converted with `toMoneyNumber` before formatting into HTML/text. Nothing crosses the action boundary.
- `app/actions/clients/clients.ts` (other functions): `getAllClients`, `createClient`, `updateClient` return bare `Client` rows (no Decimals, no includes). All `ClientGroup` functions return `ClientGroup` rows (no Decimals).
- `app/actions/auth/auth.ts`: `User` has no Decimal. Login/update-password actions return only booleans/strings. `getAccountActivityAction` delegates to `fetchAccountActivity()` (`lib/auth/account-activity.server.ts`), which returns ISO date strings only and selects no Decimal column. No `Company` row is ever returned.
- `app/actions/auth/users.ts`: `User`/`Role` have no Decimals. `getAllUsers` includes only `role {id, name}`. `getUserById` includes `role: true`. Returns go through the existing `withoutPassword` strip.
- `app/actions/auth/roles.ts`: `Role` has no Decimals. `getAllRoles` includes only `_count.users`. `getRoleById` selects only `id/name/email` for users.
- `app/actions/communications/email-config.ts`: both test actions return only `{success, message/error}` strings. The `Company` row is read only for scalar SMTP/IMAP fields (`taxRate` never accessed).
- `app/actions/communications/business-emails.ts`: `BusinessEmail` has no Decimal fields. All four returning functions spread the row plus ISO date strings. `sendBusinessEmail` returns only `{success}`.
- `app/actions/communications/notifications.ts`: `getNotifications` builds `NotificationItem`s from strings/dates only. `Subscription` rows contribute only `serviceName/planName/endDate` (price never read). `User`/`ReminderLog`/`BusinessEmail` rows contribute only strings/dates. No Decimal object crosses the boundary.
- `app/actions/search/search.ts`: `globalSearch` returns only `SearchResult` objects (`id/type/title/subtitle/url`, all strings). The two money touches are template-literal interpolations (invoice total and subscription price inside strings), which coerce the Decimal to a plain string. No Decimal object is returned.

## 6. Deliberately left unchanged and why

- `delete*` functions (`deleteInvoice`, `deleteSubscription`, `deletePayment`, service `delete*`): return no data, nothing to leak.
- `suspendHosting`, `reactivateHosting`: return no data.
- `getOrCreateDipencilInternalClient` (invoices.ts): returns a hand-built object of strings only.
- `runSubscriptionAutoRenewals`, `runScheduledBillingNow`: return counts/ids only, no Decimal.
- `getMobileAppStats`: already returns `revenue: Number(revenue._sum.amount ?? 0)`. Counts are plain numbers.
- Internal (non-return) Decimal uses, for example `const price = domain.price ?? 0` inside renew functions passed to `calcTotals` or Prisma writes: these never cross the flight boundary. Left as-is.
- `Company.taxRate` read internally in service files (already `Number(...)` where used) and never returned.
- `lib/billing/scheduled.server.ts` (`renewSubscriptionInternal` and friends): not edited. Its raw Decimal output is serialized at the action boundary by the callers in `subscriptions.ts` and the service renew functions. Any other direct caller of these internals would still receive raw Decimals; see section 7.
- Reminder email domain/hosting/VPS/email fallback branches use literal `price: 0` (their real prices are intentionally not shown there). Business logic, left as-is.
- Pre-existing `(v: any)` / `(e: any)` / `(a: any)` / `(u: any)` / `(s: any)` callback typings in `search.ts`: out of scope for this task, left untouched.
- No `any` and no `@ts-ignore` were introduced by this task.

## 7. Open items and leaks that could NOT be fixed in this scope

1. `WebsiteMigration.dataSize` is Decimal in the schema, but no function under `app/actions/` returns a migration row (a search found zero references to `WebsiteMigration` under `app/actions/`). If a migration action or UI exists elsewhere, it needs its own check. Noted in a comment in `transfers.ts`.
2. `lib/billing/scheduled.server.ts` internals still return raw Decimals. All known callers serialize at the action boundary, but an unexamined direct caller would still leak. Worth a follow-up audit of callers of `renewSubscriptionInternal`, `runSubscriptionAutoRenewalsInternal`, and `runScheduledBillingForCompany`.
3. `context/InvoiceContext.tsx` mapper signatures were not audited (103 KB file). Returned types changed from Prisma `Decimal` fields to plain `number`, which matches `lib/core/types.ts`, but if any mapper parameter is typed to the raw Prisma row type, `tsc` may flag the call site. That would be a caller-side type issue, not a leak in the actions. Watch for it in the `tsc` run below.
4. No leak in the audited scope was left unfixed. Every Decimal reachable from a returned value in the scoped files is converted server-side before return.

## 8. Verification performed (and its limits)

- Each worker re-read every edited section after editing and confirmed the conversions are in place. The billing worker re-read all three edited files in full. The services worker re-read every edited section of all seven files, and caught and fixed one self-introduced slip this way (in `updateMobileAppStatus` a renamed result variable briefly left a dangling `return { data }`; the return now correctly uses the converted `updated` row).
- The coordinator spot-checked by re-reading the tops of `billing/invoices.ts`, `billing/subscriptions.ts`, and `services/domains.ts` and confirmed the serializer helpers exist.
- NOT verified: no `tsc`, no `lint`, no `pnpm dev`, no migration, no browser run. The agents working on this task cannot run Terminal commands on the Mac. Nothing in this report is runtime-verified. One `files.edit` call on `hosting.ts` timed out twice with unknown outcome; the worker did not blindly retry, re-read the file, confirmed neither edit had applied, then retried singly. Both succeeded and the final state was verified by re-reading.

## 9. Terminal checks the user must run himself

Run these in order, in the panel folder on the Mac. Stop and report the output if any step fails.

```
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

Then open the panel in the browser and confirm there is no Decimal error on: Settings (Company settings page, the original crash), Dashboard, Invoices list and one invoice detail, Clients (open one client with services), and one service list page (Domains or Hosting). Confirm amounts render as numbers, not blank. Only after those checks pass should this be treated as confirmed and pushed to GitHub.
