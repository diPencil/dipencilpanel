# Panel fix: second sweep (delete guards, Decimal at the source)

- Task: `panel-fix-sweep-2`
- Date: 2026-11-27
- Panel root: `/Users/dipencil/Development/pencil/panel`
- Status: code changes applied and verified by re-reading only. NOT runtime verified. The user must still run the terminal checks in section 4.

## 1. What this sweep checked

The remaining open items from the audit and the Decimal report were re-checked one by one:

- User/role delete RBAC (batch 1 leftover note said they were "not covered").
- `WebsiteMigration.dataSize` Decimal (Decimal report open item 1).
- `lib/billing/scheduled.server.ts` internals returning raw Decimals (Decimal report open item 2).
- The cron route (batch 3: scheduling still not configured).

## 2. Fixes applied

### 2.1 deleteUser: self-delete and last-admin guards

File: `app/actions/auth/users.ts`.

The permission check itself was already there (`requirePermission(session, 'users', 'delete')`), so the old "not covered" note was outdated. Two real gaps remained:

- A user could delete their own account, leaving the session without an owner.
- A user could delete the only super admin of the company, after which nobody could manage users, roles or company settings.

`deleteUser` now refuses both, with clear messages: deleting your own account, and deleting the last administrator (checked with the same `hasPermission(..., '*', 'view')` rule the guards use, against every other user of the company).

### 2.2 Decimal serialized at the source in renewSubscriptionInternal

File: `lib/billing/scheduled.server.ts`.

`renewSubscriptionInternal` returned raw Prisma rows (`{ invoice, subscription }`) with Decimal money fields. Every known caller serialized at the action boundary, but any unexamined direct caller would have leaked. The function now converts every Decimal to a plain number before returning (invoice totals, items, nested subscription price/providerPrice, updated subscription price/providerPrice). The boundary serializers convert again, and `Number()` on a plain number is a no-op, so existing callers are unaffected.

## 3. Checked, no fix needed

- **deleteRole**: already super-admin only (`requireSuperAdminSession`) and already refuses deletion while users are assigned to the role. Nothing to change.
- **WebsiteMigration.dataSize**: no server action and no page under `app/` references `WebsiteMigration` at all; the `lib/migration` folder holds only crypto/port/SSRF utilities and zod schemas. No migration row can reach a Client Component today, so there is nothing to convert. If a migration list UI is ever built, its action must serialize `dataSize` the same way.
- **Cron route** (`app/api/cron/renewals/route.ts`): verified by reading. Auth is Bearer `CRON_SECRET` only, fail closed (401 when unset or mismatched), and it returns counts/ids only, never money rows. Scheduling the actual call (Vercel cron, crontab, or another scheduler) is still the owner's choice and is not configured.

## 4. Verification performed (and its limits)

- Every edited section was re-read after editing.
- NOT verified: no `tsc`, no `lint`, no `pnpm dev`, no migration run, no browser run. The agents working on this task cannot run Terminal commands on the Mac.

## 5. Terminal checks the user must run himself

Run in order, in the panel folder on the Mac. The B33 migration from `panel-fix-remaining` must be applied first (see that report), then:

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

Then confirm in the browser:

- Users page: deleting your own account is refused; deleting the last administrator is refused.
- Subscriptions: renew a subscription from its Renew button; the page shows the new invoice with numbers, no Decimal error.
- Cron: `GET /api/cron/renewals` without a Bearer token answers 401.

## 6. Still waiting on the owner (not code)

- Change the default admin password (reminded since 2026-11-26, never confirmed).
- In Settings > Company Settings, set the name to Pencil for E-Marketing LLC and save once (DB row).
- Choose and configure real cron scheduling for renewals on the host the panel ends up on.
- Push everything to https://github.com/diPencil/dipencilpanel once verification passes.
- Apply the TravNeeds design system (after the core fixes; studied 2026-11-26, not started).
