# Panel fix: invoices (build error, real PDF download, overdue, Pencil seller)

- Task: `panel-fix-invoices`
- Date: 2026-11-27
- Panel root: `/Users/dipencil/Development/pencil/panel`
- Status: code changes applied and verified by re-reading only. NOT runtime verified. The user must still run the terminal checks in section 5 and confirm in the browser.

## 1. The build error (user screenshot, 2026-11-27 14:49 EET)

Opening `/dashboard/billing/invoices` showed a Next.js Build Error:
"Module not found: Can't resolve <dynamic>" in `fflate/lib/node.cjs`,
reached through `jspdf` <- `lib/billing/invoice-pdf.server.ts` <-
`app/actions/billing/invoice-email.ts` (imported by the invoices list page
for the Send-to-client action). Root cause: jsPDF depends on fflate, which
spawns a Node worker from a dynamically built path that Turbopack cannot
statically resolve. The page could not load at all; this was the invoice
problem the user was seeing.

Fix: `next.config.mjs` gained `serverExternalPackages: ['jspdf']`, so Next
leaves jsPDF out of the server bundle and Node requires it at runtime, where
the worker call works. Config loads at startup only, so `pnpm dev` must be
restarted for it to take effect.

## 2. Fix: Download PDF is now the real text PDF

Before, every Download button screenshotted the page with html2canvas, so
the PDF was a JPEG image: text could not be selected or copied, and the file
was large. The real text PDF existed only as the email attachment.

- New server action `downloadInvoicePdf(invoiceId, companyId)` in
  `app/actions/billing/invoices.ts`: tenant-guarded, ids validated with
  `idPairSchema`, returns the `generateInvoicePdfBuffer` result base64-encoded.
- New client helper `downloadServerInvoicePdf(invoiceId, companyId, filename)`
  in `lib/billing/export-invoice-pdf.ts`: calls the action, triggers a Blob
  download, returns false when the server cannot build the PDF.
- All three Download buttons now try the real PDF first and fall back to the
  screenshot export only when it fails: the invoices list page
  (`app/dashboard/billing/invoices/page.tsx`, hidden-render fallback kept),
  the client invoice detail page (`app/dashboard/billing/invoices/[id]/page.tsx`),
  and the Pencil invoice detail page
  (`app/dashboard/billing/dipencil-invoices/[id]/page.tsx`).

## 3. Fix: partially-paid invoices can become overdue

`markOverdueInvoices` in `lib/billing/billing-utils.ts` only flagged
`paymentStatus: 'unpaid'`, so a partially-paid invoice past its due date
stayed "pending" forever and never appeared in the overdue list or counts.
It now flags `paymentStatus: { in: ['unpaid', 'partial'] }`; only fully paid
invoices are excluded.

## 4. Fix: the server text PDF respects Pencil invoices

`generateInvoicePdfBuffer` in `lib/billing/invoice-pdf.server.ts` always
used the client-invoice seller (Hostinger) and billed the stored client, even
for Pencil invoices. Now, for `invoiceKind === 'dipencil'`:

- Seller name and address lines come from the stored Pencil seller settings
  (`dipencilSellerName`, `dipencilSellerLines`, with the branding defaults as
  fallback), and the Pencil footer lines are printed.
- "Billed to" uses `counterpartyName` / `counterpartyAddress` instead of the
  hidden internal client, and the internal client's contact details are never
  printed.
- Client invoices are unchanged (stored `clientSellerName`, company address,
  email, phone, VAT number).

## 5. Checked, no fix needed

- Public token page (`app/invoice/[token]/page.tsx`): view-only, no Download
  button, and it already maps the Pencil seller fields for the on-screen
  display.
- Invoices list page otherwise: status filter, badges (paid/partial/overdue/
  pending), search total with missing-exchange-rate handling, and the
  send-email dialog flow were read and look sound.

## 6. Verification performed (and its limits)

- Every edited section was re-read after editing.
- NOT verified: no `tsc`, no `lint`, no `pnpm dev`, no migration run, no
  browser run. The agents working on this task cannot run Terminal commands
  on the Mac.

## 7. Terminal checks the user must run himself

Run one at a time, in the panel folder on the Mac:

```
pnpm db:migrate
pnpm db:generate
npx tsc --noEmit
pnpm lint
pnpm check:money
pnpm db:audit
pnpm dev
```

Then confirm in the browser (after restarting `pnpm dev`, since
`next.config.mjs` changed):

- `/dashboard/billing/invoices` loads with no Build Error.
- Download PDF from the list, from a client invoice detail page, and from a
  Pencil invoice detail page: the downloaded file is a text PDF (text
  selectable and copyable), not an image.
- A Pencil invoice PDF shows "Pencil for E-Marketing LLC" as the seller and
  the counterparty under "Billed to".
- A partially-paid invoice past its due date becomes Overdue after the next
  scheduled run (or "Run renewals now").

## 8. Still waiting on the owner (not code)

- Change the default admin password (reminded since 2026-11-26, never confirmed).
- In Settings > Company Settings, set the name to Pencil for E-Marketing LLC and save once (DB row).
- Choose and configure real cron scheduling for renewals on the host the panel ends up on.
- Push everything to https://github.com/diPencil/dipencilpanel once verification passes.
- Apply the TravNeeds design system (after the core fixes; studied 2026-11-26, not started).
