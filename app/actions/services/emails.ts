'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createEmailServiceSchema,
  firstIssueMessage,
  idPairSchema,
  updateEmailServiceSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import type { Invoice, InvoiceItem, Subscription } from '@prisma/client';
import { calcTotals, computeEndDate, createWithFreshInvoiceNumber } from '@/lib/billing/billing-utils';

// ─── Decimal serialization ────────────────────────────────────────────────────
// Prisma returns money as Decimal objects after the money_to_decimal
// migration, and Next.js flight serialization rejects Decimal values passed
// to Client Components. Convert every Decimal to a plain number here, on
// the server, before a row leaves the action. All service prices are
// non-nullable in the schema, so a missing value becomes 0; the nullable
// Subscription.providerPrice stays null when it is null.
function serializeSubscription(subscription: Subscription | null) {
  if (!subscription) return null;
  return {
    ...subscription,
    price: Number(subscription.price ?? 0),
    providerPrice: subscription.providerPrice == null ? null : Number(subscription.providerPrice),
  };
}

function serializeInvoiceItem(item: InvoiceItem) {
  return {
    ...item,
    price: Number(item.price ?? 0),
    discount: Number(item.discount ?? 0),
    vat: Number(item.vat ?? 0),
  };
}

function serializeInvoice(invoice: Invoice & { items: InvoiceItem[] }) {
  return {
    ...invoice,
    subtotal: Number(invoice.subtotal ?? 0),
    discountAmount: Number(invoice.discountAmount ?? 0),
    vatAmount: Number(invoice.vatAmount ?? 0),
    total: Number(invoice.total ?? 0),
    items: invoice.items.map(serializeInvoiceItem),
  };
}

function serializeInvoiceTotals(invoice: Invoice) {
  return {
    ...invoice,
    subtotal: Number(invoice.subtotal ?? 0),
    discountAmount: Number(invoice.discountAmount ?? 0),
    vatAmount: Number(invoice.vatAmount ?? 0),
    total: Number(invoice.total ?? 0),
  };
}
import { toMoneyNumber } from '@/lib/billing/money';
import { createInvoiceInternal, createSubscriptionInternal } from '@/lib/billing/billing-create.server';

