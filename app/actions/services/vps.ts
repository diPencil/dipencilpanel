'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createVpsSchema,
  firstIssueMessage,
  idPairSchema,
  updateVpsSchema,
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

type CreateVPSInput = {
  name: string;
  planName: string;
  ram: number;
  storage: number;
  cpu: number;
  expiryDate?: Date | string;
  notes?: string;
  clientId: string;
  companyId: string;
  price: number;
  currency?: string;
  billingCycle: 'monthly' | 'yearly';
  taxRate?: number;
  /** Optional primary domain. Hosts are added before domains exist, so a VPS
   *  may be created with no domain and linked later via updateVPS. */
  domainId?: string | null;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllVPS(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'vps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.vPS.findMany({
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

export async function getVPSById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'vps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.vPS.findFirst({
      where: { id, companyId },
      include: { client: true, subscription: true },
    });
    if (!data) return { success: false as const, error: 'VPS not found' };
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
 * Creates a VPS record along with its Subscription and Initial Invoice.
 * The primary domain link is optional: a VPS created before its domain
 * exists has no domain, and the link can be added later via updateVPS.
 * Invoice and subscription lines carry the domain name when a domain is
 * linked, and fall back to the VPS name when there is none.
 */
export async function createVPS(input: CreateVPSInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'vps', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write. The hand-written checks below are
  // replaced by the schema (same rules: required names, price / RAM /
  // storage / CPU finite and >= 0, billingCycle monthly | yearly).
  const parsed = createVpsSchema.safeParse(input);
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

    let domain: { id: string; name: string; tld: string } | null = null;
    if (validated.domainId != null && String(validated.domainId).trim() !== '') {
      domain = await prisma.domain.findFirst({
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
    }
    const domainName = domain ? `${domain.name}${domain.tld}` : null;
    const serviceName = domainName ? `${validated.name} - ${domainName}` : validated.name;

    const startDate = new Date();
    const endDate = validated.expiryDate
      ? new Date(validated.expiryDate)
      : computeEndDate(startDate, validated.billingCycle);
    const issueDate = startDate;
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    // VPS, subscription and initial invoice are created in one transaction:
    // any failure rolls everything back, so a failed create leaves no orphan
    // VPS or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the VPS
      const vps = await tx.vPS.create({
        data: {
          name: validated.name,
          planName: validated.planName,
          ram: validated.ram,
          storage: validated.storage,
          cpu: validated.cpu,
          expiryDate: endDate,
          notes: validated.notes,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId: domain ? domain.id : null,
        },
      });

      // 2. Create the Subscription
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'vps',
          serviceId: vps.id,
          serviceName,
          planName: validated.planName,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          startDate,
          endDate,
          autoRenew: true,
          clientId: validated.clientId,
          companyId: validated.companyId,
          domainId: domain ? domain.id : undefined,
        },
        tx,
      );
      if (!subRes.success) {
        throw new Error(`Failed to create subscription: ${subRes.error}`);
      }
      const subscription = subRes.data;

      // Link subscription back to VPS and return the record that includes it
      const updatedVPS = await tx.vPS.update({
        where: { id: vps.id },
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
              description: domainName
                ? `VPS: ${validated.planName} - ${domainName}`
                : validated.name === validated.planName || validated.name === `${validated.planName} Hosting`
                  ? `VPS: ${validated.planName}`
                  : `VPS: ${validated.planName} - ${validated.name}`,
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

      return { vps: updatedVPS, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'vps.create',
      entityType: 'vps',
      entityId: result.vps.id,
      entityLabel: validated.name,
    });
    return {
      success: true as const,
      data: {
        vps: {
          ...result.vps,
          price: Number(result.vps.price ?? 0),
          subscription: serializeSubscription(result.vps.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    console.error('[CreateVPS] Root error:', error);
    return { success: false as const, error: String(error) };
  }
}

export async function updateVPS(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    planName: string;
    ram: number;
    storage: number;
    cpu: number;
    status: 'active' | 'expiring' | 'expired' | 'suspended';
    expiryDate: Date | string;
    notes: string;
    domainId: string | null;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'vps', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. The spread below now uses the
  // validated (unknown-key-stripped) object instead of the raw input.
  const parsed = updateVpsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.vPS.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'VPS not found' };

    let domainId: string | null | undefined;
    if (validated.domainId !== undefined) {
      if (validated.domainId === null || validated.domainId === '') {
        domainId = null;
      } else {
        const dom = await prisma.domain.findFirst({
          where: {
            id: validated.domainId,
            companyId,
            clientId: existing.clientId,
          },
          select: { id: true },
        });
        if (!dom) {
          return { success: false as const, error: 'Domain not found or does not belong to this client' };
        }
        domainId = validated.domainId;
      }
    }

    const updated = await prisma.vPS.update({
      where: { id },
      data: {
        ...validated,
        domainId,
        expiryDate: validated.expiryDate ? new Date(validated.expiryDate) : undefined,
      },
    });
    await logActivity(session, {
      action: 'vps.update',
      entityType: 'vps',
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

export async function deleteVPS(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'vps', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.vPS.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'VPS not found' };
    await prisma.vPS.delete({ where: { id } });
    await logActivity(session, {
      action: 'vps.delete',
      entityType: 'vps',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Renews a VPS: extends expiryDate by one billing cycle, updates the
 * linked subscription endDate, and generates a renewal invoice.
 */
export async function renewVPS(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'vps', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const vps = await prisma.vPS.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!vps) return { success: false as const, error: 'VPS not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = Number(company?.taxRate ?? 0);
    const currency = vps.currency || company?.currency || 'USD';
    const price = toMoneyNumber(vps.price ?? 0);
    const billingCycle = vps.billingCycle ?? 'monthly';

    const currentExpiry = vps.expiryDate ?? new Date();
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
    if (vps.domainId) {
      const dom = await prisma.domain.findFirst({
        where: { id: vps.domainId },
        select: { name: true, tld: true },
      });
      if (dom) domainName = `${dom.name}${dom.tld}`;
    }
    const label = domainName
      ? `${vps.planName} - ${domainName}`
      : vps.name === vps.planName || vps.name === `${vps.planName} Hosting`
        ? vps.planName
        : `${vps.planName} - ${vps.name}`;

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.vPS.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (vps.subscriptionId) {
        await tx.subscription.update({
          where: { id: vps.subscriptionId },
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
              clientId: vps.clientId,
              companyId,
              subscriptionId: vps.subscriptionId,
              items: {
                create: {
                  description: `VPS Renewal - ${label}`,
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

      return { vps: updated, invoice };
    });

    await logActivity(session, {
      action: 'vps.renew',
      entityType: 'vps',
      entityId: id,
      entityLabel: label,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        vps: { ...result.vps, price: Number(result.vps.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
