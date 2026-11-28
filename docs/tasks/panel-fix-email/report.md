# Panel fix batch 4: email honesty (B21, B22, B30, B29)

Date: 2026-11-26
Source: `panel/docs/tasks/panel-full-audit/report.md`, fix list item 4.
Prior batches: batch 1 auth (`panel-fix-auth/report.md`), batch 2 money (`panel-fix-money/report.md` and `panel-fix-money/verify-after-run.md`), batch 3 scheduled (`panel-fix-scheduled/report.md`), services unification (`panel-fix-services/report.md`).

## Scope

- B21: invoice mail must use the DB-first SMTP settings from Company Settings, not only env-var SMTP.
- B22: invoice emails must attach the PDF or link a public/tokenised invoice view (today the link requires a panel login and no PDF is attached).
- B30: reminder items re-derived server-side (today they are client-derived/stale).
- B29: encrypt SMTP/IMAP passwords at rest (today stored as plain text in the DB).

## Method

Two parallel workers with strict file ownership and fixed shared contracts: W4A (B21+B22) and W4B (B29+B30). The coordinator then re-read every shared file, verified the contracts compose, ran a TypeScript 5.7.3 syntax check over copies of all 14 touched files, scanned all 14 for the em dash character (0 found), and fixed one pre-existing Decimal type error the workers missed (F1 below). No terminal access on the Mac, so no `tsc`, `lint`, or `pnpm dev` run was possible from the agent side; none is claimed.

## Files changed

New files:

- `lib/email/smtp-resolver.server.ts` (NEW, 106 lines): one shared DB-first SMTP resolver. `SmtpConfig` interface (:16), `resolveSmtpConfig(companyId)` (:33, DB host wins outright, env only when no DB host stored, returns null when neither is configured), `getSmtpTransporter(companyId)` (:101). Decrypts the stored DB password via `decryptMailPassword` (:14); env passwords used as-is, never decrypted; no password ever logged or returned.
- `lib/email/mail-credentials.server.ts` (NEW, 65 lines): server-only AES-256-CBC `ivHex:cipherHex` helpers. `encryptMailPassword(plain: string): string` (:37), `decryptMailPassword(value: string | null | undefined): string` (:52, returns `''` for null/empty/decrypt failure, returns legacy plaintext as-is). Key derivation mirrors `lib/migration/migration-utils.server.ts` (AUTH_SECRET truncated/padded to 32 bytes); missing AUTH_SECRET fails closed.
- `lib/email/invoice-token.ts` (NEW, 42 lines): tokenised public invoice view links, format `<invoiceId>.<hmac-hex>`, HMAC-SHA256 over the invoice id with AUTH_SECRET. `createInvoiceViewToken` (:26), `verifyInvoiceViewToken` (:30, `timingSafeEqual`, no expiry by design).
- `lib/billing/invoice-pdf.server.ts` (NEW, 215 lines): real text-based A4 PDF via jsPDF dynamic import (never bundled into a client chunk). `generateInvoicePdfBuffer(invoiceId, companyId)` (:39). All money via `toMoneyNumber`/`roundMoney`; only completed payments count toward the paid total; explicit select of public company fields only.
- `app/invoice/[token]/page.tsx` (NEW, 183 lines): public tokenised invoice view, no auth by design. Token verified first (~:57), then only that invoice, its client, its completed payments and public company branding fields are loaded (~:66-95); rows mapped to plain core types with `toMoneyNumber` before rendering in `InvoiceDisplay` (~:97-175). SMTP/IMAP passwords and user passwords are never selected.

Edited files:

