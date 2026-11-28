import { prisma } from '@/lib/db/prisma';
import type { Prisma } from '@prisma/client';
import { sumLineItemTotals, toMoneyNumber, type MoneyInput } from './money';

export type InvoiceNumberKind = 'client' | 'dipencil';

/**
 * Generates the next unique invoice number for a company.
 * Client invoices: INV-YYYYNNNN - diPencil internal: DPC-YYYYNNNN
 */
export async function generateNextInvoiceNumber(
  companyId: string,
  kind: InvoiceNumberKind = 'client',
  tx?: Prisma.TransactionClient,
): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = kind === 'dipencil' ? `DPC-${year}` : `INV-${year}`;
  const db = tx ?? prisma;

  const existingInvoices = await db.invoice.findMany({
    where: {
      companyId,
      number: { startsWith: prefix },
    },
    select: { number: true },
  });

  const existingNumbers = new Set(existingInvoices.map((invoice) => invoice.number));

  for (let attempts = 0; attempts < 100; attempts += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000).toString();
    const candidate = `${prefix}${suffix}`;
    if (!existingNumbers.has(candidate)) {
      return candidate;
    }
  }

  return `${prefix}${Date.now().toString().slice(-4)}`;
}

/** Maximum invoice-number retries after a unique-violation (B9). */
export const MAX_INVOICE_NUMBER_RETRIES = 3;

/** True when the error is a Prisma unique-constraint violation (P2002). */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * Runs an invoice create with a freshly generated number, retrying with a
 * new number when the create collides on the (companyId, number) unique
 * constraint (B9). At most MAX_INVOICE_NUMBER_RETRIES retries; any other
 * error, or a P2002 after the last retry, is rethrown for the caller to
 * report in its existing failure shape. A failed create inside a caller
 * transaction is retried the same way: on MySQL/MariaDB a duplicate-key
 * error fails only the statement, not the transaction, so the retry can
 * run on the same transaction client.
 */
