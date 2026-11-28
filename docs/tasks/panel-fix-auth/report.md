# Panel Fix Batch 1 - Auth Holes (A1, A2, A3, A4, A5, A10, A11, B1)

- **Date:** 2026-11-26
- **Project:** `/Users/dipencil/Development/pencil/panel`
- **Source:** `docs/tasks/panel-full-audit/report.md`, ordered fix list item 1 (auth holes first)
- **Scope:** batch 1 only. Batches 2-5 (money, scheduled work, email, structural debt) are not started.
- **Method:** four parallel workers, one per area, each reading the cited files before editing. Read-only verification: every changed file was re-read in full after editing. No terminal access exists on the Mac, so no `tsc`, `lint`, or test run was possible; that is an open verification item below.
- **Constraints honoured:** no secret value was read, printed, or copied (panel/.env was never opened); the existing admin account and its password were not changed; no users or roles were deleted; strict TypeScript, no `any` added, no `@ts-ignore`; minimal surgical edits only; no money/billing/invoice calculation code touched.
- **Line numbers:** as reported by each worker at verification time. `app/actions/auth/company.ts` was edited by two workers concurrently; the coordinator re-read it in full afterwards and confirmed both sets of changes compose (guard at ~218, `withoutMailPasswords` at 57-68, blank-password handling at ~230-236).

## A1 - Hardcoded fallback JWT secret removed (fail closed)

Why: anyone who read the repo could mint a valid session JWT for any user, including super-admin, on any deployment without `AUTH_SECRET`.

- `lib/auth/auth.ts` - Removed the `FALLBACK_AUTH_SECRET` literal. `getSecret()` (:21-27) now reads `process.env.AUTH_SECRET` only and throws when it is unset or empty. `verifySessionToken` and `getSessionTokenIssuedAt` obtain the secret before their `try` blocks (:63, :86), so a missing-secret error propagates instead of being swallowed as "invalid token". `createSessionToken` calls `getSecret()` at signing, so login fails loudly.
- `middleware.ts` - Removed the fallback literal. Its `getSecret()` (:21-27) throws when `AUTH_SECRET` is unset or empty; `getSessionPayload` obtains the secret before its `try` block (:33). A protected request carrying a cookie fails closed instead of verifying against a published secret. Public paths, static assets, and `/api/*` pass through without a secret check, unchanged.
- `lib/auth/account-activity.server.ts` - Removed the fallback literal; `jwtSecretKey()` (:15-21) throws when `AUTH_SECRET` is unset or empty; `fetchAccountActivity` obtains the key before its `try` block (:91).
- `lib/migration/migration-utils.server.ts` - Removed the fallback literal; `getEncryptionKey()` (:18-24) throws when `AUTH_SECRET` is unset or empty. Key derivation (`substring(0, 32).padEnd(32, '0')`) and `encryptPassword`/`decryptPassword` behaviour are unchanged, so passwords encrypted under the real env secret still decrypt.
- `scripts/mint-test-sessions.ts` - Kept (standalone `npx tsx` helper, no package.json script references it, nothing imports it). It now requires `AUTH_SECRET` from the environment: `main()` throws before any DB work when it is unset (:23-26), and `mint()` takes the secret as a parameter (call sites :71-72).
- All checks are lazy (at first sign/verify/encrypt use, not at import), treat an empty string as unset, and add no `any`, no `@ts-ignore`, no em dash. Exports and signatures are unchanged except `mint()`, which gained a `secret` parameter with both call sites updated. `lib/auth/api-auth.ts` and `auth-guard.ts` needed no edits: they verify through `getSession()` from `auth.ts`, so the central fix covers them.
- Local login is unaffected: the audit established the local `.env` already sets a generated secret, so the fallback was never active locally.

## A2 / A5 / A3 - Permission enforcement

Why: any tenant user could create a `["*"]` role and assign it to themselves, reset the admin password, or rewrite company settings and SMTP credentials.