- `app/actions/billing/invoice-email.ts`: `sendInvoiceToClientEmail` (:266) now resolves SMTP through the shared resolver (:271-272), links the tokenised public view `/invoice/<token>` (:303) instead of the login-gated dashboard URL, attaches the generated PDF (:339, :400, degrades to link-only send when PDF generation fails), and returns generic errors (:406). Coordinator fix F1 applied here (see below).
- `app/actions/communications/business-emails.ts`: business email send rewired to the same shared resolver (:34-46), sender from the resolved config (:62, :71-79), generic failure message (:197).
- `middleware.ts`: `PUBLIC_PATHS` (:10) is now `['/login', '/invoice']` so the tokenised public view is reachable while every other page still requires a session.
- `app/actions/auth/company.ts`: `createCompany` encrypts a newly typed `smtpPass`/`imapPass` on write (:165-172); `updateCompany` does the same (:263-271). Batch 1 behavior re-read and intact: super-admin gate (:231), `withoutMailPasswords` stripping on all returns, blank-password-means-keep (:~250s), B27 base-currency-clears-rates block (:273-284).
- `app/actions/communications/email-config.ts`: `testOutgoingSmtpAction` decrypts the stored SMTP password before use (:83-85) and lazy re-encrypts a legacy-plaintext stored value after a successful `verify()` (:110-114, only when no fresh password was typed); `testIncomingMailAction` lazy re-encrypts a legacy `imapPass` after a successful connectivity test (:230-234). Guards unchanged; password never logged or returned.
- `components/settings/email-config-tab.tsx`: single `isValidPort` helper (:37-39, 1-65535) used by save (:197, :201) and both tests (:123, :163); save and both test actions send `smtpPass`/`imapPass` only when the user typed a non-empty value (:137, :177, :223-226). "Leave blank to keep existing" is now real at both ends.
- `app/actions/communications/reminder-emails.ts`: `sendReminderEmail` now takes `ReminderRef` `{ serviceType, serviceId, subscriptionId?, clientId? }` (:265, :333) and re-derives everything server-side: subscription path loads the Subscription + Client and checks `companyId` and `serviceType` match (:355-385); raw-service path loads the service row via `loadRawService` (:291) scoped to `companyId` for all six types; supplied `clientId` is cross-checked against the DB row (:412). Missing / cross-company / mismatched input returns one generic error. Stored SMTP password decrypted before use (:420). `ReminderItem` type kept for the list UI; `getReminderItems` untouched; template rendering, text body, `ReminderLog` write, and CC handling unchanged.
- `app/dashboard/billing/reminders/page.tsx`: caller now passes identifiers only (:138-145). No redesign.
- `app/dashboard/domains/page.tsx`: second caller found (not in the original brief; it also uses `SendReminderDialog` + `sendReminderEmail`); updated the same way (:141-148). Verified no other callers: hosting, VPS, emails, websites, mobile-apps list pages do not call it.

## Coordinator fix (not from either worker)

- F1, `app/actions/billing/invoice-email.ts`: pre-existing Decimal arithmetic that fails `tsc` under the Decimal client and was missed by the batch 2 verification pass (that pass never read this file; confirmed pre-existing by comparing against the pre-batch GitHub clone, which has the identical lines). Fixed with `toMoneyNumber` coercion, 6 edits: import (:16); `subtotalExVat` (:305); items map `price`/`discount` (:323-324); `vatAmount`/`total` (:327-328); text-body `gross`/`disc` (:353-354); text-body `Taxes`/`Total billing` (:359-360). `buildInvoiceEmailHtml` itself takes typed `number` items, so it needed no change once the caller coerces.

## Composition verification (coordinator, by re-reading)

- Contract match: `smtp-resolver.server.ts` imports `decryptMailPassword` from `./mail-credentials.server`, and `mail-credentials.server.ts` exports exactly `encryptMailPassword(plain: string): string` and `decryptMailPassword(value: string | null | undefined): string`. The W4A blocker (resolver import failing `tsc` until W4B landed the helper) is resolved.
- Every SMTP reader now decrypts: invoice mail and business mail via the shared resolver, reminder mail via direct `decryptMailPassword`, both test actions via direct `decryptMailPassword`. No known sender still reads `Company.smtpPass` raw.
- TypeScript 5.7.3 `transpileModule` (syntax-only) over copies of all 14 files: all 14 pass. A `--noResolve --strict` pass over the same copies reports only missing-module artifacts (no `node_modules`, no Prisma client, no React types in the sandbox: TS7026 JSX, TS7006 implicit any, TS2580 node types, TS2339 on unresolved Prisma rows in the untouched `getReminderItems`). No real type error is visible in the sandbox; the real `tsc` must run on the Mac.
- Em dash scan (U+2014) over all 14 files: 0 found.
- Batches 1-3 and services code untouched except where this work genuinely needed a change (company.ts encrypt-on-write, reminder-emails.ts send path); batch 1 guards and the B27 block re-read and intact (see company.ts above).

## Deliberately left undone, with reasons

