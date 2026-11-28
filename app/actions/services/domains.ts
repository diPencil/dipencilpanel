'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createDomainSchema,
  firstIssueMessage,
  idPairSchema,
  renewalScheduleSchema,
  updateDomainSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import type { Invoice, InvoiceItem, Subscription } from '@prisma/client';
import { calcTotals, createWithFreshInvoiceNumber } from '@/lib/billing/billing-utils';
import { createInvoiceInternal, createSubscriptionInternal } from '@/lib/billing/billing-create.server';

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

// ─── Types ────────────────────────────────────────────────────────────────────

type CreateDomainInput = {
  name: string;
  tld: string;
  registrar: string;
  expiryDate: Date | string;
  autoRenew?: boolean;
  nameservers?: string;
  notes?: string;
  reminderDays?: number;
  clientId: string;
  companyId: string;
  // Subscription fields
  price: number;
  currency?: string;
  planName?: string;
  /** Optional hosting this domain lives on - must belong to the same client and company. */
  hostingId?: string | null;
  /** "internal" = hosted by us, "external" = registered elsewhere. Defaults to "internal". */
  hostingType?: 'internal' | 'external';
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllDomains(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.domain.findMany({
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

export async function getDomainById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.domain.findFirst({
      where: { id, companyId },
      include: { client: true, subscription: true },
    });
    if (!data) return { success: false as const, error: 'Domain not found' };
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

export async function getExpiringDomains(companyId: string, withinDays = 30) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + withinDays);
    const rows = await prisma.domain.findMany({
      where: {
        companyId,
        expiryDate: { lte: cutoff },
        status: { not: 'expired' },
      },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { expiryDate: 'asc' },
    });
    const data = rows.map((row) => ({
      ...row,
      price: Number(row.price ?? 0),
    }));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/**
 * Creates a Domain record along with its Subscription and Initial Invoice.
 */
export async function createDomain(input: CreateDomainInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'domains', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write. The hosting link and hosting type are
  // still checked against the DB below; zod only guarantees the shape.
  const parsed = createDomainSchema.safeParse(input);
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

    const company = await prisma.company.findUnique({
      where: { id: validated.companyId },
    });
    const currency = validated.currency ?? company?.currency ?? 'USD';
    // Normalize nameservers: Prisma expects a string column
    const normalizedNameservers =
      validated.nameservers == null
        ? undefined
        : typeof validated.nameservers === 'string'
        ? validated.nameservers
        : JSON.stringify(validated.nameservers);

    // Hosting link is optional; validate it only when one is provided.
    let hostingId: string | null = null;
    if (validated.hostingId && validated.hostingId.trim() !== '') {
      const host = await prisma.hosting.findFirst({
        where: {
          id: validated.hostingId,
          companyId: validated.companyId,
          clientId: validated.clientId,
        },
        select: { id: true },
      });
      if (!host) {
        return { success: false as const, error: 'Hosting not found or does not belong to this client' };
      }
      hostingId = host.id;
    }

    // hostingType is already limited to "internal" | "external" by zod.
    const hostingType = validated.hostingType ?? 'internal';

    const issueDate = new Date();
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    // Domain, subscription and initial invoice are created in one transaction:
    // any failure rolls everything back, so a failed create leaves no orphan
    // domain or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the Domain (only pass Prisma-safe fields)
      const domain = await tx.domain.create({
        data: {
          name: validated.name,
          tld: validated.tld,
          registrar: validated.registrar,
          expiryDate: new Date(validated.expiryDate),
          autoRenew: validated.autoRenew ?? true,
          nameservers: normalizedNameservers,
          notes: validated.notes,
          reminderDays: validated.reminderDays ?? undefined,
          clientId: validated.clientId,
          companyId: validated.companyId,
          price: validated.price,
          currency,
          billingCycle: 'yearly',
          hostingId,
          hostingType,
        },
      });

      // 2. Create the Subscription
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'domain',
          serviceId: domain.id,
          serviceName: `${domain.name}${domain.tld}`,
          planName: validated.planName || 'Domain Registration',
          price: validated.price,
          currency,
          billingCycle: 'yearly',
          startDate: new Date(),
          endDate: new Date(validated.expiryDate),
          autoRenew: validated.autoRenew ?? true,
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

      // Link subscription back to domain and return the record that includes it
      const updatedDomain = await tx.domain.update({
        where: { id: domain.id },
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
              description: `${domain.tld.toUpperCase()} Domain (billed every year)\n${domain.name}${domain.tld}`,
              quantity: 1,
              price: validated.price,
              vat: Number(company?.taxRate ?? 0),
            },
          ],
        },
        tx,
      );
      if (!invRes.success) {
        throw new Error(`Failed to create invoice: ${invRes.error}`);
      }

      return { domain: updatedDomain, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'domain.create',
      entityType: 'domain',
      entityId: result.domain.id,
      entityLabel: `${result.domain.name}${result.domain.tld}`,
    });
    return {
      success: true as const,
      data: {
        domain: {
          ...result.domain,
          price: Number(result.domain.price ?? 0),
          subscription: serializeSubscription(result.domain.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    console.error('[CreateDomain] Root error:', error);
    return { success: false as const, error: String(error) };
  }
}

export async function updateDomain(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    tld: string;
    registrar: string;
    expiryDate: Date | string;
    autoRenew: boolean;
    status: 'active' | 'expiring' | 'expired' | 'suspended';
    /** Accept either a JSON string or a string array - both are handled. */
    nameservers: string | string[];
    notes: string;
    reminderDays: number;
    clientId: string;
    price: number;
    currency: string;
    billingCycle: 'monthly' | 'yearly';
    hostingId: string | null;
    hostingType: 'internal' | 'external';
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. Unknown keys (e.g. the
  // client-only linkedServices) are stripped by the schema; the allow-list
  // below still guards what reaches Prisma.
  const parsed = updateDomainSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.domain.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Domain not found' };

    if (validated.clientId !== undefined && validated.clientId !== '') {
      const client = await prisma.client.findFirst({
        where: { id: validated.clientId, companyId },
        select: { id: true },
      });
      if (!client) return { success: false as const, error: 'Client not found' };
    }

    const effectiveClientId =
      validated.clientId !== undefined && validated.clientId !== '' ? validated.clientId : existing.clientId;

    if (validated.hostingId !== undefined && validated.hostingId !== null && validated.hostingId !== '') {
      const host = await prisma.hosting.findFirst({
        where: { id: validated.hostingId, companyId, clientId: effectiveClientId },
        select: { id: true },
      });
      if (!host) {
        return { success: false as const, error: 'Hosting not found or does not belong to this client' };
      }
    }

    // hostingType is already limited to "internal" | "external" by zod.

    // Normalise nameservers: always persist as JSON string
    let nameservers: string | undefined;
    if (validated.nameservers !== undefined) {
      nameservers = Array.isArray(validated.nameservers)
        ? JSON.stringify(validated.nameservers)
        : validated.nameservers;
    }

    const { nameservers: _ignored, expiryDate, ...rest } = validated as Record<string, unknown>;
    void _ignored;

    // Only pass known DB fields to prisma (strip client-side-only fields like planName).
    const safeFields: Record<string, unknown> = {};
    const allowedKeys = [
      'name',
      'tld',
      'registrar',
      'autoRenew',
      'status',
      'notes',
      'reminderDays',
      'clientId',
      'price',
      'currency',
      'billingCycle',
      'hostingId',
      'hostingType',
    ];
    for (const key of allowedKeys) {
      if (key in rest && rest[key] !== undefined) safeFields[key] = rest[key];
    }

    const updated = await prisma.domain.update({
      where: { id },
      data: {
        ...safeFields,
        expiryDate: expiryDate ? new Date(expiryDate as string) : undefined,
        ...(nameservers !== undefined ? { nameservers } : {}),
      },
    });
    await logActivity(session, {
      action: 'domain.update',
      entityType: 'domain',
      entityId: id,
      entityLabel: `${updated.name}${updated.tld}`,
    });
    return {
      success: true as const,
      data: { ...updated, price: Number(updated.price ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteDomain(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.domain.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Domain not found' };
    await prisma.domain.delete({ where: { id } });
    await logActivity(session, {
      action: 'domain.delete',
      entityType: 'domain',
      entityId: id,
      entityLabel: `${existing.name}${existing.tld}`,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Renews a domain: extends expiryDate by 1 year, resets status to active,
 * updates subscription endDate, and generates a renewal invoice.
 */
export async function renewDomain(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const domain = await prisma.domain.findFirst({
      where: { id, companyId },
      include: { subscription: true, client: true },
    });
    if (!domain) return { success: false as const, error: 'Domain not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;
    const currency = domain.currency || company?.currency || 'USD';
    const price = domain.price ?? 0;
    const newExpiry = new Date(domain.expiryDate);
    newExpiry.setFullYear(newExpiry.getFullYear() + 1);
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updatedDomain = await tx.domain.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (domain.subscriptionId) {
        await tx.subscription.update({
          where: { id: domain.subscriptionId },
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
              clientId: domain.clientId,
              companyId,
              subscriptionId: domain.subscriptionId,
              items: {
                create: {
                  description: `${domain.tld.toUpperCase()} Domain (billed every year)\n${domain.name}${domain.tld}`,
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

      return { domain: updatedDomain, invoice };
    });

    await logActivity(session, {
      action: 'domain.renew',
      entityType: 'domain',
      entityId: id,
      entityLabel: `${result.domain.name}${result.domain.tld}`,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        domain: { ...result.domain, price: Number(result.domain.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export interface DomainRenewalScheduleInput {
  billingCycle: 'monthly' | 'yearly';
  issueDate: string;
  dueDate: string;
  expiryDate: string;
}

export async function renewDomainWithSchedule(
  id: string,
  companyId: string,
  input: DomainRenewalScheduleInput,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the ids and the schedule (billingCycle enum, real dates,
  // expiry after issue) before any write.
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
    const domain = await prisma.domain.findFirst({
      where: { id, companyId },
      include: { subscription: true, client: true },
    });
    if (!domain) return { success: false as const, error: 'Domain not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;
    const currency = domain.currency || company?.currency || 'USD';
    const price = domain.price ?? 0;
    const newExpiry = new Date(validated.expiryDate);
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updatedDomain = await tx.domain.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (domain.subscriptionId) {
        await tx.subscription.update({
          where: { id: domain.subscriptionId },
          data: { endDate: newExpiry, status: 'active', billingCycle: validated.billingCycle },
        });
      }

      const invoice = await createWithFreshInvoiceNumber(
        companyId,
        'client',
        (number) =>
          tx.invoice.create({
            data: {
              number,
              issueDate: new Date(validated.issueDate),
              dueDate: new Date(validated.dueDate),
              status: 'pending',
              paymentStatus: 'unpaid',
              currency,
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              vatAmount: totals.vatAmount,
              total: totals.total,
              clientId: domain.clientId,
              companyId,
              subscriptionId: domain.subscriptionId,
              items: {
                create: {
                  description: `${domain.tld.toUpperCase()} Domain (billed every year)\n${domain.name}${domain.tld}`,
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

      return { domain: updatedDomain, invoice };
    });

    await logActivity(session, {
      action: 'domain.renew',
      entityType: 'domain',
      entityId: id,
      entityLabel: `${result.domain.name}${result.domain.tld}`,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        domain: { ...result.domain, price: Number(result.domain.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