- `lib/auth/api-auth.ts` - New guard `requirePermission(session, module, action)` at :161-182 (`PermissionResult` type at :147-149). Looks up the caller's role permissions, returns `{ ok: true, isSuperAdmin }` when `hasPermission(permissions, module, action)` passes, else `{ ok: false, response: 403 }`. Denies by default (unknown user, missing role, unparseable JSON fail closed) and honours both permission shapes exactly as `hasPermission` reads them, including its object-branch `*`-module behaviour.
- `app/actions/auth/users.ts` (import added line 4) - `createUser`: `requirePermission(session, 'users', 'create')` at :55-59; A3 role check at :79-88 (rejects unless `role.companyId === input.companyId`; rejects a full-access role unless the caller is super-admin). `updateUser`: `requirePermission(session, 'users', 'edit')` at :123-127; A3 role check at :134-145; password-reset / `roleId`-change super-admin-only gate at :147-150.
- `app/actions/auth/roles.ts` (import line 3) - Super-admin only: `createRole` guard at :47-49, `updateRole` guard at :63-65 (`requireSuperAdminSession()` then the existing `requireTenantAccess`).
- `app/actions/auth/company.ts` - `updateCompany`: `requireSuperAdminSession()` at ~218, replacing `requireSession()`. The inner own-company check was kept as a second layer. Decision: there is no `settings` module in the roles UI (`app/dashboard/management/roles/page.tsx:14` defines `dashboard, clients, domains, hosting, emails, vps, websites, mobile_apps, billing, users, companies, roles`), so `updateCompany` is super-admin only; using the existing `companies.edit` permission would still let a tenant admin rewrite SMTP credentials, which is the A5 hole itself.
- `app/actions/communications/email-config.ts` (import line 3) - Super-admin only: `testOutgoingSmtpAction` guard at :35-38, `testIncomingMailAction` guard at :119-122.
- Owner not locked out: the guard delegates to the existing `hasPermission()`, so the array `["*"]` (seeded Admin role) passes every module/action check, as does the object shape's `*` module. `loginAction` updates `lastLogin` directly via Prisma, not via `updateUser`, so login is unaffected.
- A3 note: the role check compares `role.companyId` against the target `companyId` argument, as the audit fix states, not the caller's own company. For non-super-admins these are identical (`requireTenantAccess` enforces it); for the super-admin owner it preserves the operator-console flow of creating users in another company with that company's roles.

## A4 - Bootstrap password removed from the repo

Why: the published default admin password was a live admin credential in any non-production deployment, and its session could rotate the password and lock the owner out.

- `prisma/seed.ts` - Removed the literal everywhere (was lines 60, 66, 80) and the `bcrypt.compare` check against it. Added `import { randomBytes } from 'node:crypto'` (:7). An existing admin is now left completely untouched (:39-44: no password comparison, no re-flagging, just a log line and return). Seed password choice (:51-54, documented in the comment above it): use `SEED_ADMIN_PASSWORD` when set, otherwise generate a single-use random password (`randomBytes(18).toString('base64url')`) and print it once at runtime (:75-79). The generate route was chosen over env-var-only so a fresh seed never fails silently and never falls back to a literal. The account still gets `mustChangePassword: true`, so first login must rotate it.
- `app/actions/auth/auth.ts` - Removed the `PUBLISHED_BOOTSTRAP_PASSWORD` constant (was lines 24-30) and the production-only refusal block that depended on it (was lines 104-112). A short comment now stands where the refusal was, explaining there is nothing to refuse and not to reintroduce a hard-coded refusal. `forceChangePasswordAction` left unchanged: it already requires a flagged session and refuses the current password as the new one.
- `README.md` - The same literal was also published here (sign-in table ~line 131 and Security notes ~line 349). Removed both and rewrote them to point at the generated password / `SEED_ADMIN_PASSWORD`, and dropped the now-untrue "production refuses the published password" claim.
- Left undone (deliberate): the refusal was NOT made unconditional. The owner's live admin password may still be the old bootstrap one, and an unconditional refusal would lock the owner out; the current password cannot be verified without reading secrets, which is forbidden. Mitigation: the literal no longer exists anywhere in the repo, fresh seeds get a random password, and the forced-rotation flag still gates first login.

