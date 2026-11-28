# Panel Fix Services - Report (unify all services, domain-anchored)

- **Date:** 2026-11-26
- **Project:** `/Users/dipencil/Development/pencil/panel` (diPencil Panel, Next.js 16 + React 19 + TypeScript strict + Tailwind 4, Prisma 7 + MySQL/MariaDB via XAMPP)
- **Source:** audit report `docs/tasks/panel-full-audit/report.md` (client-journey verdict, B18 one billing policy, B20, B31-B38), batch 1 auth report, batch 2 money report, batch 2 `verify-after-run.md` (Decimal rules), batch 3 scheduled report (cron route, scheduled runner, domain transaction pattern).
- **Method:** Six parallel workers, one per area, each reading the cited files before editing, with strict file ownership so no file was edited by two workers (schema: Worker S; domain+hosting: Worker A; VPS+email: Worker B; website+mobile app: Worker C; billing core: Worker D; UI wiring: Worker E). The coordinator then re-read every shared file, uploaded all 13 core files to the VM, checked them, made 7 coordinator fixes, and ran a TypeScript 5.7.3 syntax-only transpile check. No terminal check was possible from here; the owner must run the commands in the verification section.
- **User instruction that redirected this batch:** fix all services before batch 4 (email honesty). Original brief said domain required everywhere; the user corrected this mid-batch (2026-11-26 ~21:44 EET) to the refined model below. All six workers were interrupted and re-briefed on the refined model before finishing.

## The refined model (user decision, replaces the first brief)

Domain is the anchor, but NOT mandatory for every service. A client can have a website with no domain.

Link graph (in the order the user works):

```
Client -> Hosting / VPS (optional domain link)
       -> Domain (optional hosting link + internal/external flag)
       -> Website / Email / MobileApp (domain picker; Email needs one, Website may have none)
```

Rules, and why each link is optional or required:

- **Hosting / VPS are infrastructure.** The user adds all his hosts to the client FIRST, before any domain exists. So the domain link on Hosting and VPS is OPTIONAL at creation and editable later (update actions accept `domainId`). Hosting already had `primaryDomain` (`domainId`); VPS had no domain link and got one.
- **Domain carries two new facts.** Each domain is linked to the hosting it lives on (optional `hostingId`, validated to the same client+company) and carries an internal/external flag (`hostingType`: `internal` = the domain is with us / hosted by us, `external` = registered elsewhere / not with us). Default `internal` for existing rows. Shown in the domain form and list.
- **Website / MobileApp: domain optional.** A website can exist with no domain. The form still ASKS which domain it belongs to (picker in every add/edit form), but creation succeeds without one.
- **Email: domain required.** An email service belongs to one primary domain; creation rejects a missing or foreign domain.
- **Every service still auto-creates Subscription + first Invoice in one transaction**, exactly like `createDomain` does after batch 3. Invoices carry the domain name when a domain is linked and fall back to the service name when there is none. Renewal for every service goes through its Subscription via the existing scheduled runner.

## What changed

### Schema (Worker S)

