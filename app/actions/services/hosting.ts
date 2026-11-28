'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createHostingSchema,
  firstIssueMessage,
  idPairSchema,
  renewalScheduleSchema,
  updateHostingSchema,
} from '@/lib/actions/validation';

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import type { Invoice, InvoiceItem, Subscription } from '@prisma/client';
import { computeEndDate, createWithFreshInvoiceNumber, calcTotals } from '@/lib/billing/billing-utils';
import { createInvoiceInternal, createSubscriptionInternal } from '@/lib/billing/billing-create.server';
import { parseSafePanelUrl } from '@/lib/services/panel-url';
import type { RenewalScheduleInput } from '@/app/actions/billing/subscriptions';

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

type CreateHostingInput = {
  name: string;
  type: 'web' | 'wordpress' | 'cloud' | 'node';
  planName: string;
  expiryDate?: Date | string;
  resources?: string;
  clientId: string;
  companyId: string;
  price: number;
  currency?: string;
  billingCycle: 'monthly' | 'yearly';
  taxRate?: number;
  /** Optional primary domain - must belong to the same client and company. */
  domainId?: string | null;
  /** Optional cPanel / Plesk / provider panel URL. */
  panelUrl?: string | null;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllHosting(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.hosting.findMany({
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

export async function getHostingById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.hosting.findFirst({
      where: { id, companyId },
      include: { client: true, subscription: true },
    });
    if (!data) return { success: false as const, error: 'Hosting not found' };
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
 * Creates a Hosting record along with its Subscription and Initial Invoice,
 * all in one transaction (same billing policy as createDomain).
 * The domain link is optional: hosts are added before domains exist, so a
 * hosting may be created with no domain and linked later via updateHosting.
 */
export async function createHosting(input: CreateHostingInput) {
  // B2: the tenant guard comes first (it used to run after the hand-written
  // checks below), then zod validation replaces those checks.
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'hosting', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsed = createHostingSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const company = await prisma.company.findUnique({ where: { id: validated.companyId } });
    const currency = validated.currency ?? company?.currency ?? 'USD';
    const taxRate = Number(company?.taxRate ?? 0);

    const client = await prisma.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    // Domain link is optional; validate it only when one is provided.
    let domain: { id: string; name: string; tld: string } | null = null;
    if (validated.domainId && validated.domainId.trim() !== '') {
      const dom = await prisma.domain.findFirst({
        where: {
          id: validated.domainId,
          companyId: validated.companyId,
          clientId: validated.clientId,
        },
        select: { id: true, name: true, tld: true },
      });
      if (!dom) {
        return { success: false as const, error: 'Domain not found or does not belong to this client' };
      }
      domain = dom;
    }
    const domainId = domain ? domain.id : null;
    const domainName = domain ? `${domain.name}${domain.tld}` : null;

    const now = new Date();
    const endDate = validated.expiryDate
      ? new Date(validated.expiryDate)
      : computeEndDate(now, validated.billingCycle);

    let panelUrl: string | null = null;
    if (validated.panelUrl != null && String(validated.panelUrl).trim() !== '') {
      const parsedUrl = parseSafePanelUrl(String(validated.panelUrl));
      if (!parsedUrl) {
        return { success: false as const, error: 'Invalid control panel URL' };
      }
      panelUrl = parsedUrl;
    }

    const issueDate = now;
    const dueDate = new Date(now);
    dueDate.setDate(dueDate.getDate() + 7);

    // Hosting, subscription and initial invoice are created in one transaction:
    // any failure rolls everything back, so a failed create leaves no orphan
    // hosting or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the Hosting (only pass Prisma-safe fields)
      const hosting = await tx.hosting.create({
        data: {
          name: validated.name,
          type: validated.type,
          planName: validated.planName,
          expiryDate: endDate,
          resources: validated.resources,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId,
          panelUrl,
        },
      });

      // 2. Create the Subscription
      const serviceName = domainName ? `Hosting - ${domainName}` : `Hosting - ${validated.name}`;
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'hosting',
          serviceId: hosting.id,
          serviceName,
          planName: validated.planName,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          startDate: now,
          endDate,
          autoRenew: true,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId: domainId ?? undefined,
        },
        tx,
      );
      if (!subRes.success) {
        throw new Error(`Failed to create subscription: ${subRes.error}`);
      }
      const subscription = subRes.data;

      // Link subscription back to hosting and return the record that includes it
      const updatedHosting = await tx.hosting.update({
        where: { id: hosting.id },
        data: { subscriptionId: subscription.id },
        include: { subscription: true },
      });

      // 3. Create the Initial Invoice
      const itemDescription = domainName
        ? `Hosting: ${validated.planName} - ${domainName}`
        : validated.name === validated.planName || validated.name === `${validated.planName} Hosting`
          ? `Hosting: ${validated.planName}`
          : `Hosting: ${validated.planName} - ${validated.name}`;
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
              description: itemDescription,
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

      return { hosting: updatedHosting, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'hosting.create',
      entityType: 'hosting',
      entityId: result.hosting.id,
      entityLabel: validated.name,
    });
    return {
      success: true as const,
      data: {
        hosting: {
          ...result.hosting,
          price: Number(result.hosting.price ?? 0),
          subscription: serializeSubscription(result.hosting.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateHosting(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    type: 'web' | 'wordpress' | 'cloud' | 'node';
    planName: string;
    status: 'active' | 'suspended' | 'expired';
    expiryDate: Date | string;
    resources: string | Record<string, unknown>;
    price: number;
    billingCycle: 'monthly' | 'yearly';
    currency: string;
    domainId: string | null;
    panelUrl: string | null;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. Unknown keys are stripped by
  // the schema, so only known fields reach the Prisma update input.
  const parsed = updateHostingSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.hosting.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Hosting not found' };

    const data: Prisma.HostingUncheckedUpdateInput = {};
    if (validated.name !== undefined) data.name = validated.name;
    if (validated.type !== undefined) data.type = validated.type;
    if (validated.planName !== undefined) data.planName = validated.planName;
    if (validated.status !== undefined) data.status = validated.status;
    if (validated.price !== undefined) data.price = validated.price;
    if (validated.billingCycle !== undefined) data.billingCycle = validated.billingCycle;
    if (validated.currency !== undefined) data.currency = validated.currency;
    if (validated.expiryDate !== undefined) data.expiryDate = new Date(validated.expiryDate);
    if (validated.resources !== undefined) {
      data.resources =
        typeof validated.resources === 'string'
          ? validated.resources
          : JSON.stringify(validated.resources);
    }
    if (validated.domainId !== undefined) {
      if (validated.domainId === null || validated.domainId === '') {
        data.domainId = null;
      } else {
        const dom = await prisma.domain.findFirst({
          where: {
            id: validated.domainId,
            companyId,
            clientId: existing.clientId,
          },
        });
        if (!dom) {
          return { success: false as const, error: 'Domain not found or does not belong to this client' };
        }
        data.domainId = validated.domainId;
      }
    }
    if (validated.panelUrl !== undefined) {
      if (validated.panelUrl === null || String(validated.panelUrl).trim() === '') {
        data.panelUrl = null;
      } else {
        const parsedUrl = parseSafePanelUrl(String(validated.panelUrl));
        if (!parsedUrl) {
          return { success: false as const, error: 'Invalid control panel URL' };
        }
        data.panelUrl = parsedUrl;
      }
    }

    const updated = await prisma.hosting.update({
      where: { id },
      data,
    });
    await logActivity(session, {
      action: 'hosting.update',
      entityType: 'hosting',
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

export async function deleteHosting(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.hosting.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Hosting not found' };
    await prisma.hosting.delete({ where: { id } });
    await logActivity(session, {
      action: 'hosting.delete',
      entityType: 'hosting',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function suspendHosting(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const hosting = await prisma.hosting.findFirst({ where: { id, companyId } });
    if (!hosting) return { success: false as const, error: 'Hosting not found' };

    await prisma.$transaction(async (tx) => {
      await tx.hosting.update({ where: { id }, data: { status: 'suspended' } });
      if (hosting.subscriptionId) {
        await tx.subscription.update({
          where: { id: hosting.subscriptionId },
          data: { status: 'suspended', autoRenew: false },
        });
      }
    });

    await logActivity(session, {
      action: 'hosting.suspend',
      entityType: 'hosting',
      entityId: id,
      entityLabel: hosting.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/** Resume a suspended hosting account and linked subscription (if any). */
export async function reactivateHosting(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const hosting = await prisma.hosting.findFirst({ where: { id, companyId } });
    if (!hosting) return { success: false as const, error: 'Hosting not found' };

    await prisma.$transaction(async (tx) => {
      await tx.hosting.update({ where: { id }, data: { status: 'active' } });
      if (hosting.subscriptionId) {
        await tx.subscription.update({
          where: { id: hosting.subscriptionId },
          data: { status: 'active', autoRenew: true },
        });
      }
    });

    await logActivity(session, {
      action: 'hosting.reactivate',
      entityType: 'hosting',
      entityId: id,
      entityLabel: hosting.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Renewal with custom issue / due / expiry dates (same pattern as subscription renew schedule).
 */
export async function renewHostingWithSchedule(
  id: string,
  companyId: string,
  input: RenewalScheduleInput,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'edit');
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

    const hosting = await prisma.hosting.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!hosting) return { success: false as const, error: 'Hosting not found' };

    // Domain name for the renewal invoice label, when this hosting is linked to a domain.
    let displayName = hosting.name;
    if (hosting.domainId) {
      const linkedDomain = await prisma.domain.findFirst({
        where: { id: hosting.domainId, companyId },
        select: { name: true, tld: true },
      });
      if (linkedDomain) displayName = `${linkedDomain.name}${linkedDomain.tld}`;
    }

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;
    const currency = hosting.currency || company?.currency || 'USD';
    const price = hosting.price ?? 0;
    const cycle = validated.billingCycle;
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.hosting.update({
        where: { id },
        data: {
          expiryDate,
          status: 'active',
          billingCycle: cycle,
        },
      });

      if (hosting.subscriptionId) {
        await tx.subscription.update({
          where: { id: hosting.subscriptionId },
          data: {
            endDate: expiryDate,
            billingCycle: cycle,
            status: 'active',
          },
        });
      }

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
              currency,
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              vatAmount: totals.vatAmount,
              total: totals.total,
              clientId: hosting.clientId,
              companyId,
              subscriptionId: hosting.subscriptionId,
              items: {
                create: {
                  description:
                    displayName === hosting.name &&
                    (hosting.name === hosting.planName || hosting.name === `${hosting.planName} Hosting`)
                      ? `Hosting Renewal - ${hosting.planName}`
                      : `Hosting Renewal - ${hosting.planName} - ${displayName}`,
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

      return { hosting: updated, invoice };
    });

    await logActivity(session, {
      action: 'hosting.renew',
      entityType: 'hosting',
      entityId: id,
      entityLabel: result.hosting.name,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        hosting: { ...result.hosting, price: Number(result.hosting.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function renewHosting(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'hosting', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const hosting = await prisma.hosting.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!hosting) return { success: false as const, error: 'Hosting not found' };

    // Domain name for the renewal invoice label, when this hosting is linked to a domain.
    let displayName = hosting.name;
    if (hosting.domainId) {
      const linkedDomain = await prisma.domain.findFirst({
        where: { id: hosting.domainId, companyId },
        select: { name: true, tld: true },
      });
      if (linkedDomain) displayName = `${linkedDomain.name}${linkedDomain.tld}`;
    }

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;
    const currency = hosting.currency || company?.currency || 'USD';
    const price = hosting.price ?? 0;
    const billingCycle = hosting.billingCycle ?? 'monthly';

    const currentExpiry = hosting.expiryDate ?? new Date();
    const newExpiry = computeEndDate(currentExpiry, billingCycle);
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.hosting.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (hosting.subscriptionId) {
        await tx.subscription.update({
          where: { id: hosting.subscriptionId },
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
              clientId: hosting.clientId,
              companyId,
              subscriptionId: hosting.subscriptionId,
              items: {
                create: {
                  description:
                    displayName === hosting.name &&
                    (hosting.name === hosting.planName || hosting.name === `${hosting.planName} Hosting`)
                      ? `Hosting Renewal - ${hosting.planName}`
                      : `Hosting Renewal - ${hosting.planName} - ${displayName}`,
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

      return { hosting: updated, invoice };
    });

    await logActivity(session, {
      action: 'hosting.renew',
      entityType: 'hosting',
      entityId: id,
      entityLabel: result.hosting.name,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        hosting: { ...result.hosting, price: Number(result.hosting.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