## A10 - Database export/import no longer leaks or accepts credentials

Why: a super-admin session (or a crafted backup file) could dump or inject a complete credential set in one download/upload.

- `app/api/database/route.ts` - New `EXPORT_SECRET_FIELDS` + `stripExportSecrets()` (:73-90): GET strips `User.password`, `Company.smtpPass`/`imapPass`, `WebsiteMigration.password` from exported rows (applied at :125-126). New `sanitizeImportRow()` (:98-111): POST deletes `User.password` from incoming rows and replaces `Role.permissions` with `'{}'` (empty set; required field, and `hasPermission` parses `'{}'` as no permissions) instead of importing it verbatim, so a crafted backup cannot inject an admin account or a wildcard role. POST now rejects `version !== BACKUP_VERSION` with 400 (:169-174). `importedCounts` now uses the `createMany` result count (`result.count`) instead of `rows.length` (:201-206), so skipped duplicates are not counted.
- Intended trade-off: a backup restored this way does NOT restore user passwords; they must be reset after restore.

## A11 - Company mail passwords no longer leave the server

Why: `getCompany`/`getCompanies` returned the full Company row, including plaintext SMTP/IMAP passwords, to any own-company user.

- `app/actions/auth/company.ts` - New `withoutMailPasswords()` helper (:57-68): strips `smtpPass`/`imapPass` and adds `smtpConfigured` / `imapConfigured` booleans. Applied in `getCompanies` (:121), `getCompany` (:141), and also to the return values of `createCompany` (:153) and `updateCompany` (:242), because those returns flow straight back into client state through `InvoiceContext` and would otherwise re-leak the passwords on every save. `updateCompany` now ignores blank `smtpPass`/`imapPass` (:230-236: blank means "keep the stored one"), since the form now sends blank when the user did not type a new password; without this, saving email settings would have wiped the stored passwords.
- Callers checked: the only UI consumer of the stored values was `EmailConfigTab`, fed via `InvoiceContext.getCompanies()` to `mapDbCompany()`.
  - `lib/core/types.ts:37,49` - Added optional `smtpConfigured` / `imapConfigured` to `Company`.
  - `context/InvoiceContext.tsx:701,712` - `mapDbCompany` passes the two booleans through (the old `smtpPass`/`imapPass` mapping now just yields `''`).
  - `components/settings/email-config-tab.tsx` - Password fields are now write-only: initialised and reset to `''` (never pre-filled from the server), and the "Configured - leave blank to keep existing" placeholders now use `company.smtpConfigured` / `company.imapConfigured` (:402, :580). SMTP test still works with a blank password: `testOutgoingSmtpAction` already falls back to the stored server-side value.

## B1 - Cross-tenant reference IDs verified (IDOR)

Why: an invoice, subscription, or domain in tenant A could be linked to a client in tenant B, and `getInvoiceById` would then expose that other tenant's client record.