- `prisma/schema.prisma` (613 to 645 lines, +32) - Domain gains optional `hostingId` + relation `hosting` (`DomainHosting`, SetNull) and `hostingType String @default("internal")`, plus back-relations `hostingsAsPrimary`, `vpsAsPrimary`, `emailsAsPrimary`, `websitesAsPrimary`, `mobileAppsAsPrimary` and `@@index([hostingId])`; Hosting gains `domains Domain[] @relation("DomainHosting")` (existing `domainId`/`primaryDomain` untouched); VPS gains `domainId String?` + `domain` (`VPSPrimaryDomain`, SetNull) + index; Email gains `domainId String?` + `primaryDomain` (`EmailPrimaryDomain`, SetNull) + index; Website gains `domainId String?` + `primaryDomain` (`WebsitePrimaryDomain`, SetNull) + index; MobileApp soft `domainId` becomes a real relation `domain` (`MobileAppPrimaryDomain`, SetNull) + index. All new links nullable, so existing rows are safe.
- `prisma/migrations/20261126214500_service_domain_links/migration.sql` (new, 34 lines, 1527 bytes, PREPARED ONLY, never run) - adds `Domain.hostingId` + `Domain.hostingType` (NOT NULL DEFAULT 'internal'), `VPS/Email/Website.domainId`, 5 indexes, 5 FK constraints (all ON DELETE SET NULL ON UPDATE CASCADE). No `ADD COLUMN` for `MobileApp.domainId` (the column already existed); only its index + FK are added. Timestamp is later than batch 2 `20261126210000_money_to_decimal`; no collision.
- **Forced deviation, all workers notified:** Email and Website could NOT use a relation field named `domain` because both models already have a `domain String` (domain-name text) field. Their relation field is `primaryDomain`, exactly like Hosting's existing pattern. Relation names are exactly as contracted. Code must use `email.primaryDomain` / `website.primaryDomain` for the relation; `email.domain` / `website.domain` remain plain name strings. `vps.domain` and `mobileApp.domain` are as contracted. Worker B never received this correction (it had already finished), but verification showed its code only uses the `domainId` scalar and the `domain` string, so it is unaffected.

### Service actions: one billing policy for all (Workers A, B, C)

Every create below does service + Subscription + first Invoice in one `prisma.$transaction`, throwing on subscription/invoice failure so nothing persists; required-field validation; domain validated to the same client+company when provided; totals via `calcTotals` with company VAT (`Number(company?.taxRate ?? 0)`); first invoice due +7 days; subscription `serviceName` and invoice item description include the domain name when linked, else the service name.

- `app/actions/services/domains.ts` (507 lines) - `CreateDomainInput` gains optional `hostingId` / `hostingType` (L28-30); `createDomain` validates an optional `hostingId` (same client+company) and `hostingType` (`internal`/`external`, default `internal`), persists both (L112-136, L158-159); `updateDomain` allow-lists both (L247-248, L267-287, L310-311). The batch 3 transaction was verified already correct and is otherwise untouched.
- `app/actions/services/hosting.ts` (555 lines before coordinator edits) - `createHosting` rewritten (L60-238): optional domain, transaction, subscription (`serviceType 'hosting'`, `endDate` = supplied `expiryDate` else `computeEndDate`), first invoice; old "No subscription or invoice is created here" comment removed; `updateHosting` already accepted `domainId` changes (verified, no change needed). `renewHosting` / `renewHostingWithSchedule` verified still using `calcTotals` + VAT. Coordinator fix: `createHosting` now returns `{ hosting, subscription, invoice }` like the other five creates (it previously dropped subscription/invoice from the return, so Billing lists would not update until reload); both renew functions now label the renewal invoice with the domain name when linked (domain lookup + `displayName`, fallback to hosting name).
- `app/actions/services/vps.ts` (383 lines) - `createVPS` rewritten (L71, optional domain); `updateVPS` accepts `domainId` (L228, link/re-link/unlink); new `renewVPS` (L298, mirrors `renewHosting`, `calcTotals` + VAT, `toMoneyNumber` price).
- `app/actions/services/emails.ts` (365 lines) - `createEmail` rewritten (L68, `domainId` REQUIRED); `Email.domain` string is set from the validated Domain row and `domainId` stored as anchor; `updateEmail` accepts `domainId` and re-syncs the `domain` string, clearing rejected (L211); new `renewEmail` (L280).
- `app/actions/services/websites.ts` (149 to 393 lines) - `createWebsite` rewritten (L74-228, optional domain); `updateWebsite` accepts `domainId` (L230-303); new `renewWebsite` (L305-381). `domain` string is set from the Domain row when linked and the user-entered value is kept when not linked; `linkedDomain` holds the linked domain NAME (not the id) while linked and is cleared on unlink, because existing callers pass a name there.
- `app/actions/services/mobile-apps.ts` (336 to 555 lines) - `createMobileApp` rewritten (L157-345, optional domain); `updateMobileApp` accepts `domainId` incl. unlink (L347-420); new `renewMobileApp` (L472-555); `hostingId`/`vpsId`/`emailIds` are validated to the same client when provided.
- Return shapes are additive: the other five creates now return `{ row, subscription, invoice }` (was `{ row }`); `createHosting` now matches after the coordinator fix.