- Reminder mail does not use the shared resolver: `reminder-emails.ts` keeps its own DB-first SMTP block and only adds decryption. W4B could not verify the resolver's export shape when it worked (the file did not exist yet). Follow-up, not a defect: switch its SMTP block to `getSmtpTransporter` so there is exactly one SMTP code path.
- No live-data migration of existing plaintext rows: as instructed. Lazy re-encrypt migrates a stored password on its first successful SMTP/IMAP test; anything never tested stays legacy plaintext and keeps working via the `decryptMailPassword` fallback. Owner step 3 below covers the rest.
- `testIncomingMailAction` still does not authenticate: it only proves TCP/TLS connectivity and never uses the password (pre-existing). Its lazy re-encrypt only re-encodes the same stored value, which is safe without proving the password.
- No token expiry on invoice view links, by design: the HMAC is unguessable without AUTH_SECRET, so a link stays valid until the secret is rotated. If link revocation is ever needed, that is new work (token table with expiry/revocation).
- No company app-URL fallback field exists: the view link uses `NEXT_PUBLIC_APP_URL`; when unset, the email has no link (PDF attachment still goes out). Setting the env var is the owner step.
- B40 first bullet (`rejectUnauthorized: false`, AES-GCM/HMAC, KDF): out of scope (B40 not assigned); the TLS flag in `email-config.ts` is untouched.
- B36 email mailbox password, B42 resend throttle / price-0 list values, B39 generic errors elsewhere: out of scope. Two consequences worth knowing: (a) re-derived reminder emails now use each service's stored DB price rather than the list's hardcoded 0, so the list UI still shows 0 until B42 is fixed; (b) the domains page toasts "Reminder sent" without checking the action result (pre-existing; the reminders page does check).
- Key derivation note: the brief described the key as "SHA-256 of AUTH_SECRET", but the actual `lib/migration/migration-utils.server.ts` derives it as `secret.substring(0, 32).padEnd(32, '0')`. W4B mirrored the file exactly and noted the discrepancy rather than silently following the brief. Encrypt and decrypt use the same file, so it is internally consistent; changing the derivation would orphan every encrypted row and every migration password, so it was left as-is.
- Reminder email text still says "Pencil for E-Marketing Ltd" (pre-existing copy, same family as the LLC fix; not in this batch's scope).
- `sendInvoiceToClientEmail` reads the Company row twice (once via `resolveSmtpConfig`, once via `getSmtpTransporter`); minor inefficiency, left as-is.

## Open verification items

- No schema changes in this batch, so no migration to run.
- No `tsc`, `lint`, `check:money`, `db:audit`, or `dev` run was possible from the agent side. The owner must run the verification routine in the panel folder, in order: `npx tsc --noEmit`, `pnpm lint`, `pnpm check:money`, `pnpm db:audit`, then `pnpm dev`. Watch for: the F1 Decimal fix in `invoice-email.ts` (should now be clean), the new `app/invoice/[token]/page.tsx` (jsPDF server-side rendering is unverified in this codebase until `dev` serves a real PDF), and the `decryptMailPassword` import in the resolver.
- AUTH_SECRET must be set in `panel/.env` or all mail sends fail closed (by design, same as the session secret). It already is, from the panel setup.
- `NEXT_PUBLIC_APP_URL` must be set for invoice view links to appear in emails; the PDF attachment works without it.

## Owner test checklist

1. Run the verification routine above; all five commands should pass (lint warnings are pre-existing; 0 errors expected).
2. Settings > Email Configuration: type a new SMTP password, save, reload the tab. Confirm the password field is blank with "Configured - leave blank to keep existing". Run Test Outgoing with a recipient; confirm the test mail arrives.
3. Confirm the stored value is now `iv:cipher` format via a DB read of `Company.smtpPass` (check shape only, never paste the value). Until this step, a legacy plaintext row keeps working.
4. Clear the SMTP password field and save; run the SMTP test again and confirm mail still sends (stored password kept, not wiped).
5. Repeat steps 2-4 for the IMAP password using Test Incoming Mail (note: this test proves connectivity only, not the password).
6. Billing > Invoices: send an invoice email from the DB-SMTP settings. Confirm the mail arrives with the PDF attached and the "View invoice" link works while logged out.
7. Send an invoice email with only env SMTP configured (clear the DB host first, then restore it): confirm it still sends via env fallback.
8. Send an invoice email with neither DB nor env SMTP configured: confirm a clear failure message and no crash.
9. Open a tokenised invoice link in a private window while logged out: confirm the invoice renders. Change one character of the token: confirm the invalid-link page.
10. Send a reminder from Billing > Reminders for a real service; confirm it arrives at the client's DB email with the correct service name, price, and expiry.
11. Attempt a forged reminder (service id from another company, or a tampered client email/price); expect refusal with "Reminder is no longer available for this service." and no mail sent.
12. Send a business email from Communications; confirm it sends through the DB SMTP settings.
13. Confirm the dashboard still redirects to the login page when logged out (the `/invoice` carve-out must not leak anything else).
