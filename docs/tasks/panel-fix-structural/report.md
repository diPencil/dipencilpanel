# Panel Fix Batch 5 - Structural Debt - Report

Date: 2026-11-26
Task: `panel/docs/tasks/panel-fix-structural/report.md`
Source of truth: `panel/docs/tasks/panel-full-audit/report.md` (fix list items 5), plus the batch 1, 2, 3, services, and email batch reports.

## Scope

- B2: zod validation on all creates/updates.
- B18: one billing policy for all services (verified as done by the services batch, not rebuilt).
- B9: unique invoice numbers, enforced at DB level.
- B8: native enums (String status/type columns to native MySQL enums where safe).
- B13: align `lib/core/types.ts` with the schema.
- C4: dedupe formatters/totals/`escapeHtml` helpers.
- B31-B38: plan catalogues, phantom domain fields, transfer completion, Hostinger nameservers, VPS restart fake button, missing VPS/Email edit forms, MobileApp edit 404. (B38 was fixed in the services batch; B31-B36 were explicitly left undone there and are fixed here.)
- Follow-ups: guard `deleteUser`/`deleteRole` (left unguarded in batch 1); currency route source label plus replace-not-merge rates.

## Method

Coordinator plus six parallel workers, one per area, with strict file ownership:

- W5A: B2 zod validation.
- W5B: B9 plus B8 (schema only).
- W5C: B13 plus C4 (`lib/**` only).
- W5D: B31-B36 part 1 (domains/new page) plus enum narrowing in service actions.
- W5E: follow-ups (guards, currency, narrowing, P2002 retry at billing sites, MobileAppStatus, WebsiteMigration writer).
- W5F: B31-B36 part 1 remainder (plans pages, domain detail/dialog/list, transfer page, VPS/Email/MobileApp edit, emails page and config).

The coordinator re-read every shared file the workers touched concurrently and verified the edits compose, then applied the small cross-cutting fixes the workers could not (listed in section 7). No `tsc`, `lint`, `migrate`, or `dev` run was possible from the agent side: there is no terminal access on the Mac. Every claim below rests on file reads, TypeScript 5.7.3 `transpileModule` syntax checks on VM copies, em-dash scans, and targeted greps. The owner verification routine in section 9 is the gate that turns this code work into a confirmed fix.

Constraints honoured throughout: no secret value read, printed, or copied (panel/.env never opened); existing admin account and password untouched; strict TypeScript, no `any` added, no `@ts-ignore`; no em dash character (U+2014) in any first-party content; minimal surgical edits only; prior batches' code untouched except where this work genuinely needed a change; schema changes ship as PREPARED migration SQL files only, never run; live data never touched.

## 1. B2 - zod validation on all creates/updates (W5A, complete)

New shared module, then validation at every create/update entry point. Pattern everywhere: guard first, then `safeParse`; failure returns `{ success: false, error: firstIssueMessage(...) }`; success uses `parsed.data` as `validated`, stripping unknown keys.

- `lib/actions/validation.ts` (NEW, 826 lines, 32,321 bytes, 96 exports) - primitives plus one schema per create/update function.
- `app/actions/auth/auth.ts` - login (:60), updateAccount (:183).
- `app/actions/auth/users.ts` - create (:67), update (:141), delete ids (:211).
- `app/actions/auth/roles.ts` - create (:57), update (:78), delete ids (:95).
- `app/actions/auth/company.ts` - create (:172), update (:246), delete id (:319).
- `app/actions/clients/clients.ts` - create (:72), update (:102), delete (:125), groups (:185, :206, :222).
- `app/actions/billing/invoices.ts` - create (:166), update (:248, replaces `Number(...) || 0` coercions; empty items means no item change), delete (:395), markAsPaid (:420), duplicate (:479), generateFromSubscription (:540).
- `app/actions/billing/subscriptions.ts` - create (:129), update (:245), cancel (:289), delete (:309), renew (:328), renewWithSchedule (:356, :360; local `parseScheduleDate` removed, shared `renewalScheduleSchema` used).
- `app/actions/billing/invoice-email.ts` - send (:270).
- `app/actions/billing/payments.ts` - existing `createPaymentSchema` tightened: currency length(3) replaced by a 7-value enum, date union replaced by `dateInputSchema`, method replaced by a 5-value enum (`card|cash|bank|bank_transfer|paypal`).
- `app/actions/communications/reminder-emails.ts` - send (:341); validation failure returns the same generic "Reminder is no longer available" error; now-unused `isServiceType`/`SERVICE_TYPES` removed.
- `app/actions/communications/email-config.ts` - tests (:80, :181); batch 4 decrypt plus lazy re-encrypt untouched.
- `app/actions/communications/business-emails.ts` - create (:92), update (:131), delete (:166), send (:185).
- `app/actions/communications/notifications.ts` - mode coerced to `'dropdown'` (:22).
- `app/actions/communications/search.ts` - query capped at 200 chars (:43).
- `app/actions/services/domains.ts` - create/update/delete/renew entry points (:101, :266, :346, :366, :459).
- `app/actions/services/hosting.ts` - guard moved to top, hand checks replaced by zod (:82, :246, :311, :327, :354, :390, :496).
- `app/actions/services/vps.ts` - (:82, :232, :277, :297).
- `app/actions/services/emails.ts` - (:79, :219, :266, :286).
- `app/actions/services/websites.ts` - (:85, :241, :304, :386).
- `app/actions/services/mobile-apps.ts` - (:169, :342, :418, :439, :478).
- `app/actions/services/transfers.ts` - (:65, :111, :135, :166).

Verification by W5A: TS 5.7.3 transpile OK on all 22 files; AST check that every import resolves to a real export; 64/64 runtime tests on `validation.ts` (local zod 3.24.1); 0 em dash; 0 new `any` (5 `: any` in `search.ts` are pre-existing). W5A pushed the 21 action files with whole-file writes after verifying no other worker had touched `app/actions/**` in between (mtimes predated its reads). Zod was already present (`^3.24.1`); nothing to install.

Left undone by W5A: password strength (B3, not assigned); `updateSubscription` service-link existence on update (B38 second half: shape/enum only, create validated against real rows, update not); read queries untouched; reminder-email plain-text footer still says "Pencil for E-Marketing Ltd" (flagged for the LLC sweep, see section 8).

## 2. B9 plus B8 - unique invoice numbers and native enums (W5B, complete)

Schema only. No `.ts` files touched, no existing migration touched.

