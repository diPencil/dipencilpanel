/**
 * Tokenised public invoice view (batch 4, B22). No auth, by design.
 *
 * The route is public in middleware.ts (PUBLIC_PATHS includes '/invoice')
 * because the HMAC token in the URL is the credential: it binds to exactly
 * one invoice and is unguessable without AUTH_SECRET. Only that invoice,
 * its client, its completed payments and public company branding fields are
 * loaded; SMTP/IMAP passwords and user passwords are never selected.
 *
 * Prisma rows are mapped to plain core types (numbers via toMoneyNumber,
 * dates via toISOString) before rendering, because InvoiceDisplay is a
 * client component and cannot receive Prisma Decimal/Date objects.
 */

import { prisma } from '@/lib/db/prisma';
import { verifyInvoiceViewToken } from '@/lib/email/invoice-token';
import { toMoneyNumber } from '@/lib/billing/money';
import { InvoiceDisplay } from '@/components/invoices/invoice-display';
import type { Client, Company, Invoice, Payment } from '@/lib/core/types';

export const metadata = { title: 'Invoice' };

function InvalidInvoiceLink() {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#f3f4f6',
        padding: '24px',
        fontFamily: 'Arial, Helvetica, sans-serif',
      }}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '10px',
          border: '1px solid #e5e7eb',
          padding: '40px 32px',
          maxWidth: '480px',
          textAlign: 'center',
        }}
      >
        <h1 style={{ margin: '0 0 12px', fontSize: '20px', color: '#111827' }}>This invoice link is invalid or expired</h1>
        <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.6, color: '#6b7280' }}>
          The link may have been copied incorrectly. Please ask the sender for a new invoice link.
        </p>
      </div>
    </main>
  );
}

export default async function PublicInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invoiceId = verifyInvoiceViewToken(token);
  if (!invoiceId) return <InvalidInvoiceLink />;

  const row = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      client: true,
      items: true,
      payments: { where: { status: 'completed' } },
      company: {
        select: {
          id: true,
          name: true,
          ownerName: true,
          email: true,
          phone: true,
          address: true,
          vatNumber: true,
          logo: true,
          invoiceLogo: true,
          dipencilLogo: true,
          dipencilSellerName: true,
          dipencilSellerLines: true,
          dipencilFooterLeft: true,
          dipencilFooterRight: true,
          clientSellerName: true,
          clientInvoiceFooterLeft: true,
          clientInvoiceFooterRight: true,
          currency: true,
          taxRate: true,
        },
      },
    },
  });
  if (!row || !row.client) return <InvalidInvoiceLink />;

  const company: Company = {
    id: row.company.id,
    name: row.company.name,
    ownerName: row.company.ownerName ?? undefined,
    logo: row.company.logo ?? '',
    invoiceLogo: row.company.invoiceLogo ?? '',
    dipencilLogo: row.company.dipencilLogo ?? null,
    dipencilSellerName: row.company.dipencilSellerName ?? null,
    dipencilSellerLines: row.company.dipencilSellerLines ?? null,
    dipencilFooterLeft: row.company.dipencilFooterLeft ?? null,
    dipencilFooterRight: row.company.dipencilFooterRight ?? null,
    clientSellerName: row.company.clientSellerName ?? null,
    clientInvoiceFooterLeft: row.company.clientInvoiceFooterLeft ?? null,
    clientInvoiceFooterRight: row.company.clientInvoiceFooterRight ?? null,
    email: row.company.email ?? '',
    phone: row.company.phone ?? '',
    address: row.company.address ?? '',
    vatNumber: row.company.vatNumber ?? '',
    currency: row.company.currency || 'USD',
    taxRate: toMoneyNumber(row.company.taxRate),
    exchangeRates: {},
    status: 'active',
    createdAt: new Date().toISOString(),
    userCount: 0,
  };

  const client: Client = {
    id: row.client.id,
    name: row.client.name,
    email: row.client.email,
    phone: row.client.phone ?? '',
    address: row.client.address ?? '',
    companyName: row.client.companyName ?? '',
    createdAt: row.client.createdAt.toISOString(),
    companyId: row.client.companyId,
    isDipencilInternal: row.client.isDipencilInternal,
  };

  const invoice: Invoice = {
    id: row.id,
    number: row.number,
    clientId: row.clientId,
    invoiceKind: row.invoiceKind === 'dipencil' ? 'dipencil' : 'client',
    counterpartyName: row.counterpartyName ?? null,
    counterpartyAddress: row.counterpartyAddress ?? null,
    subscriptionId: row.subscriptionId ?? undefined,
    issueDate: row.issueDate.toISOString(),
    dueDate: row.dueDate.toISOString(),
    nextBillingDate: row.nextBillingDate?.toISOString() ?? null,
    status: row.status === 'paid' || row.status === 'overdue' ? row.status : 'pending',
    paymentStatus: row.paymentStatus === 'paid' || row.paymentStatus === 'partial' ? row.paymentStatus : 'unpaid',
    currency: row.currency || 'USD',
    items: row.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: item.quantity,
      price: toMoneyNumber(item.price),
      discount: toMoneyNumber(item.discount),
      vat: toMoneyNumber(item.vat),
    })),
    notes: row.notes ?? '',
    subtotal: toMoneyNumber(row.subtotal),
    discountAmount: toMoneyNumber(row.discountAmount),
    vatAmount: toMoneyNumber(row.vatAmount),
    total: toMoneyNumber(row.total),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    companyId: row.companyId,
  };

  const payments: Payment[] = row.payments.map((p) => ({
    id: p.id,
    clientId: p.clientId,
    clientName: row.client.name,
    invoiceId: p.invoiceId,
    invoiceNumber: row.number,
    amount: toMoneyNumber(p.amount),
    currency: p.currency || row.currency || 'USD',
    method: (['card', 'cash', 'bank_transfer', 'paypal'].includes(p.method) ? p.method : 'bank_transfer') as Payment['method'],
    date: p.date.toISOString(),
    status: 'completed',
    notes: p.notes ?? undefined,
    companyId: p.companyId,
  }));

  return (
    <main style={{ minHeight: '100vh', background: '#f3f4f6', padding: '24px 16px' }}>
      <div style={{ maxWidth: '920px', margin: '0 auto' }}>
        <InvoiceDisplay invoice={invoice} client={client} company={company} payments={payments} />
      </div>
    </main>
  );
}
