'use server';

import { z } from 'zod';
import {
  currencySchema,
  dateInputSchema,
  firstIssueMessage,
  paymentMethodSchema,
} from '@/lib/actions/validation';
import { prisma } from '@/lib/db/prisma';
import type { Invoice, InvoiceItem, Payment } from '@prisma/client';
import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import { invoiceModuleForKind, viewableInvoiceKinds } from '@/lib/billing/invoice-kind';
import { logActivity } from '@/lib/audit/activity-log.server';
import { roundMoney, toMoneyNumber } from '@/lib/billing/money';
import { convertCurrencyWithRates, parseExchangeRates } from '@/lib/billing/currency-utils';

type CreatePaymentInput = {
  amount: number;
  method: string;
  currency?: string;
  date?: Date | string;
  notes?: string;
  invoiceId: string;
  clientId: string;
  companyId: string;
};

const createPaymentSchema = z.object({
  amount: z.number().finite().positive('Amount must be greater than zero').max(1_000_000_000),
  // B2: method is limited to the settled canonical set (card, cash,
  // bank_transfer, paypal). The legacy dialog value 'bank' is normalized
  // to 'bank_transfer' in createPayment before this schema runs.
  method: paymentMethodSchema,
  // B2: the payment currency must be one of the panel's 7 currencies.
  currency: currencySchema.optional(),
  date: dateInputSchema.optional(),
  notes: z.string().trim().max(2000).optional(),
  invoiceId: z.string().min(1).max(64),
  clientId: z.string().min(1).max(64),
  companyId: z.string().min(1).max(64),
});

const idSchema = z.string().min(1).max(64);

// ─── Decimal serialization ────────────────────────────────────────────────────
// Prisma returns money as Decimal objects after the money_to_decimal
// migration, and Next.js flight serialization rejects Decimal values
// passed to Client Components. Convert every Decimal to a plain number
// here, on the server, before any row crosses the action boundary.
// The client types in lib/core/types.ts expect plain numbers. The
// serializers follow the same destructure pattern as
// withoutMailPasswords in app/actions/auth/company.ts.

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

