'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createMobileAppSchema,
  firstIssueMessage,
  idPairSchema,
  updateMobileAppSchema,
  updateMobileAppStatusSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import type { Invoice, InvoiceItem, Payment, Subscription } from '@prisma/client';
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

function serializePayment(payment: Payment) {
  return {
    ...payment,
    amount: Number(payment.amount ?? 0),
  };
}

type SubscriptionWithInvoices = Subscription & {
  invoices: Array<Invoice & { payments: Payment[] }>;
};

function serializeSubscriptionWithInvoices(subscription: SubscriptionWithInvoices | null) {
  if (!subscription) return null;
  return {
    ...serializeSubscription(subscription),
    invoices: subscription.invoices.map((invoice) => ({
      ...serializeInvoiceTotals(invoice),
      payments: invoice.payments.map(serializePayment),
    })),
  };
}
import { createInvoiceInternal, createSubscriptionInternal } from '@/lib/billing/billing-create.server';

// ─── Types ────────────────────────────────────────────────────────────────────

type CreateMobileAppInput = {
  name: string;
  appType: 'android' | 'ios' | 'windows';
  framework?: 'flutter' | 'react_native' | 'kotlin' | 'swift' | 'java' | 'dart' | 'python' | 'nodejs' | 'native';
  description?: string;
  plan: 'basic' | 'pro' | 'enterprise';
  planName?: string;
  price: number;
  billingCycle: 'monthly' | 'yearly';
  autoRenew?: boolean;
  expiryDate?: Date | string;
  // Linked services
  domainId?: string;
  hostingId?: string;
  vpsId?: string;
  emailIds?: string[];
  // Required
  clientId: string;
  companyId: string;
  currency?: string;
  taxRate?: number;
};