- `prisma/schema.prisma` (645 to 824 lines, +179; new enum block lines 21-195) - 26 native Prisma enums: `CompanyStatus`, `UserStatus`, `DomainStatus`, `DomainHostingType`, `BillingCycle` (monthly/yearly/**onetime**), `TransferStatus`, `HostingType`, `HostingStatus`, `VPSStatus`, `EmailStatus`, `WebsiteType`, `WebsiteStatus`, `MobileAppType`, `MobileAppFramework`, `MobileAppStatus`, `MobileAppPlan`, `ServiceType`, `SubscriptionStatus`, `InvoiceStatus`, `InvoicePaymentStatus`, `InvoiceKind`, `PaymentStatus`, `BusinessEmailType`, `BusinessEmailStatus`, `MigrationType`, `MigrationStatus`. 33 String columns converted (Company.status:253, User.status:300, Domain.status:382, billingCycle:388, hostingType:404, DomainTransfer.status:428, Hosting.type:450, status:452, billingCycle:457, VPS.status:494, billingCycle:499, Email.status:528, billingCycle:532, Website.type:560, status:563, billingCycle:567, MobileApp.appType:599, framework:600, status:602, plan:603, billingCycle:605, Subscription.serviceType:640, billingCycle:648, status:652, Invoice.status:689, paymentStatus:690, invoiceKind:698, Payment.status:745, ReminderLog.serviceType:772, BusinessEmail.type:788, status:791, WebsiteMigration.type/status:809-810). B9: `@@unique([companyId, number])` on Invoice (:720-723, composite per-company).
- `prisma/migrations/20261126223000_invoice_number_unique/migration.sql` (NEW, PREPARED ONLY, 24 lines) - one statement: `CREATE UNIQUE INDEX Invoice_companyId_number_key ON Invoice(companyId, number)`; index name matches Prisma's generated name.
- `prisma/migrations/20261126223100_native_enums/migration.sql` (NEW, PREPARED ONLY, 97 lines) - 28 normalization UPDATEs plus 33 ALTERs; enum member order matches Prisma declaration order; NOT NULL/DEFAULT preserved from init migration `20261104144457_init_mysql`.

Normalization rule: normalize to the schema `@default` where one exists. Exceptions: `Subscription.billingCycle` (no default) normalizes to `'monthly'` (justified by `computeEndDate` fallback); `Payment.status` normalizes to `'failed'` (not its `'completed'` default, so an unknown value is never counted as paid money). Five columns have NO catch-all UPDATE on purpose: the ALTER fails closed in strict mode if a stray exists, and the owner must fix it manually first: `Hosting.type`, `MobileApp.appType`, `Subscription.serviceType`, `ReminderLog.serviceType`, `BusinessEmail.type`.

Left as String with reasons: `Payment.method` (contradicted value sets: schema comment card/bank_transfer/paypal/cash vs `types.ts` `'card'|'cash'|'bank'` vs `createPaymentSchema` any non-empty string; needs a code decision first); all `currency` columns (free ISO codes); `Company.smtpEncryption`, `imapEncryption`, `imapProtocol` (`types.ts` widens to `| string`, no validation).

Notable catches: `MobileAppStatus` includes `active` (`renewMobileApp` writes it); `BillingCycle` includes `onetime` (create/updateWebsite use it, passed through to subscription); `InvoicePaymentStatus` (paid/unpaid/**partial**) is distinct from `PaymentStatus` (completed/failed/refunded), which resolves the B8 contradiction.

Critical ordering (W5B): the `.ts` narrowing follow-up had to land BEFORE `pnpm db:migrate` plus `pnpm db:generate`, or `npx tsc --noEmit` would fail (converting String to enum changes generated Prisma Client types; a plain `string` passed into a converted field fails tsc). W5B verified the exact failure pattern with a local TS 5.7.3 experiment on the VM (strict mode): annotated `{ status?: string }`, spread of `Partial<{ status: string }>`, and a `string` variable passed to an enum field all fail; literals pass; spreads/direct passes of `Record<string, unknown>` pass. The narrowing is now done (W5D, W5E, coordinator, sections 4, 5, 7), so the safe sequence in section 9 applies.

Pre-checks the owner MUST run before applying (MySQL client, DB `dipencil_panel`): B9 duplicates `SELECT companyId, number, COUNT(*) AS c FROM Invoice GROUP BY companyId, number HAVING c > 1;` (also flagged by `pnpm db:audit`); B8 out-of-set values via 15 `SELECT DISTINCT...` queries listed in W5B's working notes (the distinct values of every converted column against its enum member list); plus the services batch's still-open MobileApp orphan check if `20261126214500_service_domain_links` has not been applied yet.

## 3. B13 plus C4 - types alignment and helper dedupe (W5C, complete)

All files under `lib/**` only (11 files).

- `lib/core/types.ts` (509 to 642 lines) - full B13 alignment. Conventions header (lines 1-10): DateTime is ISO strings, Decimal money is `number` via `toMoneyNumber`, JSON text columns are parsed forms, fields marked "not a schema column" are derived/UI-only. All added fields are optional because `InvoiceContext` mappers do not set them. Nothing renamed or removed EXCEPT `Subscription.expiryDate`, replaced by required `endDate: string` (schema field; the mapper already reads `s.endDate`). Per-model changes: Company (logo/invoiceLogo/email/phone/address/vatNumber required to `?: string | null`, ownerName nullable, exchangeRates to `?: Record<string, number> | null`, added `updatedAt?`, `userCount` labelled derived); Client (phone/address/companyName nullable, added `updatedAt?`, `groupId` derived); ClientGroup (description/color nullable, `updatedAt?`, `clientIds` parsed JSON); InvoiceItem (added `invoiceId?`); Invoice (`subscriptionId` to `?: string | null`, serviceType/serviceId/serviceName labelled derived, notes nullable, `paymentStatus` already had `'partial'`); Website (added planName?, planPrice?, billingCycle?, subscriptionId?, updatedAt?, renewalDate nullable, linkedDomain nullable, `plan` derived); Domain (subscriptionId/notes nullable, `updatedAt?`, host/planName/dnsRecords labelled not schema columns UI-only, renewalDate/nextInvoiceDate derived from expiryDate, nameservers/linkedServices parsed/derived); Email (added price?, currency?, billingCycle?, expiryDate?, subscriptionId?, updatedAt?; domainId nullable; renewalDate nullable derived); VPS (added currency?, expiryDate?, updatedAt?; subscriptionId/domainId/notes nullable; renewalDate nullable derived); Hosting (domainId/expiryDate/subscriptionId nullable, `updatedAt?`, resources parsed JSON, linkedServices derived); MobileApp (description/expiryDate/domainId/hostingId/vpsId/subscriptionId nullable, emailIds parsed JSON, domainId noted real FK); Subscription (`serviceName`/`planName`/`notes`/`domainId` nullable, added `createdAt?`/`updatedAt?`, nextInvoiceDate/invoiceId UI-only); Role (description nullable, `createdAt?`/`updatedAt?`, permissions parsed JSON, userCount derived); User (added mustChangePassword?, lastNotificationCheck?, lastNotificationClearCheck?, createdAt?, updatedAt?; lastLogin/lastLogoutAt/avatar nullable); Payment (method `'card'|'cash'|'bank'` to `'card'|'bank_transfer'|'paypal'|'cash'` - the schema value set, `'bank'` does not exist in the schema; notes nullable; added createdAt?/updatedAt?; clientName/invoiceNumber joined/derived; the audit's B13 claim of "no notes field" was already stale); DomainTransfer (expiryDate/notes nullable, added companyId?, updatedAt?, subscriptionDuration/domainId UI-only); Service (type union gained `'mobile_app'`); new interfaces `ReminderLog` (:521-531), `BusinessEmail` (:533-544), `WebsiteMigration` (:546-561, `dataSize: number`, password noted encrypted) - all three schema models were missing from `types.ts` entirely. Plan-catalogue types (`EmailPlan`, `VPSPlan`, `HostingPlan`, `CloudHostingPlan`, `DomainSubscription`) untouched (no schema model, B31 / legacy view type).
- `lib/core/html.ts` (NEW, 16 lines) - single `escapeHtml`; all 4 lib copies removed (byte-identical, behaviour unchanged); exported from `lib/core/index.ts`.
- `lib/core/formatting.ts` (156 to 167 lines) - `formatAmountPlain` moved here.
- `lib/billing/money.ts` (158 to 208 lines) - totals moved to `sumLineItemTotals` (client-safe, no Prisma import).
- `lib/billing/billing-utils.ts` (229 to 212 lines) - `calcTotals` coerces Decimals then delegates to `sumLineItemTotals`.
- `lib/billing/invoice-utils.ts` (157 to 121 lines) - `calculateInvoiceTotals` delegates directly.
- Same rounding rule and `total = subtotal - discountAmount + vatAmount` invariant everywhere. `formatDate`/`formatDateForInput` now re-export from `@/lib/core/formatting`. `formatCurrency` in invoice-utils kept local (it throws on an invalid currency code while formatting.ts falls back; merging would change failure mode, documented in a comment at lines 72-83). `formatMoney` stays the sole money formatter in money.ts.

Duplicates deliberately left: `generateInvoiceNumber` (client, in-memory) vs `generateNextInvoiceNumber` (server, DB check) - different uniqueness sources, not mergeable (B9 territory); all outside-`lib/**` duplicates for a later pass (see section 8). `business-emails.ts:163-176` interpolates email body lines unescaped (B40, not a duplicate, untouched).

Verification by W5C: TS 5.9.3 `transpileModule` on all 11 files, 0 errors; 12-case totals equivalence battery byte-identical (empty, 19.99 at 14%, multi-item, zero, 100% discount, fractional rates, NaN, Infinity, zero quantity, Decimal-like `{toNumber}`, string numerics, large values); `formatDate` valid-date equivalence and `escapeHtml` output checked; 0 em dash; 0 new `any`; 0 `@ts-ignore`.

## 4. Service narrowing, domains/new page, B38 verification (W5D, complete with a remainder finished by W5F)

Part 2 (enum narrowing) complete and verified. Part 1 finished only the domains/new page; the rest of Part 1 was handed to W5F (section 6).

Narrowing, using Prisma enum types imported from `@prisma/client` (pattern already established in invoices.ts/subscriptions.ts):

- `app/actions/services/domains.ts` - `CreateDomainInput.hostingType?: 'internal'|'external'`; updateDomain Partial status/billingCycle/hostingType unions.
- `app/actions/services/hosting.ts` - CreateHostingInput `type: 'web'|'wordpress'|'cloud'|'node'`, billingCycle monthly/yearly; updateHosting Partial same plus status.
- `app/actions/services/vps.ts` - CreateVPSInput billingCycle; updateVPS Partial status.
- `app/actions/services/emails.ts` - CreateEmailInput billingCycle; updateEmail Partial status.
- `app/actions/services/websites.ts` - CreateWebsiteInput `type: 'wordpress'|'node'|'php'|'html'`, billingCycle monthly/yearly/**onetime**; updateWebsite Partial same plus status.
- `app/actions/services/mobile-apps.ts` - CreateMobileAppInput appType/framework/plan/billingCycle unions; UpdateMobileAppInput same plus status `'development'|'live'|'suspended'|'expired'` (no `'active'` at that time; the coordinator later added `'active'` to the unions plus the zod schema, section 7). `renewMobileApp` writing `'active'` is NOT a bug: the B8 enum includes it.
- `app/actions/services/transfers.ts` - updateTransfer Partial status pending/completed/failed; CreateTransferInput.status? same; `createTransfer` now persists `validated.status ?? 'pending'` instead of hardcoding `'pending'`.

Bug fixed by W5D in `lib/actions/validation.ts:494`: `createDomainSchema.nameservers` now accepts `z.union([z.string().max(10000), z.array(z.string().max(500)).max(100)]).optional()` (it was string-only; the UI passes nameservers as an array, so every domain create from the UI would have failed zod validation; the update schema already accepted the union). Also `createTransferSchema` gains `status: transferStatusSchema.optional()` (:740, B33 enabler; the context does not pass status yet, dormant until context wires it - follow-up, section 8).

B38 verified fixed, not redone: `lib/billing/scheduled.server.ts` `renewSubscriptionInternal` both branches set `updateEndDate = extendedEndDate` via `computeEndDate`.

Part 1 finished by W5D - `app/dashboard/domains/new/page.tsx` (B32 plus B34): removed the "Select host" picker, `HOST_OPTIONS`, `combinedHostingPlans`, `selectedHost`, `hostId`, mutual-exclusion effects, and unused hostingPlans/cloudHostingPlans from the context destructure; added `updateWebsite`/`updateEmail`/`updateVPS` to the destructure and imported `REGISTRAR_NAMESERVERS`; submit payload (around lines 195-240) dropped `host` (with its pre-existing `as any`) and fabricated `dnsRecords` (A 76.76.21.21, CNAME www, MX mail., TXT Google SPF); `nameservers` now `REGISTRAR_NAMESERVERS[registrar] ?? []` (:214) instead of hardcoded `['ns1.hostinger.com','ns2.hostinger.com']`; `planName: ''` (server defaults the subscription plan name to 'Domain Registration'); `nextInvoiceDate: expiry.toISOString()` and empty `linkedServices` kept only as type-required placeholders with an explanatory comment (the context drops them before the server call; `lib/core/types.ts` was off-limits to W5D so they cannot be made optional - follow-up, section 8); after successful creation, picked services are linked for real via `updateWebsite`/`updateEmail`/`updateVPS` with `domainId` set to the new domain id, guarded so only ids existing in the client's lists are linked (`plan-<id>` plan options skipped); preview badge now shows the registrar instead of the removed host label. Verified by re-upload plus grep (zero remaining `selectedHost`/`hostId`/`combinedHostingPlans`/`HOST_OPTIONS`/`hostinger.com`/`76.76.21.21`/`dnsRecords`, zero `as any`, no em dash, TS 5.7.3 syntax transpile 0 errors).

Caution recorded by W5D: local VM copies in `~/workspace/w5d/` proved stale for at least `domains/new/page.tsx` (the Mac file had a different submit payload than the copy). Every worker after W5D re-read/uploaded each Mac file before editing; do not trust stale copies.

Deliberately left undone by W5D, with reasons: B31 Plan model plus actions (needs a schema change, forbidden in batch 5); B32 DNS-record storage, `Subscription.nextInvoiceDate` column, B33 `subscriptionDuration` / `DomainTransfer.domainId` columns, B35 VPS location/OS/IP columns and real restart wiring (no provider/SSH integration exists) - all need schema changes or capabilities the panel does not have; the honest fix in each case is removal/relabel, not invention; B33 single billing policy decided, not executed (create form creates pending transfers only; completion via `completeDomainTransfer`, domain, no billing, manual Billing backfill; the create-flow `addDomainAsync` duplicate path is to be deleted when the transfer page is done); `generateSubscriptionServiceId` unused file; emails-page dead ExternalLink button; frontend `MobileAppStatus` type omitting `'active'` (W5E edited `types.ts`, coordinator fixed it, section 7); `email-config.ts` needed no change (real SMTP/IMAP tests already exist there, batch 4, untouched).

## 5. Follow-ups: guards, currency, narrowing, P2002 at billing sites, MobileAppStatus, WebsiteMigration (W5E, complete)

9 files, TS 5.7.3 transpile pass on all 9, 0 em dash, 0 new `any`.

- Guards: `app/actions/auth/users.ts` - `deleteUser` now requires `users.delete` (:211-215, exact batch 1 pattern from createUser, returns `{ success: false, error: 'Forbidden' }`); `app/actions/auth/roles.ts` - `deleteRole` super-admin only (:95-96, same as createRole/updateRole). No existing guard changed.
- Currency: the route did NOT need editing - it already returns the actual answering host (`fetchLiveRates` returns `source: new URL(url).hostname`). The visible defect was the UI: `components/settings/currency-converter.tsx` - Generate Rates now replaces rates (`setRates({ ...data.rates })`:94) instead of merging; new `ratesSource` state (:24, :95); label "Live rates from {source} ({date})" (:141). No merge exists on the save path (Settings `handleUpdateRates` passes rates as-is, `toCompanyDbPatch` stringifies as-is, `updateCompany` stores as-is; nothing saves until Update Rates). A currency the provider omits now comes back blank instead of keeping a stale stored rate.
- Narrowing in action files: `app/actions/auth/users.ts` - CreateUserInput.status plus updateUser status to `UserStatus` (:13, :24, :132); `app/actions/auth/roles.ts` - untouched beyond the guard; `app/actions/auth/company.ts` - CompanyInput.status to `CompanyStatus` (:13, :62; encrypt-on-write/blank-password/B27 untouched); `app/actions/billing/invoices.ts` - updateInvoice data.status/paymentStatus to `InvoiceStatus`/`InvoicePaymentStatus` (:14, :316-317); `app/actions/billing/subscriptions.ts` - CreateSubscriptionInput serviceType/billingCycle to `ServiceType`/`BillingCycle` (:14, :19, :28), updateSubscription Partial (:225, :232, :236). No InvoiceContext edit was needed (call sites already pass typed unions: addSubscription passes `Subscription['serviceType']`/`billingCycle`, addUser `User['status']`, updateUser `Partial<User>`, createCompany `TenantCompany`, updateCompany via `CompanyServerPatch`, addInvoice typed `invoiceKind`; service-file callers pass literals or zod-validated `billingCycle`).
- B9 P2002 retry at billing sites: new `createWithFreshInvoiceNumber(companyId, kind, create, tx?)` helper in `lib/billing/billing-utils.ts` (`MAX_INVOICE_NUMBER_RETRIES = 3`:42, `isUniqueViolation` P2002 check:45, helper:64 - regenerates the number, retries only on P2002, rethrows anything else or P2002 after the last retry; callers keep the existing `{ success: false, error }` shape; in-transaction retry relies on MySQL/MariaDB semantics that a duplicate-key error fails only the statement, not the transaction, stated in the helper comment). Wired into `createInvoice` (including its `tx` path used by all service creates), `duplicateInvoice`, `generateInvoiceFromSubscription`, `renewSubscriptionWithSchedule` (retry inside its `$transaction`, passing tx).
- `MobileAppStatus` gains `'active'` in `lib/core/types.ts` (:418). Latent mismatch exposed: `context/InvoiceContext.tsx` `setMobileAppStatus` passes `MobileApp['status']` (now including `'active'`) into `updateMobileAppStatus` (`mobile-apps.ts:432`), whose parameter was `'development'|'live'|'suspended'|'expired'`, and `lib/actions/validation.ts` `mobileAppStatusSchema` (same 4 values) would reject `'active'` at runtime. The coordinator fixed both (section 7). `renewMobileApp` itself writes literal `'active'` (:518) and is fine once the schema enum includes it.
- WebsiteMigration write path found and narrowed: writer is `app/api/websites/migrate/route.ts` POST - `type` already comes from zod-validated `createMigrationSchema`; `status` was local `let status: string` assigned `'analyzing'`/`'failed'` - narrowed to `MigrationStatus` (import:12, :64); `[id]/route.ts` PATCH verified already-validated and untouched; no write path inside `lib/migration/*`; `migration-utils.ts` `MigrationStatus` already lists all 7 values matching the schema.

Deliberately left undone by W5E (coordinator picked up the first three, see section 7): `lib/core/constants.ts` NOT edited (per brief) - `PAYMENT_STATUSES = ['paid', 'unpaid']`:222 still missing `'partial'` (coordinator fixed it); `context/InvoiceContext.tsx` NOT edited - its `updateSubscription` uses `const actionInput: any = { ...updates }` (around :1775); replacing it with the narrowed action param type would fail `tsc` because `Subscription.serviceName`/`planName`/`notes`/`domainId` are `string | null` while the action input is `string | undefined` - removing the `any` needs null-to-undefined mapping, behaviour-adjacent, so it is a follow-up, NOT silently fixed; `mobileAppStatusSchema` plus `updateMobileAppStatus` param (coordinator fixed); P2002 retry at service renew sites plus scheduled.server.ts (coordinator fixed).

## 6. B31-B36 - plans, phantom fields, transfers, VPS/Email/MobileApp edit (W5F, complete)

14 files, all under `app/dashboard/**` or `components/**` only. No files under `app/actions/**`, `context/**`, `lib/**`, or `prisma/**` were touched; no schema changes, no migrations, no `.env` access, no secrets read. Every file was re-read fresh from the Mac before editing.

### B31 - plans pages rewritten as read-only catalogues

- `app/dashboard/hosting/plans/page.tsx` (293 lines) - Web plus Cloud sections display-only; Save/New/Delete/Add-Feature/Make-Featured removed; note at :267 that plans live in `lib/core/constants.ts`.
- `app/dashboard/vps/plans/page.tsx` (137 lines) - display-only; note at :35 that plans are built-in defaults, not stored in the DB.
- `app/dashboard/emails/plans/page.tsx` (123 lines) - display-only; note at :33, same as VPS.
- Deviation to record: the brief's note says plans live in `lib/core/constants.ts`. That is true only for hosting/cloud plans. VPS and email plan defaults live in `context/InvoiceContext.tsx` (`DEFAULT_VPS_PLANS` / `DEFAULT_EMAIL_PLANS`), so those two pages say "built-in defaults, not stored in the database" without naming `constants.ts`, rather than stating something false. A Plan model plus actions is still the real fix and needs a schema change.

### B32 - phantom domain fields

- `app/dashboard/domains/[id]/page.tsx` (447 lines) - DNS editor card removed; `dnsRecords`/`nextInvoiceDate`/`linkedServices` dropped from the save payload; `planName` now saves only via `updateSubscription` (:151); Billing Info shows `subscription?.endDate ?? expiryDate` ("Subscription end date"); Linked Services pickers derive from real rows (`domainId === domain.id`, :71-79) and link/unlink on save via `updateWebsite`/`updateEmail`/`updateVPS` (:138-148), never unlinking email (the server rejects a null domainId for email); nameserver defaults from `REGISTRAR_NAMESERVERS` (:19-20, :95-96); the pre-existing `as any` on `status: computedStatus` removed by typing `computeStatus` to return the status union.
- `components/domains/edit-domain-dialog.tsx` (261 lines) - plan-name field now wires to real storage: `updateSubscription(domain.subscriptionId, { planName })` (:93); `planName` removed from the `updateDomain` payload.
- `app/dashboard/domains/page.tsx` (540 lines) - linked-service names derived from service rows' `domainId` (:68-76) instead of the always-empty `domain.linkedServices`.
- `app/dashboard/emails/page.tsx` (694 lines) - `nextInvoiceDate` reads replaced with `endDate`/`expiryDate` fallbacks (:208); see also B36 below.

### B33/B34 - transfer completion and nameservers

- `app/dashboard/domains/transfer/page.tsx` (407 lines) - status and duration pickers and the Duration column removed; submit creates a pending transfer only (`status: 'pending'`, :109; `addDomainAsync` branch and phantom fields deleted); per-row Complete (:122, :336, :388) and Mark failed (:156, :339, :389) for pending rows. Complete imports `completeDomainTransfer` directly (`@/app/actions/services/transfers`, :16) with `registrar = previousProvider`; on success it calls `updateTransfer(id, { status: 'completed', domainId })` plus a toast directing the owner to Billing for subscription/invoice (the action intentionally creates neither). Completed-flow nameservers come from `REGISTRAR_NAMESERVERS` for the transfer's registrar (:135-136, JSON-stringified because the action takes a string). Mark failed uses context `updateTransfer`.
- Verified already-correct, untouched: `components/domains/edit-domain-dns-dialog.tsx` (uses `REGISTRAR_NAMESERVERS` autofill and saves real nameservers - B34 satisfied, no touch); `app/dashboard/domains/new/page.tsx` (done by W5D, not touched).

### B35 - VPS restart, VPS/Email edit forms, MobileApp edit 404

- `components/vps/vps-card.tsx` (84 lines) - Restart button and `"restart"` removed from `onAction` (now `"stop" | "start"`); fake Manage alert replaced with a real Edit button (`onEdit` prop, :73); Renew button added (`onRenew`/`renewing`, :74-76).
- `app/dashboard/vps/page.tsx` (338 lines) - restart branch removed; honest stop/start toasts "VPS suspended" / "VPS reactivated" (:275-280); Edit dialog (:297) plus Renew button wired via direct `renewVPS` import (:13, :87) with `renewingId` state and `window.location.reload()` on success.
- `components/vps/edit-vps-dialog.tsx` (239 lines, NEW) - name, planName, ram, storage, cpu, status, expiryDate, domain picker; location/OS/IP parsed from and repacked into `notes` (`parseNoteValue`/`withNoteValue`, :39-52, preserving other notes segments).
- `components/emails/edit-email-dialog.tsx` (184 lines, NEW) - handle, required domain picker, storage, status, expiryDate; wired to the row dropdown "Storage Allocation" item (`emails/page.tsx:548`, dialog rendered :678).
- `app/dashboard/mobile-apps/[id]/edit/page.tsx` (299 lines, NEW) - dedicated edit form (not the wizard): name, description, appType, framework, plan, status, expiryDate, domain/hosting/VPS pickers; submit via `updateMobileApp` (:129). The existing Edit button at `components/mobile-apps/app-detail.tsx:132` already routes to `/dashboard/mobile-apps/${app.id}/edit`, which now exists; no route fix was needed.

### B36 - emails page and configuration honesty

- `app/dashboard/emails/page.tsx` (694 lines, continued) - password field and `newEmailPassword` state removed; `findEmailPlanForDomain` now matches `domain.planName` (subscription-derived, :67-82); `handleUpgradePlan` calls `updateSubscription(domain.subscriptionId, { planName })` (:281) with a guard toast when there is no subscription; `domain.host?.price` / `host?.planName` fallbacks dropped; `updateSubscription` added to the second `useInvoiceData()` destructure (:103).
- `app/dashboard/emails/configuration/page.tsx` (650 lines) - fake test relabelled as a setup checklist: heading/button "Check setup details" (:627, :630), honest copy stating no connection is attempted (:628, :633-640), `testConfiguration` renamed `checkSetupDetails` (:253); NOT wired to `testIncomingMailAction` (that would test the wrong thing and is super-admin gated).

### W5F verification and coordinator re-verification

W5F: after writing, all 14 files were re-uploaded and diffed against its local copies (all 14 matched byte-for-byte); TypeScript 5.7.3 transpile (syntax-only) passes on all 14; zero em dash; zero `any` in anything it wrote. No `tsc`/`lint`/`dev` run was possible.

Coordinator re-verification (fresh uploads, 2026-11-26 evening): all 16 files re-read (the 14 W5F files plus `context/InvoiceContext.tsx` and `app/actions/services/transfers.ts`); 0 em dash in all 14 W5F files; 0 `: any` / `as any` in all 14 (the plain-word `any` hits are `company`/`companyId` and comments); all 14 pass TS 5.7.3 syntax transpile. Composition joints confirmed by grep plus read: `completeDomainTransfer` exists in `transfers.ts:160` with signature `(transferId, companyId, registrar, nameservers?)` and returns `{ success, data: { domain } }`, matching the transfer page call and `res.data.domain.id` read; `renewVPS(id, companyId)` exists in `vps.ts:295` and returns `{ success }`, matching the VPS page `handleRenew`; `VpsCard` props (`onEdit`, `onRenew`, `renewing`, `onAction: "stop" | "start"`) match the page wiring; `EditVpsDialog` props (`open`, `onOpenChange`, `vps: VPS | null`, `domains`) match the page render; `EditEmailDialog` props match the emails page render; `updateSubscription`, `updateTransfer`, `updateWebsite`, `updateEmail`, `updateVPS`, `updateMobileApp`, `addTransfer`, `getDomain`, `getSubscription`, `renewDomain` are all exposed in the InvoiceContext provider value; plans pages contain no Save/Delete/Make-Featured/Add-Feature/`update*Plans` strings; emails page contains no password field and no "Credential Manager"; domains list derives linked services from rows' `domainId` and reads `linkedServices` nowhere; domain detail save sends only persisted fields, links via real service rows, never unlinks email, and saves `planName` through `updateSubscription`.

Note: W5F reported every `files.write` back to the Mac returned `"quarantined": true` (the Mac-side quarantine flag on remotely written files). The re-upload reads prove the content landed intact, but the owner should confirm the files behave normally in `dev` (earlier batches did not report this flag; it may be new or may have gone unnoticed).

Deliberately left undone by W5F, with reasons: B33 known gap - `domainId` cannot persist on a transfer row (no column), so after a reload a completed row loses its "View domain" link. The Complete handler sets `domainId` in local state only (the context applies the full updates object to local state, but the server `updateTransfer` zod schema strips `domainId` because it is not a stored field), so the link works until reload. Needs a schema change as follow-up. Plan persistence (B31/B32): no `Plan` model, no `Subscription.nextInvoiceDate` column, no DNS-record storage - all need schema changes, forbidden in batch 5. Catalogues stay read-only by design; DNS editing is removed rather than faked. Mobile-app hosting/VPS unlink: `updateMobileApp` server-side accepts no null/empty value for `hostingId`/`vpsId` (zod `z.string()`, no null path; passing `''` would store an empty string), so the edit page omits the key when "None" is picked and says so in the form copy. Domain unlink works (null supported). Clearing hosting/VPS links needs a server follow-up. Pre-existing unused imports (`ChevronRight`/`XCircle` in emails page, `Mail`/`Server` in domains list, `Link`/`Select`/etc. in VPS page) were already unused before W5F's edits and were left alone; the only import removals are ones its edits made dead (`Edit` in emails page, `Globe` in transfer page). The stale comment in `lib/actions/validation.ts` (`createTransferSchema` still said the form lets the owner record completed/failed at creation) was left untouched per W5F's no-`lib/**` rule; the coordinator fixed it (section 7). The Email "Password hint" card still said "******** (stored securely)" although no mailbox password is stored; the coordinator fixed it (section 7).

## 7. Coordinator fixes

Applied by the coordinator while W5F ran, all verified on fresh Mac uploads (re-upload plus grep plus em-dash scan plus TS 5.7.3 syntax transpile).

### 7a. W5C follow-ups - `Subscription.expiryDate` to `endDate` ripple (26 edits, 14 files)

W5C renamed the type field but the rename rippled further than its list; the coordinator found the rest via a GitHub-clone grep and fixed:

- `context/InvoiceContext.tsx` - mapper (:485), `addSubscription` (:1756, `endDate: data.endDate`), `updateSubscription` translation block (:1775-1777, removed; `updates.endDate` now passes through).
- Subscriptions list page (:191, :234, :346), new page (:397, `endDate: expiryDateIso`; local `formData.expiryDate` field name kept, it is local state), `[id]` page (:70, :77, :154), `[id]/edit` page (:134, `endDate: toInputDate(subscription.endDate)`; :266, `endDate: toIsoDate(formData.expiryDate)`).
- `components/invoices/financial-summary.tsx` (:242, :247), `app/dashboard/resources/usage/page.tsx` (:378), `components/mobile-apps/app-detail.tsx` (:371-372, :388).
- `lib/services/subscription-display-status.ts` (both `Pick<Subscription, 'status' | 'endDate'>` plus `new Date(sub.endDate)`), `components/subscription/subscription-status-badge.tsx` (:11 Pick), `app/dashboard/emails/page.tsx` (:206, `linkedSubscription?.endDate`).
- `renew-subscription-dialog` and the server renew input intentionally keep `expiryDate` as a local input name (it maps to `endDate` in the action); left alone.

`Payment` method `'bank'` removed from the union: payments-page filter now `bank_transfer` plus a new PayPal option (:42, :156); public invoice page fallback now `(['card','cash','bank_transfer','paypal']..., 'bank_transfer')` (around :167). `components/invoices/invoice-display.tsx` `splitAddressLines` widened to `string | null | undefined` (:34). Verified: zero remaining `Subscription.expiryDate` references in the checked files (remaining `data.expiryDate` hits are Domain/Hosting/VPS/Email inputs, real schema columns); zero `'bank'` in the two payment files; 0 em dashes in all 14 files; all 14 pass syntax transpile. Server actions confirmed clean: `app/actions/billing/subscriptions.ts` and `lib/billing/scheduled.server.ts` already use `endDate` for the Prisma model. `storage/page.tsx:501` `s.expiryDate` left alone (items are `any`-typed Hosting/VPS/Email rows, pre-existing display logic).

### 7b. B9 P2002 retry at all 9 remaining sites

W5E's follow-up, applied by the coordinator with the same `createWithFreshInvoiceNumber` pattern: `renewDomain`, `renewDomainWithSchedule`, `renewHosting`, `renewHostingWithSchedule`, `renewWebsite`, `renewVPS`, `renewEmail`, `renewMobileApp`, and `renewSubscriptionInternal` in `lib/billing/scheduled.server.ts` now create their renewal invoice through `createWithFreshInvoiceNumber(companyId, 'client', (number) => tx.invoice.create(...), tx)`, with proper re-indentation (+2 per nesting level); pre-generated `invoiceNumber` lines deleted; imports swapped from `generateNextInvoiceNumber` to `createWithFreshInvoiceNumber` in all 7 files. Verified on fresh copies: zero remaining direct `generateNextInvoiceNumber` calls in those 7 files, zero `number: invoiceNumber` left, 9 helper call sites present (domains 3 including import, hosting 3, websites/vps/emails/mobile-apps/scheduled 2 each including import), all 9 files pass TS 5.7.3 syntax transpile, 0 em dashes.

### 7c. `PAYMENT_STATUSES` and MobileApp `'active'`

- `lib/core/constants.ts:222` - `PAYMENT_STATUSES` now `['paid', 'unpaid', 'partial']` (the const was defined but used nowhere in app/components/lib per clone grep, so zero-risk).
- MobileApp `'active'`: added to `mobileAppStatusSchema` in `lib/actions/validation.ts:139` and to both TS unions in `app/actions/services/mobile-apps.ts` (`UpdateMobileAppInput.status`:46, `updateMobileAppStatus` param:435), so `renewMobileApp`'s `'active'` write and the `setMobileAppStatus` call site now type-check and validate. This closes the known follow-up W5E flagged (its predicted `tsc` failure at that call site should now be gone).

### 7d. B18 verified (done by the services batch, not rebuilt)

All six service creates (Domain, Hosting, Website, VPS, Email, MobileApp) run service-row create plus `createSubscription` plus subscriptionId link-back plus `createInvoice` (initial invoice, `tx` passed) inside one `prisma.$transaction`, throwing on subscription or invoice failure. `createInvoice` accepts `tx` (`invoices.ts:162`). `createSubscription` (`subscriptions.ts:125`, accepts optional `tx`) validates the service link (B38: a non-empty serviceId must reference an existing row of the given serviceType in the same company/client; an empty serviceId is an unlinked manual subscription) and the domain link, and reads through `db` so a service created earlier in the same transaction is visible. B18 is confirmed done-by-services-batch; record it that way.

### 7e. Two honest-copy fixes found during W5F composition verification

- `lib/actions/validation.ts` (around :740) - the stale `createTransferSchema` comment ("the transfer form lets the owner record a transfer as completed or failed at creation") replaced with the true statement: transfers are always created pending; completion is a separate per-row action (`completeDomainTransfer`); the field stays optional so the schema accepts a caller-supplied status if one is ever sent. Verified by re-upload: old text gone, new text present, 0 em dash, transpile OK.
- `app/dashboard/emails/configuration/page.tsx` (:576-580) - the "Password hint" card said "******** (stored securely)". Verified against the current schema (`prisma/schema.prisma`, fresh upload): the `Email` model has NO password column at all; the only password fields in the schema are `User.password` and `WebsiteMigration.password` (AES-256-CBC encrypted). The row now reads "Password" / "Not stored in the panel". Verified by re-upload: old text gone, new text present, 0 em dash, transpile OK.

## 8. Deliberately left undone (with reasons)

- `InvoiceContext.updateSubscription`'s `const actionInput: any` (around :1775). Removing it needs null-to-undefined mapping for `serviceName`/`planName`/`notes`/`domainId`, which is behaviour-adjacent because Prisma treats null as "set to null" versus undefined as "not set". It does not fail `tsc`. Follow-up, not silently fixed.
- B33 completed-transfer `domainId` cannot persist (no column; needs a schema change). The "View domain" link works until reload, then is gone.
- `createTransferSchema.status` is dormant until context wires it (the context `addTransfer` does not pass status; the server defaults to `'pending'`).
- B31 Plan model plus actions need a schema change. Plans pages are read-only by design until then.
- B32 DNS-record storage plus `Subscription.nextInvoiceDate` column need schema changes. DNS editing is removed rather than faked; the detail page shows the subscription end date instead.
- B35 VPS location/OS/IP columns plus real restart wiring need schema changes / a provider integration that does not exist. Location/OS/IP are packed into `notes` (create flow and edit dialog use the same shape); restart does not exist and is not shown.
- `Payment.method` enum needs a code decision first (contradicted value sets, section 2).
- Mobile-app hosting/VPS unlink: the server accepts no null/empty value for `hostingId`/`vpsId`; the edit page omits the key when "None" is picked. Clearing those links needs a server follow-up.
- `generateSubscriptionServiceId` unused file; emails-page dead ExternalLink button (pre-existing, out of scope).
- Outside-`lib/**` C4 duplicates still unmerged: `parseScheduleDate` x2 (`subscriptions.ts:381-384`, `hosting.ts:236-239`), `computeEndDate` versus ad-hoc `setFullYear(+1)` (`domains.ts:324-326`), `daysFromNow` / day-diff math (`reminder-emails.ts:33-41` local midnight versus `subscriptions.ts:438-446` UTC midnight), derived-status thresholds duplicated in `app/dashboard/domains/page.tsx:44-50` and `app/dashboard/domains/[id]/page.tsx:28-33`, per-line totals recomputed inline in `components/invoices/invoice-display.tsx` `renderItem` instead of using `calculateLineItem*`.
- Reminder mail still does not use the shared SMTP resolver (batch 4 follow-up; it keeps its own DB-first SMTP block plus decryption).
- The Decimal serialization risk (batch 2 open item): `getAllInvoices`, `getInvoiceById`, `getAllPayments`, `getAllSubscriptions`, etc. return raw Prisma rows with Decimal fields to the client. Published evidence for this exact stack (Next.js 16 plus React 19 plus Prisma 7) says Decimal may not serialize across the server-action boundary (silent failures, `undefined` values, "Only plain objects" errors); tsc cannot catch it. The exact fix plan with the full return-site list is in `panel/docs/tasks/panel-fix-money/verify-after-run.md`. Smoke test in section 9.
- Password strength (B3) was not assigned in this batch.
- `updateSubscription` service-link existence on update (B38 second half): create is validated against real rows, update is shape/enum only.
- Reminder-email plain-text footer still says "Pencil for E-Marketing Ltd" (pre-existing copy; the LLC sweep is a separate pass).
- `domains/new/page.tsx` still carries `nextInvoiceDate` and empty `linkedServices` as type-required placeholders in its submit payload (the context drops them before the server call); making them optional in `types.ts` is a follow-up.
- `createTransferSchema` comment fix and the email password-hint fix (section 7e) are done; the `addDomainAsync` duplicate create path in the transfer flow is still exposed by the context and is to be deleted when the transfer page work is fully done (W5D decision).

## 9. Open verification - the owner must run this

No terminal access exists on the Mac from the agent side. Nothing below was run by any agent; every result so far is a file read, a syntax transpile, or a grep. The owner's terminal run is the gate before the GitHub push.

### 9a. Migration application order and pre-checks

Four migrations are PREPARED ONLY, none confirmed applied: batch 2 `20261126210000_money_to_decimal`, services `20261126214500_service_domain_links`, batch 5 `20261126223000_invoice_number_unique`, batch 5 `20261126223100_native_enums`. `pnpm db:migrate` applies unapplied migrations in timestamp order (Decimal, then service links, then B9, then B8).

Pre-checks first (MySQL client, DB `dipencil_panel`):

- MobileApp orphan check for the services migration: `SELECT id, domainId FROM MobileApp WHERE domainId IS NOT NULL AND domainId NOT IN (SELECT id FROM Domain);` (must return zero rows).
- B9 duplicate check: `SELECT companyId, number, COUNT(*) AS c FROM Invoice GROUP BY companyId, number HAVING c > 1;` (must return zero rows).
- B8 out-of-set check: `SELECT DISTINCT` the values of every converted column against its enum member list (15 queries; the column list is in section 2). Any stray value in the five no-catch-all columns (`Hosting.type`, `MobileApp.appType`, `Subscription.serviceType`, `ReminderLog.serviceType`, `BusinessEmail.type`) must be fixed manually first; the ALTER fails closed in strict mode.
- Optional cosmetic step: a few lines lost Prisma-format alignment; `npx prisma format` can realign.

Safe sequence (W5B): narrowing is now done, so run `pnpm db:generate` plus `npx tsc --noEmit` clean BEFORE `pnpm db:migrate`, then the full routine below.

### 9b. Verification routine (run every time, in the panel folder, in order)

```
npx prisma migrate status
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

Then apply the pending migrations and re-run the routine:

```
pnpm db:migrate
pnpm db:generate
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

Known expectations: `pnpm lint` previously showed 355 warnings, all unused-variable warnings, 0 errors; W5F's edits left a few pre-existing unused imports in the touched pages, which will appear as warnings, not errors. Anything new that is an error belongs to this batch and must be fixed before the push. `CRON_SECRET` must be present in panel/.env (batch 3) or scheduled billing fails closed.

### 9c. Smoke test for the Decimal serialization risk

Open Dashboard and Billing after the migrate. If the lists load with numbers, it is fine. If lists are empty, show `undefined`, or throw "Only plain objects" errors, it is the Decimal serialization issue from batch 2; the fix plan is in `panel/docs/tasks/panel-fix-money/verify-after-run.md`. Also confirm dashboard/invoice numbers display correctly after the Decimal migration.

### 9d. Owner test checklist

Batch 5 per-item checks (run the routine in 9b first):

- B2: create and update each service type with an invalid value (empty name, bad enum, negative price) and confirm the action refuses with a clear error instead of writing; confirm a valid create still works.
- B9: create two invoices in a row and confirm the numbers differ; confirm a duplicate number cannot be forced through the UI.
- B8: open every list page (clients, domains, hosting, VPS, emails, websites, mobile apps, subscriptions, invoices, payments) and confirm statuses render; change a status on each type and confirm it saves and reloads.
- B13/C4: open an invoice and confirm totals match the old math (subtotal, discount, VAT, total); check a date-heavy page (domains list) renders dates correctly.
- Plans pages: Hosting / VPS / Email plans pages show all plans with prices, resources and features, and have no Save, New, Delete, Add-Feature or Make-Featured control anywhere; the read-only note is visible.
- Domain detail: open a domain - no DNS editor card; nameservers show the registrar's defaults when none are stored; change registrar-relevant fields and save, reload, confirm they persist; pick a website/VPS in Linked Services, save, reload - the link persists; pick an email, save, reload - the email stays linked; unlink a website/VPS, save, reload - the link is gone; Billing Info shows the subscription end date.
- Domains list: linked-service badges now show real linked websites/emails/VPS (previously always "No links").
- Edit domain dialog: change the plan name, save, reload - the plan name persists (it now lives on the subscription).
- Transfer: create a transfer - it lands as Pending with no status/duration choice and no domain created; click Complete on a pending row - the domain appears in the portfolio with registrar nameservers and the toast points to Billing; click Mark failed - the row becomes Failed; reload after completing - the "View domain" link is gone (known gap, section 8).
- VPS: cards have no Restart button; Stop toasts "VPS suspended", Start toasts "VPS reactivated"; Edit opens the dialog (edit name/plan/specs/status/expiry/domain/location/OS/IP, save, reload to confirm); Renew creates a renewal invoice and reloads the page.
- Email edit dialog: row menu, "Storage Allocation" opens the edit dialog (Credential Manager is gone); change handle/domain/storage/status/expiry, save, reload to confirm. Domain picker is required - saving without one shows an error.
- Mobile app edit: from an app detail page click Edit - the `/dashboard/mobile-apps/<id>/edit` page loads (previously 404); edit fields including domain/hosting/VPS pickers, save, and confirm it returns to the detail page with the changes.
- Emails page: the create-mailbox modal has no password field; the mailbox limit/plan level now derives from the domain's real subscription plan; use Plans and Upgrades, select a plan and a domain with a subscription - the upgrade succeeds; for a domain with no subscription, a clear error appears instead of a false success.
- Email configuration: the bottom card reads "Check setup details" with copy stating no connection is attempted; clicking it with everything filled reports details complete, and with missing fields reports what is missing - nothing claims a connection test passed. The mailbox details card now reads "Password / Not stored in the panel" instead of a fake masked hint.
- Guards: as a non-super-admin user, attempt to delete a user and a role; both must refuse. As super-admin, both must work.
- Currency: Settings, Currency and Rates - press Generate Rates, confirm the fields are replaced (not merged) and the label shows the live source host; edit a value, press Update Rates, reload, confirm the edited value saved.

## 10. Ship-confirmation honesty note

Batch 5 code work is done across all six areas plus the coordinator fixes, and batch 4 (email honesty) is done as well. The batches 1-3, services, email, and structural code is in place on the Mac. What is NOT yet confirmed is the owner's terminal gate: the four prepared migrations are unapplied, the verification routine has not been run against this batch, the Decimal serialization smoke test has not been run, and the test checklists in section 9d (plus the batch 1, batch 4, and services checklists) have not been confirmed. Do not claim 100% fixed, and do not push to GitHub, until the owner runs section 9 and the results are clean. The remaining known follow-ups are listed in section 8; none of them blocks the push by itself, but the B33 `domainId` gap, the `InvoiceContext` `any`, and the Decimal serialization risk must be understood as open, not fixed.