export async function getAllPayments(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const kinds = await viewableInvoiceKinds(session);
  if (kinds.length === 0) {
    return { success: false as const, error: 'Forbidden' };
  }
  const kindFilter = kinds.length === 1 ? kinds[0] : null;
  try {
    const data = await prisma.payment.findMany({
      where: { companyId, ...(kindFilter ? { invoice: { invoiceKind: kindFilter } } : {}) },
      include: {
        client: { select: { id: true, name: true } },
        invoice: { select: { id: true, number: true, total: true } },
      },
      orderBy: { date: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      success: true as const,
      data: data.map((payment) => ({
        ...serializePayment(payment),
        invoice: payment.invoice
          ? { ...payment.invoice, total: Number(payment.invoice.total ?? 0) }
          : payment.invoice,
      })),
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getPaymentById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  try {
    const data = await prisma.payment.findFirst({
      where: { id, companyId },
      include: { client: true, invoice: { include: { items: true } } },
    });
    if (!data) return { success: false as const, error: 'Payment not found' };
    const permission = await requirePermission(session, invoiceModuleForKind(data.invoice.invoiceKind), 'view');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }
    return {
      success: true as const,
      data: {
        ...serializePayment(data),
        invoice: {
          ...serializeInvoiceTotals(data.invoice),
          items: data.invoice.items.map(serializeInvoiceItem),
        },
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getPaymentsByClient(clientId: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const kinds = await viewableInvoiceKinds(session);
  if (kinds.length === 0) {
    return { success: false as const, error: 'Forbidden' };
  }
  const kindFilter = kinds.length === 1 ? kinds[0] : null;
  try {
    const data = await prisma.payment.findMany({
      where: { clientId, companyId, ...(kindFilter ? { invoice: { invoiceKind: kindFilter } } : {}) },
      include: { invoice: { select: { id: true, number: true } } },
      orderBy: { date: 'desc' },
    });
    return { success: true as const, data: data.map((payment) => serializePayment(payment)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getPaymentsByInvoice(invoiceId: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId },
      select: { invoiceKind: true },
    });
    if (invoice) {
      const permission = await requirePermission(session, invoiceModuleForKind(invoice.invoiceKind), 'view');
      if (!permission.ok) {
        return { success: false as const, error: 'Forbidden' };
      }
    }
    const data = await prisma.payment.findMany({
      where: { invoiceId, companyId },
      orderBy: { date: 'desc' },
    });
    return { success: true as const, data: data.map((payment) => serializePayment(payment)) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createPayment(input: CreatePaymentInput) {
  const session = await requireTenantAccess(input.companyId);

  // Legacy dialog value 'bank' means bank_transfer; normalize it before
  // validation so only canonical methods are ever stored.
  const normalizedInput = {
    ...input,
    method: input.method === 'bank' ? 'bank_transfer' : input.method,
  };
  const parsed = createPaymentSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    return {
      success: false as const,
      error: firstIssueMessage(parsed.error),
    };
  }

  const { amount, method, currency, date, notes, invoiceId, clientId, companyId } = parsed.data;
  const roundedAmount = roundMoney(amount);

  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId },
    });
    if (!invoice) return { success: false as const, error: 'Invoice not found' };

    if (invoice.clientId !== clientId) {
      return { success: false as const, error: 'Payment client does not match the invoice' };
    }

    const permission = await requirePermission(session, invoiceModuleForKind(invoice.invoiceKind), 'create');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }

    const client = await prisma.client.findFirst({
      where: { id: clientId, companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const baseCurrency = company?.currency ?? invoice.currency ?? 'USD';
    const rates = parseExchangeRates(company?.exchangeRates ?? null);
    // The entered amount is in the payment currency (or the company base
    // currency when none was given). Amounts in different currencies must
    // never be compared raw, so the payment is converted to the invoice
    // currency before the overpayment check and stored in the invoice
    // currency: the Payment model has no FX-rate field, and storing in the
    // invoice currency keeps every later paid-sum in one currency.
    const inputCurrency = currency ?? baseCurrency;
    const convertedAmount = convertCurrencyWithRates(
      roundedAmount,
      inputCurrency,
      invoice.currency,
      baseCurrency,
      rates,
    );
    if (convertedAmount === null) {
      return {
        success: false as const,
        error: `Cannot record this payment: no exchange rate from ${inputCurrency} to ${invoice.currency} is configured. Set it in Settings, Currency and Rates, then try again.`,
      };
    }
    const amountInInvoiceCurrency = roundMoney(convertedAmount);

    const result = await prisma.$transaction(async (tx) => {
      // Sum of completed payments, each converted to the invoice currency.
      // A legacy payment stored in another currency is converted too; when
      // a needed rate is missing the payment is rejected rather than
      // compared against unconverted amounts.
      const sumCompletedPaid = async (): Promise<number> => {
        const rows = await tx.payment.findMany({
          where: { invoiceId, companyId, status: 'completed' },
          select: { amount: true, currency: true },
        });
        let paid = 0;
        for (const row of rows) {
          const converted = convertCurrencyWithRates(row.amount, row.currency, invoice.currency, baseCurrency, rates);
          if (converted === null) {
            throw new Error(
              `Cannot value an existing ${row.currency} payment on this invoice: no exchange rate to ${invoice.currency} is configured.`,
            );
          }
          paid += converted;
        }
        return roundMoney(paid);
      };

      const paidBefore = await sumCompletedPaid();
      const remaining = roundMoney(toMoneyNumber(invoice.total) - paidBefore);

      // A payment can never take the invoice past its total (Article III.6).
      if (amountInInvoiceCurrency > remaining + 0.005) {
        throw new Error(
          `Payment exceeds the remaining balance of ${remaining.toFixed(2)} ${invoice.currency}`,
        );
      }

      const payment = await tx.payment.create({
        data: {
          amount: amountInInvoiceCurrency,
          method,
          currency: invoice.currency,
          date: date ? new Date(date) : new Date(),
          notes,
          status: 'completed',
          invoiceId,
          clientId,
          companyId,
        },
      });

      const paid = await sumCompletedPaid();
      const paymentStatus =
        paid <= 0 ? 'unpaid' : paid + 0.005 >= roundMoney(invoice.total) ? 'paid' : 'partial';

      await tx.invoice.update({
        where: { id: invoiceId, companyId },
        data: {
          paymentStatus,
          ...(paymentStatus === 'paid' ? { status: 'paid' } : {}),
        },
      });

      return payment;
    });

    await logActivity(session, {
      action: 'payment.create',
      entityType: 'payment',
      entityId: result.id,
      entityLabel: invoice.number,
      details: { amount: amountInInvoiceCurrency, currency: invoice.currency, method },
    });
    return { success: true as const, data: serializePayment(result) };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function deletePayment(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);

  const parsedId = idSchema.safeParse(id);
  const parsedCompany = idSchema.safeParse(companyId);
  if (!parsedId.success || !parsedCompany.success) {
    return { success: false as const, error: 'Invalid payment reference' };
  }

  try {
    const existing = await prisma.payment.findFirst({
      where: { id: parsedId.data, companyId: parsedCompany.data },
    });
    if (!existing) return { success: false as const, error: 'Payment not found' };

    const invoiceKindRow = await prisma.invoice.findFirst({
      where: { id: existing.invoiceId, companyId: parsedCompany.data },
      select: { invoiceKind: true },
    });
    const permission = await requirePermission(session, invoiceModuleForKind(invoiceKindRow?.invoiceKind), 'delete');
    if (!permission.ok) {
      return { success: false as const, error: 'Forbidden' };
    }

    const company = await prisma.company.findUnique({
      where: { id: parsedCompany.data },
      select: { currency: true, exchangeRates: true },
    });
    const baseCurrency = company?.currency ?? 'USD';
    const rates = parseExchangeRates(company?.exchangeRates ?? null);

    await prisma.$transaction(async (tx) => {
      await tx.payment.delete({
        where: { id: parsedId.data, companyId: parsedCompany.data },
      });

      // Recompute the invoice status from the payments that remain (Article III.6).
      // Remaining payments are converted to the invoice currency first, so
      // a payment stored in another currency cannot misstate the status.
      const invoice = await tx.invoice.findFirst({
        where: { id: existing.invoiceId, companyId: parsedCompany.data },
        select: { id: true, total: true, currency: true },
      });
      if (!invoice) return;

      const rows = await tx.payment.findMany({
        where: { invoiceId: invoice.id, companyId: parsedCompany.data, status: 'completed' },
        select: { amount: true, currency: true },
      });
      let paid = 0;
      for (const row of rows) {
        const converted = convertCurrencyWithRates(row.amount, row.currency, invoice.currency, baseCurrency, rates);
        if (converted === null) {
          throw new Error(
            `Cannot value an existing ${row.currency} payment on this invoice: no exchange rate to ${invoice.currency} is configured.`,
          );
        }
        paid += converted;
      }
      paid = roundMoney(paid);
      const paymentStatus =
        paid <= 0 ? 'unpaid' : paid + 0.005 >= roundMoney(invoice.total) ? 'paid' : 'partial';

      await tx.invoice.update({
        where: { id: invoice.id, companyId: parsedCompany.data },
        data: {
          paymentStatus,
          ...(paymentStatus !== 'paid' ? { status: 'pending' } : {}),
        },
      });
    });

    await logActivity(session, {
      action: 'payment.delete',
      entityType: 'payment',
      entityId: existing.id,
      entityLabel: existing.invoiceId,
      details: { amount: Number(existing.amount), currency: existing.currency, method: existing.method },
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
