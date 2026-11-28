'use server';

import { requireOperatorAdmin, requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  firstIssueMessage,
  idPairSchema,
  idSchema,
  renewalScheduleSchema,
  updateSubscriptionSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import type { BillingCycle, Invoice, InvoiceItem, Prisma, ServiceType, Subscription, SubscriptionStatus } from '@prisma/client';
import { createWithFreshInvoiceNumber, calcTotals, subscriptionInvoiceLineName, resolveSubscriptionDomainName } from '@/lib/billing/billing-utils';
import { renewSubscriptionInternal, runSubscriptionAutoRenewalsInternal, runScheduledBillingForCompany } from '@/lib/billing/scheduled.server';
import { createSubscriptionInternal, type CreateSubscriptionInput } from '@/lib/billing/billing-create.server';
import { logActivity } from '@/lib/audit/activity-log.server';

// ─── Decimal serialization ────────────────────────────────────────────────────
// Prisma returns money as Decimal objects after the money_to_decimal
// migration, and Next.js flight serialization rejects Decimal values
// passed to Client Components. Convert every Decimal to a plain number
// here, on the server, before any row crosses the action boundary.
// The client types in lib/core/types.ts expect plain numbers, and
// Subscription.providerPrice is the only nullable money field, so it
// stays null when the database value is null. The serializers follow
// the same destructure pattern as withoutMailPasswords in
// app/actions/auth/company.ts.

function serializeSubscription<T extends Subscription>(
  subscription: T,
): Omit<T, 'price' | 'providerPrice'> & { price: number; providerPrice: number | null } {
  const { price, providerPrice, ...rest } = subscription;
  return {
    ...rest,
    price: Number(price ?? 0),
    providerPrice: providerPrice == null ? null : Number(providerPrice),
  };
}

function serializeInvoiceItem(
  item: InvoiceItem,
): Omit<InvoiceItem, 'price' | 'discount' | 'vat'> & {
  price: number;
  discount: number;
  vat: number;
} {
  const { price, discount, vat, ...rest } = item;
  return {
    ...rest,
    price: Number(price ?? 0),
    discount: Number(discount ?? 0),
    vat: Number(vat ?? 0),
  };
}

function serializeInvoiceTotals<T extends Invoice>(
  invoice: T,
): Omit<T, 'subtotal' | 'discountAmount' | 'vatAmount' | 'total'> & {
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  total: number;
} {
  const { subtotal, discountAmount, vatAmount, total, ...rest } = invoice;
  return {
    ...rest,
    subtotal: Number(subtotal ?? 0),
    discountAmount: Number(discountAmount ?? 0),
    vatAmount: Number(vatAmount ?? 0),
    total: Number(total ?? 0),
  };
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllSubscriptions(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.subscription.findMany({
      where: { companyId },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { success: true as const, data: data.map((subscription) => serializeSubscription(subscription)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getSubscriptionById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.subscription.findFirst({
      where: { id, companyId },
      include: {
        client: true,
        invoices: { orderBy: { issueDate: 'desc' }, take: 5 },
      },
    });
    if (!data) return { success: false as const, error: 'Subscription not found' };
    return {
      success: true as const,
      data: {
        ...serializeSubscription(data),
        invoices: data.invoices.map((invoice) => serializeInvoiceTotals(invoice)),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Returns subscriptions expiring within `withinDays` days.
 */
export async function getExpiringSubscriptions(
  companyId: string,
  withinDays = 30,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const now = new Date();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + withinDays);

    const data = await prisma.subscription.findMany({
      where: {
        companyId,
        status: 'active',
        endDate: { gte: now, lte: cutoff },
      },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { endDate: 'asc' },
    });
    return { success: true as const, data: data.map((subscription) => serializeSubscription(subscription)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Returns subscriptions that are past their end date but still marked active.
 */
export async function getOverdueSubscriptions(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const now = new Date();
    const data = await prisma.subscription.findMany({
      where: {
        companyId,
        status: 'active',
        endDate: { lt: now },
      },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { endDate: 'asc' },
    });
    return { success: true as const, data: data.map((subscription) => serializeSubscription(subscription)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createSubscription(input: CreateSubscriptionInput, tx?: Prisma.TransactionClient) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'billing', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const result = await createSubscriptionInternal(input, tx);
  if (result.success) {
    await logActivity(session, {
      action: 'subscription.create',
      entityType: 'subscription',
      entityId: result.data.id,
      entityLabel: result.data.serviceName,
      details: { serviceType: input.serviceType, planName: input.planName },
    });
  }
  return result;
}

export async function updateSubscription(
  id: string,
  companyId: string,
  input: Partial<{
    clientId: string;
    serviceType: ServiceType;
    serviceId: string;
    serviceName: string;
    planName: string;
    planId: string | null;
    price: number;
    providerPrice: number | null;
    currency: string;
    billingCycle: BillingCycle;
    startDate: Date | string;
    endDate: Date | string;
    autoRenew: boolean;
    status: SubscriptionStatus;
    notes: string;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. This checks shape only
  // (serviceType / billingCycle / status enums, price >= 0); whether a
  // changed serviceId references a real row is the B38 second half and
  // is deliberately not added here.
  const parsed = updateSubscriptionSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.subscription.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Subscription not found' };

    if (validated.clientId !== undefined && validated.clientId !== '') {
      const client = await prisma.client.findFirst({
        where: { id: validated.clientId, companyId },
        select: { id: true },
      });
      if (!client) return { success: false as const, error: 'Client not found' };
    }

    const data = await prisma.subscription.update({
      where: { id },
      data: {
        clientId: validated.clientId,
        serviceType: validated.serviceType,
        serviceId: validated.serviceId,
        serviceName: validated.serviceName,
        planName: validated.planName,
        planId: validated.planId,
        price: validated.price,
        providerPrice: validated.providerPrice,
        currency: validated.currency,
        billingCycle: validated.billingCycle,
        startDate: validated.startDate ? new Date(validated.startDate) : undefined,
        endDate: validated.endDate ? new Date(validated.endDate) : undefined,
        autoRenew: validated.autoRenew,
        status: validated.status,
        notes: validated.notes,
      },
    });
    await logActivity(session, {
      action: 'subscription.update',
      entityType: 'subscription',
      entityId: id,
      entityLabel: existing.serviceName,
    });
    return { success: true as const, data: serializeSubscription(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function cancelSubscription(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.subscription.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Subscription not found' };

    const data = await prisma.subscription.update({
      where: { id },
      data: { status: 'cancelled', autoRenew: false },
    });
    await logActivity(session, {
      action: 'subscription.cancel',
      entityType: 'subscription',
      entityId: id,
      entityLabel: existing.serviceName,
    });
    return { success: true as const, data: serializeSubscription(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteSubscription(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.subscription.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Subscription not found' };
    await prisma.subscription.delete({ where: { id } });
    await logActivity(session, {
      action: 'subscription.delete',
      entityType: 'subscription',
      entityId: id,
      entityLabel: existing.serviceName,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Generates a renewal invoice for a subscription and extends its end date.
 */
export async function renewSubscription(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  // renewSubscriptionInternal returns raw Prisma rows, so its invoice
  // (with items and subscription) and subscription carry Decimals;
  // convert them here, at the action boundary.
  const result = await renewSubscriptionInternal(id, companyId);
  if (!result.success) return result;
  await logActivity(session, {
    action: 'subscription.renew',
    entityType: 'subscription',
    entityId: id,
    entityLabel: result.data.subscription.serviceName,
    details: { invoiceNumber: result.data.invoice.number },
  });
  return {
    success: true as const,
    data: {
      invoice: {
        ...serializeInvoiceTotals(result.data.invoice),
        items: result.data.invoice.items.map(serializeInvoiceItem),
        subscription: result.data.invoice.subscription
          ? serializeSubscription(result.data.invoice.subscription)
          : null,
      },
      subscription: serializeSubscription(result.data.subscription),
    },
  };
}

export type RenewalScheduleInput = {
  billingCycle: 'monthly' | 'yearly';
  /** ISO date string (YYYY-MM-DD) */
  issueDate: string;
  dueDate: string;
  expiryDate: string;
};

/**
 * Renewal from reminders (or anywhere): custom issue / due / period end, optional billing cycle change,
 * creates the same style of invoice as {@link renewSubscription} and sets subscription active.
 */
export async function renewSubscriptionWithSchedule(
  id: string,
  companyId: string,
  input: RenewalScheduleInput,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the ids and the schedule (billingCycle enum, real dates,
  // expiry after issue) before any write. The messages match the previous
  // hand checks.
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  const parsed = renewalScheduleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const issueDate = new Date(validated.issueDate);
    const dueDate = new Date(validated.dueDate);
    const expiryDate = new Date(validated.expiryDate);

    const subscription = await prisma.subscription.findFirst({
      where: { id, companyId },
      include: { client: true },
    });
    if (!subscription) return { success: false as const, error: 'Subscription not found' };

    const cycle = validated.billingCycle;
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;
    const totals = calcTotals([
      {
        price: subscription.price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);
    const linkedDomainName = await resolveSubscriptionDomainName(subscription);

    const result = await prisma.$transaction(async (tx) => {
      const updatedSubscription = await tx.subscription.update({
        where: { id },
        data: {
          endDate: expiryDate,
          billingCycle: cycle,
          status: 'active',
        },
      });

      // B9: retry with a fresh number on a (companyId, number) collision.
      const invoice = await createWithFreshInvoiceNumber(
        companyId,
        'client',
        (number) =>
          tx.invoice.create({
            data: {
              number,
              issueDate,
              dueDate,
              nextBillingDate: expiryDate,
              status: 'pending',
              paymentStatus: 'unpaid',
              currency: subscription.currency,
              notes: null,
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              vatAmount: totals.vatAmount,
              total: totals.total,
              clientId: subscription.clientId,
              companyId,
              subscriptionId: id,
              items: {
                create: {
                  description: `Renewal ${subscriptionInvoiceLineName(subscription, linkedDomainName)}`,
                  quantity: 1,
                  price: subscription.price,
                  discount: 0,
                  vat: taxRate,
                },
              },
            },
            include: { items: true, subscription: true },
          }),
        tx,
      );

      return { invoice, subscription: updatedSubscription };
    });

    await logActivity(session, {
      action: 'subscription.renew',
      entityType: 'subscription',
      entityId: id,
      entityLabel: subscription.serviceName,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        invoice: {
          ...serializeInvoiceTotals(result.invoice),
          items: result.invoice.items.map(serializeInvoiceItem),
          subscription: result.invoice.subscription
            ? serializeSubscription(result.invoice.subscription)
            : null,
        },
        subscription: serializeSubscription(result.subscription),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * For subscriptions with autoRenew + active: if end date is within 7 days (or already passed),
 * generates a renewal invoice via the same path as manual renew - unless an unpaid invoice
 * is already linked (avoids stacking / duplicate runs).
 */
export async function runSubscriptionAutoRenewals(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedCompanyId = idSchema.safeParse(companyId);
  if (!parsedCompanyId.success) {
    return { success: false as const, error: firstIssueMessage(parsedCompanyId.error) };
  }
  return runSubscriptionAutoRenewalsInternal(companyId);
}

export type ScheduledBillingActionResult = {
  success: boolean;
  error?: string;
  overdueMarked: number;
  renewedCount: number;
  renewedIds: string[];
};

/**
 * Super-admin-only manual trigger for the scheduled billing run (audit item A7):
 * marks overdue invoices, then runs the auto-renewal loop for one company.
 * Returns counts only, so no Decimal value crosses the action boundary.
 */
export async function runScheduledBillingNow(companyId: string): Promise<ScheduledBillingActionResult> {
  // Manual billing runs are Pencil-admin only (operator gate): a run
  // renews subscriptions and marks invoices overdue for a whole company.
  const operator = await requireOperatorAdmin();
  if (!operator) {
    return {
      success: false as const,
      error: 'Forbidden',
      overdueMarked: 0,
      renewedCount: 0,
      renewedIds: [],
    };
  }
  const parsedCompanyId = idSchema.safeParse(companyId);
  if (!parsedCompanyId.success) {
    return {
      success: false as const,
      error: firstIssueMessage(parsedCompanyId.error),
      overdueMarked: 0,
      renewedCount: 0,
      renewedIds: [],
    };
  }
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true },
  });
  if (!company) {
    return {
      success: false as const,
      error: 'Company not found',
      overdueMarked: 0,
      renewedCount: 0,
      renewedIds: [],
    };
  }
  try {
    const result = await runScheduledBillingForCompany(companyId);
    return { success: true as const, ...result };
  } catch (error) {
    return {
      success: false as const,
      error: String(error),
      overdueMarked: 0,
      renewedCount: 0,
      renewedIds: [],
    };
  }
}