### Billing + renewal core (Worker D + coordinator)

- `lib/billing/billing-utils.ts` - `subscriptionInvoiceLineName` now takes an optional domain name and returns `"Service - example.com"`, deduped when the service name already is/contains the domain, never blank; new `resolveSubscriptionDomainName` (L148-206) for all six service types with fallback order subscription `domainId` -> linked service row `domainId` FK -> email/website `domain` text -> a domain pointing back at the subscription; `domainNameById` helper (L115-132). The `domainId` read on vps/email/website rows uses a narrow optional-field cast (redundant now that the schema landed, harmless).
- `lib/billing/scheduled.server.ts` - B38 fix: `renewSubscriptionInternal` no longer leaves `updateEndDate = subscription.endDate` on the first invoice; both branches now extend via `computeEndDate(subscription.endDate, subscription.billingCycle)` (L61, L67-75); renewal description now uses the resolver + new line-name helper (L46-51). Rest of batch 3 scheduled code verified intact.
- `app/actions/billing/subscriptions.ts` - `createSubscription` validation (L128-168): `serviceType` must be one of `domain, hosting, vps, email, website, mobile_app` (else `Unknown service type`); empty `serviceId` is allowed and stored as `''` meaning an explicitly unlinked manual subscription; a non-empty `serviceId` must reference an existing row of that type in the same company+client (reads go through `tx`, so a service created earlier in the same transaction validates); `domainId` validated when provided (already present, L167). `renewSubscriptionWithSchedule` resolves the domain name (L351) and passes it into the line name (L382).
- `app/actions/billing/invoices.ts` (coordinator fix) - `generateInvoiceFromSubscription` now resolves the domain name (`resolveSubscriptionDomainName`) and builds its item description through `subscriptionInvoiceLineName` (import L7), keeping the Annual/Monthly prefix: `"Annual - Hosting - example.com"`. Previously it built `"Monthly - <serviceName>"` with no domain name. `calcTotals` routing verified intact (batch 2 fix).
- `lib/services/subscription-service-id.ts` - deliberately UNCHANGED (still exports the random `X-12345678` generator; nothing imports it any more, see left-undone).

### UI wiring (Worker E)