- Pattern used everywhere (copied from `createPayment` in `payments.ts`): `prisma.client.findFirst({ where: { id, companyId }, select: { id: true } })` before the write, rejecting with `{ success: false as const, error: 'Client not found' }`. Foreign ids (`subscriptionId`/`domainId`/`hostingId`/`vpsId`/`emailIds`) get the same treatment with `findFirst({ id, companyId, clientId })` and a "not found or does not belong to this client" error. All checks sit before their write. `payments.ts` itself needed no change.
- `app/actions/billing/invoices.ts` - `createInvoice`: clientId check at :152-156; subscriptionId check (must belong to companyId and to the same client) at :159-166, before `prisma.invoice.create` (:190). `updateInvoice`: new clientId check at :229-234 (only when a new clientId is supplied); new subscriptionId check against the effective client (new clientId if supplied, else the invoice's existing client) at :237-248, before the update transaction.
- `app/actions/billing/subscriptions.ts` - `createSubscription`: clientId check at :122-126; domainId check (same client+company) at :129-136, before create (:141). `updateSubscription`: new clientId check at :193-198 (only when `input.clientId` is supplied), before update (:200). Its input type has no `domainId`, so none was added.
- `app/actions/services/domains.ts` - `createDomain`: clientId check at :89-93, before domain create (:108). The inner `createSubscription`/`createInvoice` calls re-verify the same clientId. `updateDomain`: new clientId check at :229-234 (only when supplied), before update.
- `app/actions/services/hosting.ts` - `createHosting`: clientId check added at :73-77, before create (:107). Its `domainId` check (:82-89) already existed and was left as-is. `updateHosting` takes no clientId and its `domainId` check already validates against the existing record's client, so no change was needed there.
- `app/actions/services/websites.ts` - `createWebsite`: clientId check at :61-65, before create (:73).
- `app/actions/services/vps.ts` - `createVPS`: clientId check at :65-69, before create (:78).
- `app/actions/services/emails.ts` - `createEmail`: clientId check at :63-67, before create (:76).
- `app/actions/services/transfers.ts` - `createTransfer`: clientId check at :58-62, before create (:64).
- `app/actions/services/mobile-apps.ts` - `createMobileApp`: clientId check at :152-156, plus domainId (:159-167), hostingId (:169-177), vpsId (:179-187), and an `emailIds` loop (:188-196), each verified against the same client+company, before create (:202). `updateMobileApp`: same four foreign-id checks against the record's existing client at :240-247 (domain), :250-257 (hosting), :260-267 (VPS), :269-276 (emails), before update (:280). It takes no clientId, so no client check applies.
- Nothing left undone in B1: every create/update in scope either received a check or provably takes no client-supplied foreign id (`updateWebsite`, `updateVPS`, `updateEmail`, `updateTransfer` accept no `clientId`; `completeDomainTransfer` derives its client from the tenant-scoped transfer record; `duplicateInvoice`, `generateInvoiceFromSubscription`, and the renew functions copy ids from already tenant-scoped records). No new imports were needed anywhere; the edits only add `findFirst` lookups using already-imported `prisma` and existing types.

## Deliberately NOT changed / left undone

- `deleteUser` (`app/actions/auth/users.ts:191`) and `deleteRole` (`app/actions/auth/roles.ts:76`) were NOT guarded: they were not in the assigned mutation list. A tenant user with no `users`/`roles` permission can still delete users/roles in their own company. Follow-up: `deleteUser` needs `users.delete`, `deleteRole` super-admin only (or `roles.delete`).
- The bootstrap-password refusal was NOT made unconditional (see A4): it could lock the owner out if the live admin password is still the old bootstrap one.
- `AUTH_SECRET` rotation and session invalidation were NOT done: rotating the secret means changing the owner's `.env`, which agents must not read or touch. Once the owner rotates it, sessions signed under the old secret stop verifying automatically.
- Read-only queries (`getAllUsers`, `getUserById`, `getAllRoles`, etc.) were untouched (mutations only).
- No `tsc` / `lint` run: no terminal access exists on the Mac. Verification was re-reading every changed file in full and checking imports/exports line up.
- No repo-wide content grep: the Mac file tools match file names only, so other copies of the fallback secret literal in files the audit did not list were not checked. The literal was removed from all five audit-named files and the auth helpers that delegate to them, and the literal fragment count is 0 in every edited file.
- Caveat: if any deployment ever stored migration passwords encrypted with the old fallback secret, those can no longer be decrypted. Locally this does not apply, since the local `.env` always set a real secret.
- No money/billing/invoice calculation code was touched (batch 2 scope).

## Test checklist for the owner

Run on the Mac, in the panel folder (restart the dev server first so the new code loads):

1. Restart `pnpm dev` and confirm the app starts with no error (proves `AUTH_SECRET` is set in the local `.env`; if startup throws about `AUTH_SECRET`, set it before continuing).
2. Log in with the existing admin account and confirm login works and the dashboard loads.
3. In Settings, change and save a company field as admin; confirm it saves (proves the super-admin guard passes the owner).
4. As a non-admin user (or a test user with a limited role), try to open User Management / Roles / Company Settings and save a change; confirm the action is refused with a 403 / error and nothing changes.
5. As a non-admin user, try the SMTP test buttons in Email Configuration; confirm they are refused.
6. In Email Configuration, confirm the SMTP/IMAP password fields are blank with "Configured - leave blank to keep existing"; save the tab without typing a password and confirm the stored password still works (send a test mail as admin).
7. Export a database backup (Settings - Data and Backup) and confirm the downloaded JSON contains no `password`, `smtpPass`, or `imapPass` values.
8. Run `pnpm lint` and `npx tsc --noEmit` (or the project's `pnpm verify`) and fix any new type errors before treating this batch as done.
9. Optional hardening for the owner: rotate `AUTH_SECRET` in `.env` (all existing sessions stop verifying), and change the admin password if it is still the old bootstrap one (Settings - Account, or the forced-change screen).

## Files changed (summary)

| File | Change |
| --- | --- |
| `lib/auth/auth.ts` | Removed fallback secret; fail closed when `AUTH_SECRET` unset |
| `middleware.ts` | Removed fallback secret; fail closed on protected requests |
| `lib/auth/account-activity.server.ts` | Removed fallback secret; fail closed |
| `lib/migration/migration-utils.server.ts` | Removed fallback secret; fail closed |
| `scripts/mint-test-sessions.ts` | Requires `AUTH_SECRET` from env; `mint()` takes secret param |
| `lib/auth/api-auth.ts` | New `requirePermission(session, module, action)` guard |
| `app/actions/auth/users.ts` | Permission guards, cross-tenant role checks, super-admin-only resets/role changes |
| `app/actions/auth/roles.ts` | `createRole`/`updateRole` super-admin only |
| `app/actions/auth/company.ts` | `updateCompany` super-admin only; mail passwords stripped from all returns; blank password keeps stored value |
| `app/actions/communications/email-config.ts` | Mail-test actions super-admin only |
| `prisma/seed.ts` | Bootstrap literal removed; existing admin untouched; fresh seed uses env password or prints a random one once |
| `app/actions/auth/auth.ts` | Bootstrap constant and production-only refusal removed |
| `README.md` | Published bootstrap password references removed |
| `app/api/database/route.ts` | Export strips credentials; import validates version, strips password/permissions, reports real counts |
| `lib/core/types.ts` | Added optional `smtpConfigured` / `imapConfigured` to `Company` |
| `context/InvoiceContext.tsx` | `mapDbCompany` passes the two configured booleans through |
| `components/settings/email-config-tab.tsx` | Mail password fields write-only; placeholders use configured flags |
| `app/actions/billing/invoices.ts` | Tenant checks on clientId/subscriptionId in create/update |
| `app/actions/billing/subscriptions.ts` | Tenant checks on clientId/domainId in create/update |
| `app/actions/services/domains.ts` | Tenant check on clientId in create/update |
| `app/actions/services/hosting.ts` | Tenant check on clientId in create |
| `app/actions/services/websites.ts` | Tenant check on clientId in create |
| `app/actions/services/vps.ts` | Tenant check on clientId in create |
| `app/actions/services/emails.ts` | Tenant check on clientId in create |
| `app/actions/services/transfers.ts` | Tenant check on clientId in create |
| `app/actions/services/mobile-apps.ts` | Tenant checks on clientId/domainId/hostingId/vpsId/emailIds in create/update |

Next batch (not started): batch 2, money correctness (`docs/tasks/panel-fix-money/report.md`), only on the owner's go-ahead.
