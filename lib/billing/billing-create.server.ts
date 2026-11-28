/**
 * Server-only billing creation cores.
 *
 * This module holds the session-free cores of subscription and invoice
 * creation so the guarded server actions and the service-create actions
 * (which run their own tenant guard first, inside their transaction) can
 * share them. Nothing here reads a session or a cookie: callers own the
 * authorisation. This mirrors lib/billing/scheduled.server.ts.
 */

import { prisma } from '@/lib/db/prisma';
import {
  createInvoiceSchema,
  createSubscriptionSchema,
  firstIssueMessage,
  idPairSchema,
} from '@/lib/actions/validation';
import type { BillingCycle, Invoice, InvoiceItem, Prisma, ServiceType, Subscription } from '@prisma/client';
import {
  createWithFreshInvoiceNumber,
  calcTotals,
  subscriptionInvoiceLineName,
  resolveSubscriptionDomainName,
  type InvoiceNumberKind,
} from '@/lib/billing/billing-utils';

export type CreateSubscriptionInput = {
  serviceType: ServiceType;
  /** Empty or omitted means an unlinked manual subscription (no service row). */
  serviceId?: string;
  serviceName?: string;
  planName?: string;
  planId?: string | null;
  price: number;
  /** Internal only - not used on invoices */
  providerPrice?: number | null;
  currency?: string;
  billingCycle: BillingCycle;
  startDate?: Date | string;
  endDate: Date | string;
  autoRenew?: boolean;
  notes?: string;
  domainId?: string;
  clientId: string;
  companyId: string;
};

export type InvoiceItemInput = {
  description: string;
  quantity: number;
  price: number;
  discount?: number;
  vat?: number;
};

export type CreateInvoiceInput = {
  clientId: string;
  companyId: string;
  subscriptionId?: string;
  issueDate?: Date | string;
  dueDate: Date | string;
  nextBillingDate?: Date | string | null;
  currency?: string;
  notes?: string;
  items: InvoiceItemInput[];
  invoiceKind?: 'client' | 'dipencil';
  counterpartyName?: string | null;
  counterpartyAddress?: string | null;
};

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

export async function ensureDipencilInternalClient(companyId: string) {
  const existing = await prisma.client.findFirst({
    where: { companyId, isDipencilInternal: true },
  });
  if (existing) {
    // The internal client was first seeded with the old "Ltd." legal
    // name. The company is an LLC, so correct the stored name once
    // instead of leaving the wrong suffix on every Pencil invoice.
    if (existing.name?.includes('Ltd.') || existing.companyName?.includes('Ltd.')) {
      return prisma.client.update({
        where: { id: existing.id },
        data: {
          name: 'Pencil for E-Marketing LLC',
          companyName: 'Pencil for E-Marketing LLC',
        },
      });
    }
    return existing;
  }

  return prisma.client.create({
    data: {
      companyId,
      name: 'Pencil for E-Marketing LLC',
      email: `dipencil-invoice-${companyId.replace(/[^a-z0-9]/gi, '')}@internal.dipencil`,
      companyName: 'Pencil for E-Marketing LLC',
      address:
        'EGY: 10 A Hussein Wassef Street, Al-Masaha Square, Dokki\nKSA: Olaya, Akaria Plaza, Gate D, Level 6, Riyadh',
      isDipencilInternal: true,
    },
  });
}