export async function createWithFreshInvoiceNumber<T>(
  companyId: string,
  kind: InvoiceNumberKind,
  create: (number: string) => Promise<T>,
  tx?: Prisma.TransactionClient,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_INVOICE_NUMBER_RETRIES; attempt += 1) {
    const number = await generateNextInvoiceNumber(companyId, kind, tx);
    try {
      return await create(number);
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === MAX_INVOICE_NUMBER_RETRIES) {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Calculates invoice totals from line items. Canonical totals live in
 * sumLineItemTotals (lib/billing/money.ts); this is the server entry
 * point, which coerces Prisma Decimal values to plain numbers first.
 *
 * Each component is rounded to two decimals before the total is derived, so
 * `total === subtotal - discountAmount + vatAmount` holds exactly for the
 * stored values (CONSTITUTION.md, Article III.2).
 */
export function calcTotals(
  items: { price: MoneyInput; quantity: number; discount: MoneyInput; vat: MoneyInput }[],
) {
  // Coerce Decimal values from Prisma to plain numbers at the boundary;
  // a no-op while the client still returns Floats.
  return sumLineItemTotals(
    items.map((item) => ({
      price: toMoneyNumber(item.price),
      quantity: item.quantity,
      discount: toMoneyNumber(item.discount),
      vat: toMoneyNumber(item.vat),
    })),
  );
}

/**
 * Computes the subscription end date based on billing cycle.
 */
export function computeEndDate(startDate: Date, billingCycle: string): Date {
  const end = new Date(startDate);
  if (billingCycle === 'yearly') {
    end.setFullYear(end.getFullYear() + 1);
  } else {
    end.setMonth(end.getMonth() + 1);
  }
  return end;
}

/**
 * Display name for a subscription invoice line: service name first,
 * plan name as fallback. When a domain name is linked, it is appended
 * ("Hosting - example.com"); when no domain is linked the service name
 * stands on its own, so a service without a domain still invoices
 * correctly under its own name. Never returns blank, and never repeats
 * a domain that is already the service name.
 */
export function subscriptionInvoiceLineName(
  sub: { serviceName?: string | null; planName?: string | null },
  domainName?: string | null,
): string {
  const base = sub.serviceName?.trim() || sub.planName?.trim() || 'Service';
  const domain = domainName?.trim();
  if (!domain) return base;
  if (base.toLowerCase() === domain.toLowerCase()) return base;
  if (base.toLowerCase().includes(domain.toLowerCase())) return base;
  return `${base} - ${domain}`;
}

type SubscriptionDomainRef = {
  id: string;
  serviceType?: string | null;
  serviceId?: string | null;
  domainId?: string | null;
  clientId: string;
  companyId: string;
};

type BillingDb = Prisma.TransactionClient | typeof prisma;

async function domainNameById(db: BillingDb, domainId: string, companyId: string): Promise<string | null> {
  const dom = await db.domain.findFirst({
    where: { id: domainId, companyId },
    select: { name: true, tld: true },
  });
  return dom ? `${dom.name}${dom.tld}` : null;
}

/**
 * Resolves the domain name linked to a subscription, or null when none
 * is linked. Order: the subscription's own domainId; the linked service
 * row's domainId FK (present on domain, hosting, vps, email, website and
 * mobile_app rows); the domain text stored on email/website rows when no
 * domain row is linked; finally a domain that points back at this
 * subscription. Never throws for a missing link: callers fall back to
 * the service name, so an unlinked service still invoices correctly.
 *
 * Note: the domainId read on vps/email/website rows uses a narrow
 * optional-field cast because that column is added by a parallel schema
 * change; the cast reads it when present and yields undefined until
 * then, so this file compiles before and after that change lands.
 */
export async function resolveSubscriptionDomainName(
  sub: SubscriptionDomainRef,
  tx?: Prisma.TransactionClient,
): Promise<string | null> {
  const db = tx ?? prisma;

  if (sub.domainId) {
    const name = await domainNameById(db, sub.domainId, sub.companyId);
    if (name) return name;
  }

  if (sub.serviceId) {
    const where = { id: sub.serviceId, companyId: sub.companyId, clientId: sub.clientId };
    if (sub.serviceType === 'domain') {
      const row = await db.domain.findFirst({ where, select: { name: true, tld: true } });
      if (row) return `${row.name}${row.tld}`;
    } else if (sub.serviceType === 'hosting') {
      const row = await db.hosting.findFirst({ where, select: { domainId: true } });
      if (row?.domainId) {
        const name = await domainNameById(db, row.domainId, sub.companyId);
        if (name) return name;
      }
    } else if (sub.serviceType === 'mobile_app') {
      const row = await db.mobileApp.findFirst({ where, select: { domainId: true } });
      if (row?.domainId) {
        const name = await domainNameById(db, row.domainId, sub.companyId);
        if (name) return name;
      }
    } else if (sub.serviceType === 'vps') {
      const row = await db.vps.findFirst({ where });
      const linkedId = (row as { domainId?: string | null } | null)?.domainId;
      if (linkedId) {
        const name = await domainNameById(db, linkedId, sub.companyId);
        if (name) return name;
      }
    } else if (sub.serviceType === 'email') {
      const row = await db.email.findFirst({ where });
      const linkedId = (row as { domainId?: string | null } | null)?.domainId;
      if (linkedId) {
        const name = await domainNameById(db, linkedId, sub.companyId);
        if (name) return name;
      }
      if (row?.domain) return row.domain;
    } else if (sub.serviceType === 'website') {
      const row = await db.website.findFirst({ where });
      const linkedId = (row as { domainId?: string | null } | null)?.domainId;
      if (linkedId) {
        const name = await domainNameById(db, linkedId, sub.companyId);
        if (name) return name;
      }
      if (row?.domain) return row.domain;
      if (row?.linkedDomain) return row.linkedDomain;
    }
  }

  // A domain may point back at this subscription (legacy/manual rows
  // whose serviceId is not the domain id).
  const reverse = await db.domain.findFirst({
    where: { subscriptionId: sub.id, companyId: sub.companyId },
    select: { name: true, tld: true },
  });
  if (reverse) return `${reverse.name}${reverse.tld}`;

  return null;
}

/**
 * Marks overdue invoices for a company (status: "pending" → "overdue").
 * A partially-paid invoice past its due date is overdue too: only fully
 * paid invoices are excluded, so a partial payment never hides an overdue
 * invoice from the overdue list and the overdue counts.
 */
export async function markOverdueInvoices(companyId: string) {
  const now = new Date();
  const result = await prisma.invoice.updateMany({
    where: {
      companyId,
      status: 'pending',
      paymentStatus: { in: ['unpaid', 'partial'] },
      dueDate: { lt: now },
    },
    data: { status: 'overdue' },
  });
  return result.count;
}