- `context/InvoiceContext.tsx` - new `ServiceCreateResult` type (L93); all five adds converted to async result-returning with optimistic rollback + surfaced server error + subscription/invoice mapping from `res.data`: `addWebsite` (L165, passes `domainId` L1498), `addEmail` (L1932, validates `domainId`), `addVPS` (L2000), `addHosting` (L2066), `addMobileApp` (L2213); `addDomain`/`addDomainAsync` accept and forward `hostingId`/`hostingType` (L171-172, L1613, L1666); mappers now carry `hostingId`/`hostingType`/`domainId` (L357, L380, L399, L427). Money coercions (`Number(...)` in all `mapDb*`) and batch 3 `addDomainAsync` rollback re-read and intact.
- `lib/core/types.ts` - additive optional fields only: `Domain.hostingId`/`hostingType` (L185-187), `Website.domainId` (L151), `VPS.domainId` (L271), `Email.domainId` (L222).
- `app/dashboard/hosting/new/page.tsx` - submit awaits `addHosting` (L160-170); success toast/invoice copy conditional on `subscriptionCreated` (L192); step-4 domain picker was already optional ("No domain (skip)").
- `app/dashboard/vps/new/page.tsx` - step-2 target no longer required; "No domain yet / No website yet" option added (L451); submit awaits `addVPS` and passes `domainId` only for domain targets (L311-327).
- `components/vps/create-vps-modal.tsx` - new required `domains` prop (L42); optional domain picker filtered by selected client (L300-309); `domainId` in payload (L150); `handleConfirm` awaits `onCreate` and closes only on success (L133).
- `app/dashboard/vps/page.tsx` - passes `domains` to the modal (L280); `onCreate` awaits `addVPS`, toasts only on success, returns boolean (L284-302).
- `app/dashboard/emails/page.tsx` - B36 fixed: domain must exist (error toast if not found, L225), `'unknown'` client fallback removed, real `domainId` passed (L247), create awaited before success toast/modal close (L244); domain Select now value-bound.
- `components/websites/create-website-wizard.tsx` - step-3 copy now states linking a domain record is optional but a domain name is needed (L411); submit guard blocks the skipped-step empty-domain dead end with a clear error (L235). The "linked to domain" toast is now TRUE: context passes `domainId` and the server persists it and syncs the name strings.
- `components/websites/website-form.tsx` - optional "Linked Domain" picker in the edit form (L130-132), prefilled from `website.domainId` (L61), saved via `domainId` (null unlinks, L77); create branch awaits `addWebsite` (L94).
- `components/mobile-apps/create-app-wizard.tsx` - submit awaits `addMobileApp` (L206-227); "Subscription and invoice generated." toast now conditional on `result.subscriptionCreated` (L232); step-3 domain picker was already optional.
- `app/dashboard/domains/new/page.tsx` - hosting picker (same-client hostings, L384-392) + "Domain location" internal/external select defaulting to internal (L401), passed to `addDomainAsync` (L242-243).
- `app/dashboard/domains/[id]/page.tsx` - same hosting picker + flag in the edit form (L281-294), saved via `updateDomain` (L135).
- `components/domains/edit-domain-dialog.tsx` - same hosting picker + flag in the list edit dialog (L193-211), saved via `updateDomain` (L88).
- `app/dashboard/domains/page.tsx` - Internal/External badge under each domain name (L282).
- `app/dashboard/billing/subscriptions/new/page.tsx` - random service-id generator removed entirely (no `generateSubscriptionServiceId` references left): new "Service" picker of existing rows of the selected type, filtered by client (L293-337, L601-619), shows the real linked service id, validation requires a pick (L343); service pick auto-fills the display name; domain picker now client-filtered (L639).

## Coordinator verification (beyond the workers)

- Uploaded all 13 core files from the Mac and checked the pinned copies: 0 em dash (U+2014), 0 `@ts-ignore`, 0 new `any` in all of them. The 3 `any` hits in `InvoiceContext.tsx` are pre-existing (`(d as any).renewalDate` / `(d as any).nextInvoiceDate` in the mappers, `actionInput: any`); the other `any` word matches in the service files are the English word in comments ("if any").
- TypeScript 5.7.3 `transpileModule` (syntax-only) on all 11 TS/TSX files: 0 errors. This is syntax only and cannot catch type errors (notably Prisma client types before regeneration); full `npx tsc --noEmit` still needs the owner run on the Mac.
- Verified composition by reading: `createSubscription` accepts `domainId` and validates it (subscriptions.ts L167); the resolver uses `domainId` scalars + Domain lookups, so it does not depend on relation field names; Email/Website code uses the `domainId` scalar and the `domain` name string only (no `domain` relation), so the `primaryDomain` deviation is safe; schema diff matches the contract exactly; migration SQL matches the schema (5 FKs, 5 indexes, `hostingType` default 'internal').
- Verified the modification-time sweep: every worker file landed with the expected size and timestamp (latest: `invoices.ts` 20:02:09Z, `hosting.ts` 20:01:50Z, both coordinator edits).
- Coordinator fixes made during verification (7 edits): `createHosting` return shape (subscription + invoice now returned); hosting renewal invoice labels carry the domain name in both `renewHosting` and `renewHostingWithSchedule`; `generateInvoiceFromSubscription` routes its description through `subscriptionInvoiceLineName` + `resolveSubscriptionDomainName`.
- Batch 1 auth guards, batch 2 money code, and batch 3 scheduled code verified intact except where this batch genuinely changed them (B38 fix, line-name helper, `createSubscription` validation). `.env` never opened. No secret read, printed, or copied.

