'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import { invoiceModuleForKind, viewableInvoiceKinds } from '@/lib/billing/invoice-kind';
import { logActivity } from '@/lib/audit/activity-log.server';
import {
  firstIssueMessage,
  idPairSchema,
  idSchema,
  markInvoiceAsPaidSchema,
  updateInvoiceSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import type { Invoice, InvoiceItem, InvoicePaymentStatus, InvoiceStatus, Payment, Prisma, Subscription } from '@prisma/client';
import { createWithFreshInvoiceNumber, calcTotals, type InvoiceNumberKind } from '@/lib/billing/billing-utils';
import { roundMoney, toMoneyNumber } from '@/lib/billing/money';
import { generateInvoicePdfBuffer } from '@/lib/billing/invoice-pdf.server';
import {
  createInvoiceInternal,
  ensureDipencilInternalClient,
  generateInvoiceFromSubscriptionInternal,
  type CreateInvoiceInput,
} from '@/lib/billing/billing-create.server';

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

function serializePayment<T extends Payment>(payment: T): Omit<T, 'amount'> & { amount: number } {
  const { amount, method, ...rest } = payment;
  return {
    ...rest,
    amount: Number(amount ?? 0),
    // Legacy 'bank' rows (recorded by the old dialog value) read back as
    // the canonical 'bank_transfer', matching Payment.method in types.ts.
    method: method === 'bank' ? 'bank_transfer' : method,
  };
}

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


export async function getOrCreateDipencilInternalClient(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'pencil_invoices', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedCompanyId = idSchema.safeParse(companyId);
  if (!parsedCompanyId.success) {
    return { success: false as const, error: firstIssueMessage(parsedCompanyId.error) };
  }
  try {
    const client = await ensureDipencilInternalClient(companyId);
    return {
      success: true as const,
      data: {
        id: client.id,
        name: client.name,
        email: client.email,
        phone: client.phone ?? '',
        address: client.address ?? '',
        companyName: client.companyName ?? '',
        companyId: client.companyId,
        createdAt: client.createdAt.toISOString(),
        isDipencilInternal: true as const,
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllInvoices(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const kinds = await viewableInvoiceKinds(session);
  if (kinds.length === 0) {
    return { success: false as const, error: 'Forbidden' };
  }
  const kindFilter = kinds.length === 1 ? kinds[0] : null;
  try {
    // NOTE: intentionally not marking overdue invoices here to avoid write-on-read.
    // Overdue marking should be performed via an explicit admin/cron action.
    const data = await prisma.invoice.findMany({
      where: { companyId, ...(kindFilter ? { invoiceKind: kindFilter } : {}) },
      include: {
        client: { select: { id: true, name: true } },
        items: true,
        payments: true,
        subscription: { select: { id: true, serviceType: true, serviceName: true } },
      },
      orderBy: { issueDate: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      success: true as const,
      data: data.map((invoice) => ({
        ...serializeInvoiceTotals(invoice),
        items: invoice.items.map(serializeInvoiceItem),
        payments: invoice.payments.map(serializePayment),
      })),
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getInvoiceById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  try {
    const data = await prisma.invoice.findFirst({
      where: { id, companyId },
      include: {
        client: true,
        items: true,
        payments: true,
        subscription: true,
      },
    });
    if (!data) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(data.invoiceKind), 'view');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }
    return {
      success: true as const,
      data: {
        ...serializeInvoiceTotals(data),
        items: data.items.map(serializeInvoiceItem),
        payments: data.payments.map(serializePayment),
        subscription: data.subscription ? serializeSubscription(data.subscription) : null,
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getInvoicesByClient(clientId: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const kinds = await viewableInvoiceKinds(session);
  if (kinds.length === 0) {
    return { success: false as const, error: 'Forbidden' };
  }
  const kindFilter = kinds.length === 1 ? kinds[0] : null;
  try {
    const data = await prisma.invoice.findMany({
      where: { clientId, companyId, ...(kindFilter ? { invoiceKind: kindFilter } : {}) },
      include: { items: true, payments: true },
      orderBy: { issueDate: 'desc' },
    });
    return {
      success: true as const,
      data: data.map((invoice) => ({
        ...serializeInvoiceTotals(invoice),
        items: invoice.items.map(serializeInvoiceItem),
        payments: invoice.payments.map(serializePayment),
      })),
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getOverdueInvoices(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const kinds = await viewableInvoiceKinds(session);
  if (kinds.length === 0) {
    return { success: false as const, error: 'Forbidden' };
  }
  const kindFilter = kinds.length === 1 ? kinds[0] : null;
  try {
    // NOTE: do not auto-mark overdue invoices here; this function only reads overdue invoices.
    const data = await prisma.invoice.findMany({
      where: { companyId, status: 'overdue', ...(kindFilter ? { invoiceKind: kindFilter } : {}) },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { dueDate: 'asc' },
    });
    return { success: true as const, data: data.map((invoice) => serializeInvoiceTotals(invoice)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createInvoice(input: CreateInvoiceInput, tx?: Prisma.TransactionClient) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, invoiceModuleForKind(input.invoiceKind), 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const result = await createInvoiceInternal(input, tx);
  if (result.success) {
    await logActivity(session, {
      action: 'invoice.create',
      entityType: 'invoice',
      entityId: result.data.id,
      entityLabel: result.data.number,
      details: { kind: input.invoiceKind ?? 'client' },
    });
  }
  return result;
}

export async function updateInvoice(
  id: string,
  companyId: string,
  /** Client may send full `Invoice` fields; only Prisma-safe keys are applied. */
  input: Record<string, unknown>,
) {
  const session = await requireTenantAccess(companyId);
  // B2: validate the known keys before any write. Unknown keys (number,
  // serviceType, totals, timestamps) are stripped by the schema, exactly
  // as the allow-list below used to ignore them.
  const parsed = updateInvoiceSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.invoice.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(existing.invoiceKind), 'edit');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }

    if (validated.clientId != null && validated.clientId.trim() !== '') {
      const client = await prisma.client.findFirst({
        where: { id: validated.clientId, companyId },
        select: { id: true },
      });
      if (!client) return { success: false as const, error: 'Client not found' };
    }

    if (validated.subscriptionId !== undefined && validated.subscriptionId !== null && validated.subscriptionId !== '') {
      const subscription = await prisma.subscription.findFirst({
        where: { id: validated.subscriptionId, companyId },
        select: { id: true, clientId: true },
      });
      const effectiveClientId =
        validated.clientId != null && validated.clientId.trim() !== ''
          ? validated.clientId
          : existing.clientId;
      if (!subscription || subscription.clientId !== effectiveClientId) {
        return { success: false as const, error: 'Subscription not found or does not belong to this client' };
      }
    }

    let normalizedItems:
      | Array<{ description: string; quantity: number; price: number; discount: number; vat: number }>
      | null = null;
    let totalsPatch: Partial<{
      subtotal: number;
      discountAmount: number;
      vatAmount: number;
      total: number;
    }> = {};

    // Items are already validated (description present, quantity >= 1,
    // price >= 0, discount / VAT 0-100); an empty array means
    // "leave items unchanged", as before.
    const rawItems = validated.items;
    if (rawItems && rawItems.length > 0) {
      normalizedItems = rawItems.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        price: item.price,
        discount: item.discount ?? 0,
        vat: item.vat ?? 0,
      }));
      totalsPatch = calcTotals(normalizedItems);
    }

    // Never spread arbitrary client fields (e.g. serviceType / serviceId from subscription UI)
    // - Prisma Invoice has no such columns and would reject the update.
    const data: {
      clientId?: string;
      currency?: string;
      status?: InvoiceStatus;
      paymentStatus?: InvoicePaymentStatus;
      notes?: string | null;
      issueDate?: Date;
      dueDate?: Date;
      nextBillingDate?: Date | null;
      subscriptionId?: string | null;
      subtotal?: number;
      discountAmount?: number;
      vatAmount?: number;
      total?: number;
      counterpartyName?: string | null;
      counterpartyAddress?: string | null;
    } = { ...totalsPatch };

    if (validated.clientId != null && validated.clientId.trim() !== '') {
      data.clientId = validated.clientId;
    }
    if (validated.counterpartyName !== undefined) {
      data.counterpartyName = validated.counterpartyName ? validated.counterpartyName.trim() : null;
    }
    if (validated.counterpartyAddress !== undefined) {
      data.counterpartyAddress = validated.counterpartyAddress ? validated.counterpartyAddress.trim() : null;
    }
    if (validated.currency !== undefined) data.currency = validated.currency;
    if (validated.status !== undefined) data.status = validated.status;
    if (validated.paymentStatus !== undefined) data.paymentStatus = validated.paymentStatus;
    if (validated.notes !== undefined) {
      data.notes = validated.notes ? validated.notes : null;
    }

    if (validated.issueDate) data.issueDate = new Date(validated.issueDate);
    if (validated.dueDate) data.dueDate = new Date(validated.dueDate);
    if ('nextBillingDate' in validated) {
      data.nextBillingDate = validated.nextBillingDate
        ? new Date(validated.nextBillingDate)
        : null;
    }

    if (validated.subscriptionId !== undefined) {
      data.subscriptionId =
        validated.subscriptionId === null || validated.subscriptionId === ''
          ? null
          : validated.subscriptionId;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (normalizedItems) {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceItem.createMany({
          data: normalizedItems.map((item) => ({ ...item, invoiceId: id })),
        });
      }

      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data,
        include: {
          items: true,
          subscription: { select: { id: true, serviceType: true, serviceName: true } },
        },
      });

      // If this invoice belongs to a subscription and items were edited,
      // sync subscription recurring price with invoice net subtotal (before VAT).
      if (normalizedItems && updatedInvoice.subscriptionId) {
        const recurringPrice = Math.max(
          0,
          toMoneyNumber(updatedInvoice.subtotal ?? 0) - toMoneyNumber(updatedInvoice.discountAmount ?? 0),
        );
        await tx.subscription.updateMany({
          where: { id: updatedInvoice.subscriptionId, companyId },
          data: { price: recurringPrice },
        });
      }

      return updatedInvoice;
    });
    await logActivity(session, {
      action: 'invoice.update',
      entityType: 'invoice',
      entityId: updated.id,
      entityLabel: existing.number,
      details: { kind: existing.invoiceKind ?? 'client' },
    });
    return {
      success: true as const,
      data: { ...serializeInvoiceTotals(updated), items: updated.items.map(serializeInvoiceItem) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteInvoice(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.invoice.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(existing.invoiceKind), 'delete');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }
    await prisma.invoice.delete({ where: { id } });
    await logActivity(session, {
      action: 'invoice.delete',
      entityType: 'invoice',
      entityId: id,
      entityLabel: existing.number,
      details: { kind: existing.invoiceKind ?? 'client' },
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Marks an invoice as paid and records a Payment in a single transaction.
 */
export async function markInvoiceAsPaid(
  id: string,
  companyId: string,
  method: string,
  notes?: string,
) {
  const session = await requireTenantAccess(companyId);
  // B2: validate the payment method and notes before any write. Legacy
  // dialog value 'bank' means bank_transfer; normalize it first.
  const parsed = markInvoiceAsPaidSchema.safeParse({
    id,
    companyId,
    method: method === 'bank' ? 'bank_transfer' : method,
    notes,
  });
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id, companyId },
      include: { client: true },
    });
    if (!invoice) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(invoice.invoiceKind), 'edit');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }
    if (invoice.paymentStatus === 'paid') {
      return { success: false as const, error: 'Invoice is already paid' };
    }

    const result = await prisma.$transaction(async (tx) => {
      const alreadyPaid = await tx.payment.aggregate({
        where: { invoiceId: id, companyId, status: 'completed' },
        _sum: { amount: true },
      });
      const paidBefore = roundMoney(alreadyPaid._sum.amount ?? 0);
      const remaining = roundMoney(toMoneyNumber(invoice.total) - paidBefore);
      if (remaining <= 0) {
        throw new Error('Invoice is already paid');
      }

      const updated = await tx.invoice.update({
        where: { id },
        data: { status: 'paid', paymentStatus: 'paid' },
      });

      const payment = await tx.payment.create({
        data: {
          amount: remaining,
          method: validated.method,
          currency: invoice.currency,
          date: new Date(),
          notes: validated.notes,
          status: 'completed',
          invoiceId: id,
          clientId: invoice.clientId,
          companyId,
        },
      });

      return { invoice: updated, payment };
    });

    await logActivity(session, {
      action: 'invoice.mark_paid',
      entityType: 'invoice',
      entityId: result.invoice.id,
      entityLabel: invoice.number,
      details: {
        method: validated.method,
        amount: Number(result.payment.amount),
        currency: invoice.currency,
      },
    });
    return {
      success: true as const,
      data: { invoice: serializeInvoiceTotals(result.invoice), payment: serializePayment(result.payment) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Duplicates an invoice as a new pending invoice.
 */
export async function duplicateInvoice(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const original = await prisma.invoice.findFirst({
      where: { id, companyId },
      include: { items: true },
    });
    if (!original) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(original.invoiceKind), 'create');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }

    const numberKind: InvoiceNumberKind =
      original.invoiceKind === 'dipencil' ? 'dipencil' : 'client';
    const now = new Date();

    // B9: retry with a fresh number on a (companyId, number) collision.
    const data = await createWithFreshInvoiceNumber(companyId, numberKind, (number) =>
      prisma.invoice.create({
        data: {
          number,
          issueDate: now,
          dueDate: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          status: 'pending',
          paymentStatus: 'unpaid',
          currency: original.currency,
          notes: original.notes,
          subtotal: original.subtotal,
          discountAmount: original.discountAmount,
          vatAmount: original.vatAmount,
          total: original.total,
          clientId: original.clientId,
          companyId,
          subscriptionId: original.subscriptionId,
          invoiceKind: original.invoiceKind ?? 'client',
          counterpartyName: original.counterpartyName,
          counterpartyAddress: original.counterpartyAddress,
          items: {
            create: original.items.map((item) => ({
              description: item.description,
              quantity: item.quantity,
              price: item.price,
              discount: item.discount,
              vat: item.vat,
            })),
          },
        },
        include: { items: true },
      }),
    );
    await logActivity(session, {
      action: 'invoice.duplicate',
      entityType: 'invoice',
      entityId: data.id,
      entityLabel: data.number,
      details: { sourceNumber: original.number, kind: original.invoiceKind ?? 'client' },
    });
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
export async function generateInvoiceFromSubscription(
  subscriptionId: string,
  companyId: string,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  return generateInvoiceFromSubscriptionInternal(subscriptionId, companyId);
}

/**
 * Real text-PDF download for the dashboard (invoice audit 2026-11-27).
 *
 * The Download buttons used to screenshot the page with html2canvas, so the
 * PDF was a JPEG image: text could not be selected or copied. This action
 * returns the same server text PDF the invoice email attaches
 * (generateInvoicePdfBuffer), base64-encoded so it can cross the action
 * boundary. Callers fall back to the screenshot export when this fails.
 */
export async function downloadInvoicePdf(invoiceId: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const parsed = idPairSchema.safeParse({ id: invoiceId, companyId });
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId },
      select: { invoiceKind: true },
    });
    if (!invoice) return { success: false as const, error: 'Invoice not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(invoice.invoiceKind), 'view');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }
    const pdfBuffer = await generateInvoicePdfBuffer(invoiceId, companyId);
    return { success: true as const, data: pdfBuffer.toString('base64') };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