export async function createSubscriptionInternal(input: CreateSubscriptionInput, tx?: Prisma.TransactionClient) {
  // B2: validate before any write. Internal callers (service creates) pass
  // the same shape, so they are validated here too.
  const parsed = createSubscriptionSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const db = tx ?? prisma;
    const client = await db.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    // Service link policy (B38): a subscription is either linked to a real
    // service row or explicitly unlinked (a manual subscription, which may
    // legitimately have no linked service and no domain). A non-empty
    // serviceId must reference an existing row of the given serviceType in
    // the same company and client; random generated ids such as H-12345678
    // do not exist as rows and are rejected. An empty serviceId is stored
    // as an empty string and means "unlinked". Reads go through db so a
    // service created earlier in the same transaction (e.g. createDomain)
    // is visible here.
    const serviceType = validated.serviceType;
    const serviceId = validated.serviceId?.trim() ?? '';
    const knownServiceTypes = ['domain', 'hosting', 'vps', 'email', 'website', 'mobile_app'];
    if (!knownServiceTypes.includes(serviceType)) {
      return { success: false as const, error: `Unknown service type: ${serviceType}` };
    }
    if (serviceId !== '') {
      const serviceWhere = { id: serviceId, companyId: validated.companyId, clientId: validated.clientId };
      let serviceExists = false;
      if (serviceType === 'domain') {
        serviceExists = (await db.domain.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      } else if (serviceType === 'hosting') {
        serviceExists = (await db.hosting.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      } else if (serviceType === 'vps') {
        serviceExists = (await db.vps.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      } else if (serviceType === 'email') {
        serviceExists = (await db.email.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      } else if (serviceType === 'website') {
        serviceExists = (await db.website.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      } else if (serviceType === 'mobile_app') {
        serviceExists = (await db.mobileApp.findFirst({ where: serviceWhere, select: { id: true } })) !== null;
      }
      if (!serviceExists) {
        return {
          success: false as const,
          error: `Service not found: no ${serviceType} with id ${serviceId} belongs to this client`,
        };
      }
    }

    if (validated.domainId) {
      const domain = await db.domain.findFirst({
        where: { id: validated.domainId, companyId: validated.companyId, clientId: validated.clientId },
        select: { id: true },
      });
      if (!domain) {
        return { success: false as const, error: 'Domain not found or does not belong to this client' };
      }
    }

    const company = await db.company.findUnique({ where: { id: validated.companyId } });
    const currency = validated.currency ?? company?.currency ?? 'USD';

    const data = await db.subscription.create({
      data: {
        serviceType: validated.serviceType,
        serviceId,
        serviceName: validated.serviceName,
        planName: validated.planName,
        planId: validated.planId ?? null,
        price: validated.price,
        providerPrice: validated.providerPrice ?? null,
        currency,
        billingCycle: validated.billingCycle,
        startDate: validated.startDate ? new Date(validated.startDate) : new Date(),
        endDate: new Date(validated.endDate),
        autoRenew: validated.autoRenew ?? true,
        notes: validated.notes,
        domainId: validated.domainId,
        status: 'active',
        clientId: validated.clientId,
        companyId: validated.companyId,
      },
    });
    return { success: true as const, data: serializeSubscription(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function createInvoiceInternal(input: CreateInvoiceInput, tx?: Prisma.TransactionClient) {
  // B2: validate before any write. Internal callers (service creates) pass
  // the same shape, so they are validated here too.
  const parsed = createInvoiceSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const db = tx ?? prisma;
    const client = await db.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    if (validated.subscriptionId) {
      const subscription = await db.subscription.findFirst({
        where: { id: validated.subscriptionId, companyId: validated.companyId },
        select: { id: true, clientId: true },
      });
      if (!subscription || subscription.clientId !== validated.clientId) {
        return { success: false as const, error: 'Subscription not found or does not belong to this client' };
      }
    }

    const company = await db.company.findUnique({ where: { id: validated.companyId } });
    const currency = validated.currency ?? company?.currency ?? 'USD';
    const kind: InvoiceNumberKind = validated.invoiceKind === 'dipencil' ? 'dipencil' : 'client';

    const clientId = validated.clientId;
    const counterpartyName =
      kind === 'dipencil' ? validated.counterpartyName?.trim() || null : null;
    const counterpartyAddress =
      kind === 'dipencil' ? validated.counterpartyAddress?.trim() || null : null;

    const normalizedItems = validated.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      price: item.price,
      discount: item.discount ?? 0,
      vat: item.vat ?? 0,
    }));

    const totals = calcTotals(normalizedItems);
    const issueDate = validated.issueDate ? new Date(validated.issueDate) : new Date();

    // B9: a concurrent create can collide on the (companyId, number) unique
    // constraint; retry with a fresh number instead of failing the invoice.
    const data = await createWithFreshInvoiceNumber(
      validated.companyId,
      kind,
      (number) =>
        db.invoice.create({
          data: {
            number,
            issueDate,
            dueDate: new Date(validated.dueDate),
            nextBillingDate: validated.nextBillingDate ? new Date(validated.nextBillingDate) : null,
            status: 'pending',
            paymentStatus: 'unpaid',
            currency,
            notes: validated.notes,
            ...totals,
            clientId,
            companyId: validated.companyId,
            subscriptionId: validated.subscriptionId,
            invoiceKind: kind,
            counterpartyName,
            counterpartyAddress,
            items: { create: normalizedItems },
          },
          include: { items: true },
        }),
      tx,
    );
    return {
      success: true as const,
      data: { ...serializeInvoiceTotals(data), items: data.items.map(serializeInvoiceItem) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Generates a new invoice from a subscription (used for auto-billing).
 */
export async function generateInvoiceFromSubscriptionInternal(
  subscriptionId: string,
  companyId: string,
) {
  const parsedIds = idPairSchema.safeParse({ id: subscriptionId, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const subscription = await prisma.subscription.findFirst({
      where: { id: subscriptionId, companyId },
      include: { client: true },
    });
    if (!subscription) return { success: false as const, error: 'Subscription not found' };

    // Domain name for the invoice line, when the subscription is linked to one.
    const domainName = await resolveSubscriptionDomainName(subscription);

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
    const now = new Date();

    // B9: retry with a fresh number on a (companyId, number) collision.
    const data = await createWithFreshInvoiceNumber(companyId, 'client', (number) =>
      prisma.invoice.create({
        data: {
          number,
          issueDate: now,
          dueDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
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
          subscriptionId: subscription.id,
          items: {
            create: {
              description:
                subscription.serviceType === 'domain' && domainName
                  ? `${'.' + (domainName.split('.').pop() ?? '').toUpperCase()} Domain (billed every ${subscription.billingCycle === 'monthly' ? 'month' : 'year'})\n${domainName}`
                  : `${subscription.billingCycle === 'yearly' ? 'Annual' : 'Monthly'} - ${subscriptionInvoiceLineName(subscription, domainName)}`,
              quantity: 1,
              price: subscription.price,
              discount: 0,
              vat: taxRate,
            },
          },
        },
        include: { items: true },
      }),
    );
    return {
      success: true as const,
      data: { ...serializeInvoiceTotals(data), items: data.items.map(serializeInvoiceItem) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