## Existing data and backfill

Services created before this batch have no Subscription (their `subscriptionId` is null), so the scheduled runner never touches them. Backfill path, manual, owner-run:

1. For each old service, go to Billing > Subscriptions > New, pick the service type, pick the existing service row in the new Service picker, set price/dates, save. The scheduled auto-renewal will then cover that subscription (the runner iterates Subscription rows).
2. Known gap: creating the subscription this way does NOT set the service row's own `subscriptionId` back (the manual page has no link-back step). Consequences: the service detail page will not show the subscription link, and the per-service manual renew/suspend actions skip the subscription update when `subscriptionId` is null (they still create the renewal invoice). A link-back admin action (set `subscriptionId` on the service row from an existing subscription) is the follow-up; it was not built in this batch. Do not hand-edit production rows without a backup.
3. Before running the migration, check for orphan `MobileApp.domainId` values (previously unchecked soft references). If any row holds a `domainId` that is not a real `Domain.id`, the FK creation fails at migrate time. Run in the MySQL client first: `SELECT id, domainId FROM MobileApp WHERE domainId IS NOT NULL AND domainId NOT IN (SELECT id FROM Domain);` and null out any orphans: `UPDATE MobileApp SET domainId = NULL WHERE domainId IS NOT NULL AND domainId NOT IN (SELECT id FROM Domain);` The four new `domainId` columns are empty/NULL by construction, so they carry no such risk; `Domain.hostingType` defaults to 'internal' for all existing rows.

## Deliberately left undone (with reasons)

- B31 plan catalogues are local-only (no Plan model; `updateEmailPlans`/`updateVpsPlans`/etc. are still in-memory setters; save toasts still claim persistence). Needs a Plan model + actions; batch 5 structural debt.
- B32 phantom fields: DNS records, `planName`, `nextInvoiceDate` on Domain, and `Subscription.nextInvoiceDate` are still UI-only and silently discarded on save. Domain linking itself is now real (`domainId` FKs), but the DNS/plan-name controls were not removed or persisted. `addWebsite`'s domain-side link-back (`linkedServices` via `updateDomainAction`) is kept for in-session consistency, but the server still strips `linkedServices` on update; the persisted link is `website.domainId`.
- B33 transfer completion: `completeDomainTransfer` is still dead code; transfer rows still stay `pending`; no UI moves a transfer to completed.
- B34 hardcoded Hostinger nameservers and fabricated DNS records on domain create: untouched.
- B35 VPS restart button is still a toast-only fake; VPS has no edit form (only a status toggle); Email has no edit form either, so no domain picker could be added there. MobileApp Edit button still links to `/dashboard/mobile-apps/[id]/edit`, which does not exist (B37 edit route not built).
- B36 email password field is still collected and thrown away (no password column); "Test configuration" still tests nothing; the upgrade-plan chain still depends on `domain.host.planName`, which the mapper never populates.
- `updateSubscription` still allows free change of `serviceType`/`serviceId` (B38 second half, partially done: create is now validated, update is not).
- `addSubscription` in InvoiceContext is still sync/fire-and-forget: the new-subscription page toasts success before the server responds, and a server rejection removes the optimistic row with no error toast. The page-level fake-id failure mode is fixed (real service picker), but the silent-failure UX remains.
- `generateNextInvoiceNumber` is still called outside the transaction in the renew actions (pre-existing race, batch 3 noted; same in `renewDomain`/`renewHosting`/`renewVPS`/`renewEmail`/`renewWebsite`/`renewMobileApp`).
- `billingCycle` is not restricted to `monthly`/`yearly` (`computeEndDate` treats anything else as monthly).
- `renewHosting` / `renewHostingWithSchedule` still pass the raw company `taxRate` (Decimal) as invoice-item `vat` and into `calcTotals` (pre-existing batch 2 pattern; `calcTotals` coerces internally).
- `onetime` websites: `createWebsite` sets `autoRenew` false and `endDate` = start date, but `renewWebsite` would still extend one by a month via `computeEndDate`'s fallback; consider an explicit refusal instead.
- `lib/services/subscription-service-id.ts` is now unused (nothing imports it) but was not deleted; the owner can delete the file.
- Spotted during verification, pre-existing, not fixed here: `ensureDipencilInternalClient` in `app/actions/billing/invoices.ts` still creates the internal client as 'Pencil for E-Marketing Ltd.' while the company name decision is LLC. Needs an owner decision (internal record name).
- No launchd/crontab for the cron route (batch 3, owner machine config); the "Run renewals now" button and the cron route are the triggers.
- No terminal verification was possible from here (see below).