type UpdateMobileAppInput = Partial<{
  name: string;
  appType: 'android' | 'ios' | 'windows';
  framework: 'flutter' | 'react_native' | 'kotlin' | 'swift' | 'java' | 'dart' | 'python' | 'nodejs' | 'native';
  description: string;
  status: 'development' | 'live' | 'suspended' | 'expired' | 'active';
  plan: 'basic' | 'pro' | 'enterprise';
  planName: string | null;
  price: number;
  billingCycle: 'monthly' | 'yearly';
  autoRenew: boolean;
  expiryDate: Date | string;
  domainId: string | null;
  hostingId: string;
  vpsId: string;
  emailIds: string[];
}>;

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllMobileApps(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.mobileApp.findMany({
      where: { companyId },
      include: {
        client: { select: { id: true, name: true, email: true } },
        subscription: true,
      },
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

export async function getMobileAppById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.mobileApp.findFirst({
      where: { id, companyId },
      include: {
        client: true,
        subscription: {
          include: {
            invoices: {
              orderBy: { issueDate: 'desc' },
              take: 5,
              include: { payments: true },
            },
          },
        },
      },
    });
    if (!data) return { success: false as const, error: 'Mobile app not found' };
    return {
      success: true as const,
      data: {
        ...data,
        price: Number(data.price ?? 0),
        subscription: serializeSubscriptionWithInvoices(data.subscription),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getMobileAppsByClient(clientId: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.mobileApp.findMany({
      where: { clientId, companyId },
      include: { subscription: true },
      orderBy: { createdAt: 'desc' },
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

export async function getMobileAppStats(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const [total, live, inDev, suspended, revenue] = await Promise.all([
      prisma.mobileApp.count({ where: { companyId } }),
      prisma.mobileApp.count({ where: { companyId, status: 'live' } }),
      prisma.mobileApp.count({ where: { companyId, status: 'development' } }),
      prisma.mobileApp.count({ where: { companyId, status: 'suspended' } }),
      prisma.payment.aggregate({
        where: {
          companyId,
          status: 'completed',
          invoice: {
            subscription: { serviceType: 'mobile_app' },
          },
        },
        _sum: { amount: true },
      }),
    ]);
    return {
      success: true as const,
      data: {
        total,
        live,
        inDevelopment: inDev,
        suspended,
        revenue: Number(revenue._sum.amount ?? 0),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/**
 * Creates a MobileApp record along with its Subscription and first Invoice,
 * in one transaction (same billing policy as createDomain). This makes the
 * create-app wizard toast "Subscription and invoice generated" true.
 *
 * The domain link is optional: an app may have no Domain row. When domainId
 * is provided it must belong to the same client and company. The soft links
 * domainId/hostingId/vpsId/emailIds are kept as-is; any provided hosting,
 * VPS or email id is validated to belong to the same client and company.
 */
export async function createMobileApp(input: CreateMobileAppInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write. The hand-written checks below are
  // replaced by the schema (appType / framework / plan enums, price >= 0,
  // billingCycle monthly | yearly, valid expiry date).
  const parsed = createMobileAppSchema.safeParse(input);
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

    const domainId =
      validated.domainId && validated.domainId.trim() !== '' ? validated.domainId.trim() : null;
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

    const hostingId =
      validated.hostingId && validated.hostingId.trim() !== '' ? validated.hostingId.trim() : null;
    if (hostingId) {
      const hosting = await prisma.hosting.findFirst({
        where: { id: hostingId, companyId: validated.companyId, clientId: validated.clientId },
        select: { id: true },
      });
      if (!hosting) {
        return { success: false as const, error: 'Hosting not found or does not belong to this client' };
      }
    }

    const vpsId = validated.vpsId && validated.vpsId.trim() !== '' ? validated.vpsId.trim() : null;
    if (vpsId) {
      const vps = await prisma.vPS.findFirst({
        where: { id: vpsId, companyId: validated.companyId, clientId: validated.clientId },
        select: { id: true },
      });
      if (!vps) {
        return { success: false as const, error: 'VPS not found or does not belong to this client' };
      }
    }

    const emailIds = (validated.emailIds ?? []).filter((emailId) => emailId.trim() !== '');
    for (const emailId of emailIds) {
      const email = await prisma.email.findFirst({
        where: { id: emailId, companyId: validated.companyId, clientId: validated.clientId },
        select: { id: true },
      });
      if (!email) {
        return { success: false as const, error: 'Email not found or does not belong to this client' };
      }
    }

    const displayName = linkedDomain
      ? `${validated.name.trim()} - ${linkedDomain.name}${linkedDomain.tld}`
      : validated.name.trim();
    const startDate = new Date();
    const endDate = validated.expiryDate
      ? new Date(validated.expiryDate)
      : computeEndDate(startDate, validated.billingCycle);
    const issueDate = new Date();
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    // Mobile app, subscription and first invoice are created in one
    // transaction: any failure rolls everything back, so a failed create
    // leaves no orphan app or subscription behind and can be retried safely.
    const result = await prisma.$transaction(async (tx) => {
      // 1. Create the MobileApp
      const app = await tx.mobileApp.create({
        data: {
          name: validated.name.trim(),
          appType: validated.appType,
          framework: validated.framework ?? 'native',
          description: validated.description,
          status: 'development',
          plan: validated.plan,
          planName: validated.planName?.trim() || null,
          price: validated.price,
          billingCycle: validated.billingCycle,
          autoRenew: validated.autoRenew ?? true,
          expiryDate: endDate,
          domainId,
          hostingId,
          vpsId,
          emailIds: JSON.stringify(emailIds),
          clientId: validated.clientId,
          companyId: validated.companyId,
        },
      });

      // 2. Create the Subscription
      const subRes = await createSubscriptionInternal(
        {
          serviceType: 'mobile_app',
          serviceId: app.id,
          serviceName: displayName,
          planName: validated.planName?.trim() || validated.plan,
          price: validated.price,
          currency,
          billingCycle: validated.billingCycle,
          startDate,
          endDate,
          autoRenew: validated.autoRenew ?? true,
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

      // Link subscription back to app and return the record that includes it
      const updatedApp = await tx.mobileApp.update({
        where: { id: app.id },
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
              description: `Mobile App: ${displayName}`,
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

      return { app: updatedApp, subscription, invoice: invRes.data };
    });

    await logActivity(session, {
      action: 'mobile_app.create',
      entityType: 'mobile_app',
      entityId: result.app.id,
      entityLabel: displayName,
    });
    return {
      success: true as const,
      data: {
        app: {
          ...result.app,
          price: Number(result.app.price ?? 0),
          subscription: serializeSubscription(result.app.subscription),
        },
        subscription: serializeSubscription(result.subscription),
        invoice: serializeInvoice(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateMobileApp(
  id: string,
  companyId: string,
  input: UpdateMobileAppInput,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. The destructured fields and
  // link checks below now use the validated (unknown-key-stripped) object.
  const parsed = updateMobileAppSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.mobileApp.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'App not found' };

    const { emailIds, expiryDate, domainId, ...rest } = validated;
    // An empty custom plan name clears it: display falls back to the tier.
    if (rest.planName !== undefined) {
      (rest as { planName?: string | null }).planName = rest.planName?.trim() || null;
    }

    // domainId is optional and editable: null/empty unlinks, a value must
    // belong to the same client and company.
    let domainPatch: { domainId?: string | null } = {};
    if (domainId !== undefined) {
      if (domainId === null || domainId.trim() === '') {
        domainPatch = { domainId: null };
      } else {
        const domain = await prisma.domain.findFirst({
          where: { id: domainId, companyId, clientId: existing.clientId },
          select: { id: true },
        });
        if (!domain) {
          return { success: false as const, error: 'Domain not found or does not belong to this client' };
        }
        domainPatch = { domainId };
      }
    }

    if (validated.hostingId) {
      const hosting = await prisma.hosting.findFirst({
        where: { id: validated.hostingId, companyId, clientId: existing.clientId },
        select: { id: true },
      });
      if (!hosting) {
        return { success: false as const, error: 'Hosting not found or does not belong to this client' };
      }
    }

    if (validated.vpsId) {
      const vps = await prisma.vPS.findFirst({
        where: { id: validated.vpsId, companyId, clientId: existing.clientId },
        select: { id: true },
      });
      if (!vps) {
        return { success: false as const, error: 'VPS not found or does not belong to this client' };
      }
    }

    for (const emailId of validated.emailIds ?? []) {
      const email = await prisma.email.findFirst({
        where: { id: emailId, companyId, clientId: existing.clientId },
        select: { id: true },
      });
      if (!email) {
        return { success: false as const, error: 'Email not found or does not belong to this client' };
      }
    }

    const updated = await prisma.mobileApp.update({
      where: { id },
      data: {
        ...rest,
        ...domainPatch,
        expiryDate: expiryDate ? new Date(expiryDate) : undefined,
        emailIds: emailIds !== undefined ? JSON.stringify(emailIds) : undefined,
      },
    });
    await logActivity(session, {
      action: 'mobile_app.update',
      entityType: 'mobile_app',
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

export async function deleteMobileApp(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.mobileApp.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'App not found' };
    await prisma.mobileApp.delete({ where: { id } });
    await logActivity(session, {
      action: 'mobile_app.delete',
      entityType: 'mobile_app',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateMobileAppStatus(
  id: string,
  companyId: string,
  status: 'development' | 'live' | 'suspended' | 'expired' | 'active',
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: the status must be one of the MobileApp enum values.
  const parsed = updateMobileAppStatusSchema.safeParse({ id, companyId, status });
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validatedStatus = parsed.data.status;
  try {
    const existing = await prisma.mobileApp.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'App not found' };

    const updated = await prisma.mobileApp.update({
      where: { id },
      data: {
        status: validatedStatus,
        ...(validatedStatus === 'suspended' ? {} : {}),
      },
    });

    // If suspended, also suspend the subscription
    if (validatedStatus === 'suspended' && existing.subscriptionId) {
      await prisma.subscription.update({
        where: { id: existing.subscriptionId },
        data: { status: 'suspended', autoRenew: false },
      });
    }

    await logActivity(session, {
      action: 'mobile_app.status',
      entityType: 'mobile_app',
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

/**
 * Renews a mobile app: extends expiryDate by one billing cycle, resets status
 * to active, updates subscription endDate, and generates a renewal invoice
 * (same pattern as renewHosting, totals via calcTotals with company VAT).
 * The MobileApp model has no currency column, so the company currency is used.
 */
export async function renewMobileApp(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'mobile_apps', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const app = await prisma.mobileApp.findFirst({
      where: { id, companyId },
      include: { subscription: true },
    });
    if (!app) return { success: false as const, error: 'Mobile app not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = Number(company?.taxRate ?? 0);
    const currency = company?.currency ?? 'USD';
    const price = Number(app.price ?? 0);
    const billingCycle = app.billingCycle ?? 'monthly';

    const currentExpiry = app.expiryDate ?? new Date();
    const newExpiry = computeEndDate(currentExpiry, billingCycle);
    let label = app.name;
    if (app.domainId) {
      const linked = await prisma.domain.findFirst({
        where: { id: app.domainId, companyId, clientId: app.clientId },
        select: { name: true, tld: true },
      });
      if (linked) label = `${app.name} - ${linked.name}${linked.tld}`;
    }
    const totals = calcTotals([
      {
        price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.mobileApp.update({
        where: { id },
        data: { expiryDate: newExpiry, status: 'active' },
      });

      if (app.subscriptionId) {
        await tx.subscription.update({
          where: { id: app.subscriptionId },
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
              clientId: app.clientId,
              companyId,
              subscriptionId: app.subscriptionId,
              items: {
                create: {
                  description: `Mobile App Renewal - ${label}`,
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

      return { app: updated, invoice };
    });

    await logActivity(session, {
      action: 'mobile_app.renew',
      entityType: 'mobile_app',
      entityId: id,
      entityLabel: label,
      details: { invoiceNumber: result.invoice.number },
    });
    return {
      success: true as const,
      data: {
        app: { ...result.app, price: Number(result.app.price ?? 0) },
        invoice: serializeInvoiceTotals(result.invoice),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