type CreateEmailInput = {
  name: string;
  /** Legacy free-text domain; ignored on create. The domain string is always
   *  derived from the validated Domain row so it stays in sync with domainId. */
  domain?: string;
  storage: number;
  expiryDate?: Date | string;
  clientId: string;
  companyId: string;
  price: number;
  currency?: string;
  billingCycle: 'monthly' | 'yearly';
  planName?: string;
  planId?: string | null;
  taxRate?: number;
  /** Required: an email service belongs to one primary domain. */
  domainId: string;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllEmails(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'emails', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.email.findMany({
      where: { companyId },
      include: { client: { select: { id: true, name: true } }, subscription: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((row) => ({
      ...row,
      price: Number(row.price ?? 0),
      subscription: serializeSubscription(row.subscription),
    }));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getEmailById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'emails', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.email.findFirst({
      where: { id, companyId },
      include: { client: true, subscription: true },
    });
    if (!data) return { success: false as const, error: 'Email not found' };
    return {
      success: true as const,
      data: {
        ...data,
        price: Number(data.price ?? 0),
        subscription: serializeSubscription(data.subscription),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/**
 * Creates an Email record along with its Subscription and Initial Invoice.
 * A primary domain is required: the Email `domain` string is set from the
 * validated Domain row (name + tld) and domainId is stored as the anchor.
 */
export async function createEmail(input: CreateEmailInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'emails', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write. The hand-written checks below are
  // replaced by the schema (domainId is required by the schema, storage
  // and price are finite and >= 0, billingCycle monthly | yearly).
  const parsed = createEmailServiceSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const client = await prisma.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    const company = await prisma.company.findUnique({ where: { id: validated.companyId } });
    const currency = validated.currency ?? company?.currency ?? 'USD';
    const taxRate = Number(company?.taxRate ?? 0);

    const domain = await prisma.domain.findFirst({
      where: {
        id: validated.domainId,
        companyId: validated.companyId,
        clientId: validated.clientId,
      },
      select: { id: true, name: true, tld: true },
    });
    if (!domain) {
      return { success: false as const, error: 'Domain not found or does not belong to this client' };
    }
    const domainName = `${domain.name}${domain.tld}`;
    const serviceName = `${validated.name} - ${domainName}`;

    const startDate = new Date();
    const endDate = validated.expiryDate
      ? new Date(validated.expiryDate)
      : computeEndDate(startDate, validated.billingCycle);
    const issueDate = startDate;
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    // Email, subscription and initial invoice are created in one transaction:
    // any failure rolls everything back, so a failed create leaves no orphan
    // email or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the Email
      const email = await tx.email.create({
        data: {
          name: validated.name,
          domain: domainName,
          storage: validated.storage,
          expiryDate: endDate,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId: domain.id,
        },
      });

      // 2. Create the Subscription
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'email',
          serviceId: email.id,
          serviceName,
          planName: validated.planName,
          planId: validated.planId,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          startDate,
          endDate,
          autoRenew: true,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId: domain.id,
        },
        tx,
      );
      if (!subRes.success) {
        throw new Error(`Failed to create subscription: ${subRes.error}`);
      }
      const subscription = subRes.data;

      // Link subscription back to email and return the record that includes it
      const updatedEmail = await tx.email.update({
        where: { id: email.id },
        data: { subscriptionId: subscription.id },
        include: { subscription: true },
      });

      // 3. Create the Initial Invoice
      const invRes = await createInvoiceInternal(
        {
          clientId: validated.clientId,
          companyId: validated.companyId,
          issueDate: issueDate.toISOString(),
          dueDate: dueDate.toISOString(),
          currency,
          subscriptionId: subscription.id,
          items: [
            {
              description: `Email: ${validated.name} - ${domainName}`,
              quantity: 1,
              price: validated.price,
              vat: taxRate,
            },
          ],
        },
        tx,
      );
      if (!invRes.success) {
        throw new Error(`Failed to create invoice: ${invRes.error}`);
      }

      return { email: updatedEmail, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'email.create',
      entityType: 'email',
      entityId: result.email.id,
      entityLabel: validated.name,
    });
    return {
      success: true as const,
      data: {
        email: {
          ...result.email,
          price: Number(result.email.price ?? 0),
          subscription: serializeSubscription(result.email.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    console.error('[CreateEmail] Root error:', error);
    return { success: false as const, error: String(error) };
  }
}

export async function updateEmail(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    domain: string;
    domainId: string | null;
    storage: number;
    status: 'active' | 'suspended' | 'expired';
    expiryDate: Date | string;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'emails', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. The spread below now uses the
  // validated (unknown-key-stripped) object; the null / empty domainId
  // rejection stays, because an email service must keep a domain.
  const parsed = updateEmailServiceSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.email.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Email not found' };

    let domainId: string | undefined;
    let domainName: string | undefined;
    if (validated.domainId !== undefined) {
      if (validated.domainId === null || validated.domainId === '') {
        return { success: false as const, error: 'Domain is required' };
      }
      const dom = await prisma.domain.findFirst({
        where: {
          id: validated.domainId,
          companyId,
          clientId: existing.clientId,
        },
        select: { id: true, name: true, tld: true },
      });
      if (!dom) {
        return { success: false as const, error: 'Domain not found or does not belong to this client' };
      }
      domainId = dom.id;
      domainName = `${dom.name}${dom.tld}`;
    }

    const updated = await prisma.email.update({
      where: { id },
      data: {
        ...validated,
        domainId,
        ...(domainName !== undefined ? { domain: domainName } : {}),
        expiryDate: validated.expiryDate ? new Date(validated.expiryDate) : undefined,
      },
    });
    await logActivity(session, {
      action: 'email.update',
      entityType: 'email',
      entityId: id,
      entityLabel: updated.name,
    });
    return {
      success: true as const,
      data: { ...updated, price: Number(updated.price ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteEmail(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'emails', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.email.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Email not found' };
    await prisma.email.delete({ where: { id } });
    await logActivity(session, {
      action: 'email.delete',
      entityType: 'email',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Renews an Email: extends expiryDate by one billing cycle, updates the
 * linked subscription endDate, and generates a renewal invoice.
 */
export async function renewEmail(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'emails', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const email = await prisma.email.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!email) return { success: false as const, error: 'Email not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = Number(company?.taxRate ?? 0);
    const currency = email.currency || company?.currency || 'USD';
    const price = toMoneyNumber(email.price ?? 0);
    const billingCycle = email.billingCycle ?? 'monthly';

    const currentExpiry = email.expiryDate ?? new Date();
    const newExpiry = computeEndDate(currentExpiry, billingCycle);
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    let domainName: string | null = null;
    if (email.domainId) {
      const dom = await prisma.domain.findFirst({
        where: { id: email.domainId },
        select: { name: true, tld: true },
      });
      if (dom) domainName = `${dom.name}${dom.tld}`;
    }
    const label = `${email.name} - ${domainName ?? email.domain}`;

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.email.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (email.subscriptionId) {
        await tx.subscription.update({
          where: { id: email.subscriptionId },
          data: { endDate: newExpiry, status: 'active' },
        });
      }

      const invoice = await createWithFreshInvoiceNumber(
        companyId,
        'client',
        (number) =>
          tx.invoice.create({
            data: {
              number,
              issueDate: new Date(),
              dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
              status: 'pending',
              paymentStatus: 'unpaid',
              currency,
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              vatAmount: totals.vatAmount,
              total: totals.total,
              clientId: email.clientId,
              companyId,
              subscriptionId: email.subscriptionId,
              items: {
                create: {
                  description: `Email Renewal - ${label}`,
                  quantity: 1,
                  price,
                  discount: 0,
                  vat: taxRate,
                },
              },
            },
          }),
        tx,
      );

      return { email: updated, invoice };
    });

    await logActivity(session, {
      action: 'email.renew',
      entityType: 'email',
      entityId: id,
      entityLabel: label,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        email: { ...result.email, price: Number(result.email.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