## Owner must run (Mac terminal, in `panel/`)

Pre-migration orphan check (MySQL client, database `dipencil_panel`):

```sql
SELECT id, domainId FROM MobileApp WHERE domainId IS NOT NULL AND domainId NOT IN (SELECT id FROM Domain);
```

If any rows come back, null them out first:

```sql
UPDATE MobileApp SET domainId = NULL WHERE domainId IS NOT NULL AND domainId NOT IN (SELECT id FROM Domain);
```

Then, in `panel/`:

```
npx prisma migrate status
pnpm db:migrate
pnpm db:generate
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

`pnpm db:migrate` applies `20261126214500_service_domain_links`; `pnpm db:generate` regenerates the Prisma Client with the new relations (required before `tsc` can pass). The user declined a DB backup before the batch 2 Decimal migration; no backup was taken for this migration either. If the owner wants one before migrating, say so first.

GitHub push (user instruction, after finishing): the repo is https://github.com/diPencil/dipencilpanel (SSH: git@github.com:diPencil/dipencilpanel.git). The remote is BEHIND local (none of today's work is on GitHub yet) and the local panel folder has no `.git`, so the push step must connect local to this remote first (git init + remote add + fetch/reconcile, or clone + copy). Never force-push main or reset --hard over user work (repo AGENTS.md rule). Pushing needs terminal commands the user runs; Muse cannot run terminal on the Mac.

## Owner test checklist

1. Create each of the 6 services for one client on one domain; check a Subscription + first Invoice are created and the invoice line shows the domain name.
2. Create a Website and a Hosting with NO domain; check both succeed and the invoice shows the service name.
3. Create an Email with no domain; it must be rejected with a clear error.
4. Create a Hosting first, then a Domain linked to that hosting with flag internal; check the domain form and list show the hosting link and the Internal badge; flip the flag to external and save.
5. Link a domain to an existing Hosting via its edit form; check the link persists after reload.
6. Manual renew for each service (Domain, Hosting, VPS, Email, Website, MobileApp); check the renewal invoice, the extended end date, and the domain name on the invoice line.
7. Click "Run renewals now" as super-admin (or curl the cron route with the CRON_SECRET); check overdue invoices get marked and subscriptions within 7 days renew, with no duplicate invoice when an unpaid one already exists.
8. Billing > Subscriptions > New: pick a real service from the Service picker; check creation succeeds and no fake id is used. Create one manual subscription with no service (empty service id); check it saves as unlinked.
9. Billing lists show the new subscription/invoice without a reload (including Hosting, fixed by the coordinator return change).
10. Client delete refusal still works (batch 3 A8) and a client with no financial records still deletes.
11. Backfill one old service via the manual subscription flow (see above) and confirm the scheduled runner picks it up; note the link-back gap.

## Open verification items

- Full `tsc --noEmit`, `pnpm lint`, `pnpm check:money`, `pnpm db:audit`, `pnpm dev` on the Mac after the migration + client regeneration (syntax-only transpile passed here, but type errors, including Prisma client types, can only be caught there).
- Whether the migration applies cleanly (orphan `MobileApp.domainId` check above).
- The 11-item test checklist above, especially the no-domain creates, the Email rejection, and the Hosting return-shape fix.
- Batch 4 (email honesty: B21, B22, B30, B29) is still pending after this batch; the coordinator is waiting for go-ahead before starting it.
