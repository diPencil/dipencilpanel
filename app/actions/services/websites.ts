'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createWebsiteSchema,
  firstIssueMessage,
  idPairSchema,
  updateWebsiteSchema,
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
import { createInvoiceInternal, createSubscriptionInternal } from '@/lib/billing/billing-create.server';

type CreateWebsiteInput = {
  name: string;
  domain: string;
  type: 'wordpress' | 'node' | 'php' | 'html';
  storage?: number;
  bandwidth?: number;
  linkedDomain?: string;
  /** Optional linked Domain row id. When set it must belong to the same client and company. */
  domainId?: string | null;
  clientId: string;
  companyId: string;
  planName: string;
  planPrice: number;
  billingCycle: 'monthly' | 'yearly' | 'onetime';
  currency?: string;
  taxRate?: number;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllWebsites(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'websites', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.website.findMany({
      where: { companyId },
      include: { client: { select: { id: true, name: true } }, subscription: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((row) => ({
      ...row,
      planPrice: Number(row.planPrice ?? 0),
      subscription: serializeSubscription(row.subscription),
    }));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getWebsiteById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'websites', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.website.findFirst({
      where: { id, companyId },
      include: { client: true, subscription: true },
    });
    if (!data) return { success: false as const, error: 'Website not found' };
    return {
      success: true as const,
      data: {
        ...data,
        planPrice: Number(data.planPrice ?? 0),
        subscription: serializeSubscription(data.subscription),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/**
 * Creates a Website record along with its Subscription and first Invoice,
 * in one transaction (same billing policy as createDomain).
 *
 * The domain link is optional: a website may have no Domain row. When
 * domainId is provided it must belong to the same client and company, and
 * the Website `domain` string is set from that Domain row (name + tld).
 * When no domain is linked, the caller-provided `domain` value is kept
 * as-is. `linkedDomain` holds the linked domain NAME (not its id): the id
 * lives in `domainId`, and storing an id in a display string field would
 * corrupt it. It stays in sync with domainId while a domain is linked.
 */
export async function createWebsite(input: CreateWebsiteInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'websites', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write. The hand-written checks below are
  // replaced by the schema, including its refine: a domain string or a
  // linked domain is required, billingCycle is monthly | yearly | onetime.
  const parsed = createWebsiteSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const domainId =
      validated.domainId && validated.domainId.trim() !== '' ? validated.domainId.trim() : null;

    const client = await prisma.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    const company = await prisma.company.findUnique({ where: { id: validated.companyId } });
    const currency = validated.currency ?? company?.currency ?? 'USD';
    const taxRate = Number(company?.taxRate ?? 0);

    let linkedDomain: { id: string; name: string; tld: string } | null = null;
    if (domainId) {
      linkedDomain = await prisma.domain.findFirst({
        where: { id: domainId, companyId: validated.companyId, clientId: validated.clientId },
        select: { id: true, name: true, tld: true },
      });
      if (!linkedDomain) {
        return { success: false as const, error: 'Domain not found or does not belong to this client' };
      }
    }

    const fullDomainName = linkedDomain
      ? `${linkedDomain.name}${linkedDomain.tld}`
      : validated.domain!.trim();
    const displayName = linkedDomain
      ? `${validated.name.trim()} - ${fullDomainName}`
      : validated.name.trim();
    const startDate = new Date();
    const renewalDate =
      validated.billingCycle === 'onetime'
        ? null
        : computeEndDate(startDate, validated.billingCycle);
    const subscriptionEndDate =
      validated.billingCycle === 'onetime' ? startDate : computeEndDate(startDate, validated.billingCycle);
    const issueDate = new Date();
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    // Website, subscription and first invoice are created in one transaction:
    // any failure rolls everything back, so a failed create leaves no orphan
    // website or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the Website
      const website = await tx.website.create({
        data: {
          name: validated.name.trim(),
          domain: fullDomainName,
          type: validated.type,
          storage: validated.storage ?? 0,
          bandwidth: validated.bandwidth ?? 0,
          linkedDomain: linkedDomain ? fullDomainName : validated.linkedDomain,
          planName: validated.planName,
          planPrice: validated.planPrice,
          billingCycle: validated.billingCycle,
          renewalDate,
          domainId,
          clientId: validated.clientId,
          companyId: validated.companyId,
        },
      });

      // 2. Create the Subscription
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'website',
          serviceId: website.id,
          serviceName: displayName,
          planName: validated.planName,
          price: validated.planPrice,
          currency,
          billingCycle: validated.billingCycle,
          startDate,
          endDate: subscriptionEndDate,
          autoRenew: validated.billingCycle !== 'onetime',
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

      // Link subscription back to website and return the record that includes it
      const updatedWebsite = await tx.website.update({
        where: { id: website.id },
        data: { subscriptionId: subscription.id },
        include: { subscription: true },
      });

      // 3. Create the first Invoice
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
              description: `Website: ${displayName}`,
              quantity: 1,
              price: validated.planPrice,
              vat: taxRate,
            },
          ],
        },
        tx,
      );
      if (!invRes.success) {
        throw new Error(`Failed to create invoice: ${invRes.error}`);
      }

      return { website: updatedWebsite, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'website.create',
      entityType: 'website',
      entityId: result.website.id,
      entityLabel: displayName,
    });
    return {
      success: true as const,
      data: {
        website: {
          ...result.website,
          planPrice: Number(result.website.planPrice ?? 0),
          subscription: serializeSubscription(result.website.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateWebsite(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    domain: string;
    type: 'wordpress' | 'node' | 'php' | 'html';
    storage: number;
    bandwidth: number;
    status: 'active' | 'inactive' | 'suspended';
    linkedDomain: string;
    planName: string;
    planPrice: number;
    billingCycle: 'monthly' | 'yearly' | 'onetime';
    renewalDate: Date | string | null;
    domainId: string | null;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'websites', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. The destructured fields below
  // now come from the validated (unknown-key-stripped) object.
  const parsed = updateWebsiteSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.website.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Website not found' };

    const { renewalDate: rdIn, domainId, domain, linkedDomain, ...rest } = validated;
    let nextRenewal: Date | null | undefined;
    if (rdIn !== undefined) {
      nextRenewal = rdIn === null ? null : new Date(rdIn);
    } else if (validated.billingCycle === 'onetime') {
      nextRenewal = null;
    }

    // The domain link is optional and editable: linking a domain syncs the
    // `domain` and `linkedDomain` strings from that Domain row; unlinking
    // clears domainId and linkedDomain but keeps the `domain` string as-is.
    let domainPatch: { domainId?: string | null; domain?: string; linkedDomain?: string | null } =
      {};
    if (domainId !== undefined) {
      if (domainId === null || domainId.trim() === '') {
        domainPatch = { domainId: null, linkedDomain: null };
      } else {
        const linked = await prisma.domain.findFirst({
          where: { id: domainId, companyId, clientId: existing.clientId },
          select: { id: true, name: true, tld: true },
        });
        if (!linked) {
          return { success: false as const, error: 'Domain not found or does not belong to this client' };
        }
        const fullName = `${linked.name}${linked.tld}`;
        domainPatch = { domainId: linked.id, domain: fullName, linkedDomain: fullName };
      }
    } else {
      if (domain !== undefined) domainPatch.domain = domain;
      if (linkedDomain !== undefined) domainPatch.linkedDomain = linkedDomain;
    }

    const updated = await prisma.website.update({
      where: { id },
      data: {
        ...rest,
        ...domainPatch,
        ...(nextRenewal !== undefined ? { renewalDate: nextRenewal } : {}),
      },
    });
    await logActivity(session, {
      action: 'website.update',
      entityType: 'website',
      entityId: id,
      entityLabel: updated.name,
    });
    return {
      success: true as const,
      data: { ...updated, planPrice: Number(updated.planPrice ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Renews a website: extends renewalDate by one billing cycle, resets status
 * to active, updates subscription endDate, and generates a renewal invoice
 * (same pattern as renewHosting, totals via calcTotals with company VAT).
 * The Website model has no currency column, so the company currency is used.
 */
export async function renewWebsite(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'websites', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const website = await prisma.website.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!website) return { success: false as const, error: 'Website not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = Number(company?.taxRate ?? 0);
    const currency = company?.currency ?? 'USD';
    const price = Number(website.planPrice ?? 0);
    const billingCycle = website.billingCycle ?? 'monthly';

    const currentExpiry = website.renewalDate ?? new Date();
    const newExpiry = computeEndDate(currentExpiry, billingCycle);
    const label = website.domain || website.name;
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.website.update({
        where: { id },
        data: { renewalDate: newExpiry, status: 'active' },
      });

      if (website.subscriptionId) {
        await tx.subscription.update({
          where: { id: website.subscriptionId },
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
              clientId: website.clientId,
              companyId,
              subscriptionId: website.subscriptionId,
              items: {
                create: {
                  description: `Website Renewal - ${label}`,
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

      return { website: updated, invoice };
    });

    await logActivity(session, {
      action: 'website.renew',
      entityType: 'website',
      entityId: id,
      entityLabel: label,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        website: { ...result.website, planPrice: Number(result.website.planPrice ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteWebsite(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'websites', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.website.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Website not found' };
    await prisma.website.delete({ where: { id } });
    await logActivity(session, {
      action: 'website.delete',
      entityType: 'website',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
