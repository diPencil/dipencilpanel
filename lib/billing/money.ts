/**
 * Money helpers shared by server and client code.
 *
 * Prisma stores money as `Float` today (Decimal after the money_to_decimal
 * migration), so every value that crosses a boundary must be rounded
 * explicitly (CONSTITUTION.md, Article III.1). This module has no
 * server-only imports so client components can use it too.
 */

import { convertCurrency, sumConverted } from './currency-utils';
import type { Company, Invoice, Payment } from '@/lib/core/types';

/**
 * Result of a canonical revenue computation. `total` is null when a needed
 * exchange rate is missing, so callers show "rate missing" instead of a
 * wrong total; `missingCurrencies` names the currencies without a rate.
 */
export type ConvertedTotal = {
  total: number | null;
  missingCurrencies: string[];
};

/**
 * Canonical revenue definitions (audit B26). Every amount is converted to
 * the company base currency (company.currency) before summing, so totals
 * from different currencies are never added raw.
 *
 * - Collected revenue: sum of completed payments only. Failed and refunded
 *   payments never count as revenue.
 * - Paid for one invoice: sum of that invoice's completed payments,
 *   converted to the invoice currency.
 * - Outstanding: sum over invoices of max(0, total - paid). A partial
 *   invoice contributes only its unpaid remainder, never its full total.
 */
export function getPaidForInvoice(
  invoice: Invoice,
  payments: Payment[],
  company: Company,
): ConvertedTotal {
  const { total, missingCurrencies } = sumConverted(
    payments
      .filter((p) => p.invoiceId === invoice.id && p.status === 'completed')
      .map((p) => ({ amount: p.amount, currency: p.currency || 'USD' })),
    invoice.currency || 'USD',
    company,
  );
  return { total: total === null ? null : roundMoney(total), missingCurrencies };
}

export function getCollectedRevenue(payments: Payment[], company: Company): ConvertedTotal {
  const { total, missingCurrencies } = sumConverted(
    payments
      .filter((p) => p.status === 'completed')
      .map((p) => ({ amount: p.amount, currency: p.currency || 'USD' })),
    company.currency || 'USD',
    company,
  );
  return { total: total === null ? null : roundMoney(total), missingCurrencies };
}

export function getOutstandingRevenue(
  invoices: Invoice[],
  payments: Payment[],
  company: Company,
): ConvertedTotal {
  const baseCurrency = company.currency || 'USD';
  const missing = new Set<string>();
  let total = 0;
  for (const invoice of invoices) {
    const paid = getPaidForInvoice(invoice, payments, company);
    if (paid.total === null) {
      paid.missingCurrencies.forEach((c) => missing.add(c));
      continue;
    }
    const remainder = roundMoney(toMoneyNumber(invoice.total) - paid.total);
    if (remainder <= 0) continue;
    const converted = convertCurrency(remainder, invoice.currency || 'USD', baseCurrency, company);
    if (converted === null) {
      missing.add(invoice.currency || 'USD');
      continue;
    }
    total += converted;
  }
  return { total: missing.size > 0 ? null : roundMoney(total), missingCurrencies: [...missing] };
}

/**
 * Monthly collected revenue (completed payments only, cents kept) for the
 * last 6 months, converted to the company base currency. A month is null
 * when a payment in it cannot be converted because its rate is missing.
 */
export function getMonthlyCollectedRevenue(
  payments: Payment[],
  company: Company,
): { month: string; revenue: number | null }[] {
  const baseCurrency = company.currency || 'USD';
  const monthly = new Map<string, { amount: number; currency: string }[]>();
  payments
    .filter((p) => p.status === 'completed')
    .forEach((p) => {
      const d = new Date(p.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const entries = monthly.get(key) ?? [];
      entries.push({ amount: p.amount, currency: p.currency || baseCurrency });
      monthly.set(key, entries);
    });
  return [...monthly.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([month, entries]) => {
      const { total } = sumConverted(entries, baseCurrency, company);
      return {
        month: new Date(`${month}-01`).toLocaleString('en-US', { month: 'short' }),
        revenue: total === null ? null : roundMoney(total),
      };
    });
}

/**
 * A money value as it may arrive from Prisma: a plain number today, a
 * Decimal object (or its serialized string) after the Decimal migration.
 */
export type MoneyInput = number | string | { toNumber(): number };

/**
 * Coerce a DB money value to a plain number. Safe on plain numbers
 * (Number(n) === n), so behaviour is unchanged while the client still
 * returns Floats. Null, undefined and non-numeric values become 0.
 */
export function toMoneyNumber(value: unknown): number {
  if (value == null) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Round a value to two decimals using a stable, symmetric rule. */
export function roundMoney(value: MoneyInput): number {
  const n = toMoneyNumber(value);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(n) + Number.EPSILON) * 100)) / 100;
}

/** True when the value already has at most two decimal places. */
export function isMoney(value: MoneyInput): boolean {
  const n = toMoneyNumber(value);
  return Number.isFinite(n) && Math.abs(n - roundMoney(n)) < 0.0001;
}

/** Format a money value with the given currency, always two decimals. */
export function formatMoney(value: MoneyInput, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(roundMoney(value));
}

/**
 * Shared invoice-totals core (audit C4). Both totals implementations
 * (calcTotals in lib/billing/billing-utils.ts, server, and
 * calculateInvoiceTotals in lib/billing/invoice-utils.ts, client) delegate
 * here, so the rounding rule lives in exactly one place. Callers pass
 * plain numbers: the server path coerces Prisma Decimal values with
 * toMoneyNumber before calling, the client path passes its numbers
 * straight through. Each component is rounded before the total is
 * derived, so `total === subtotal - discountAmount + vatAmount` holds
 * exactly for the returned values.
 */
export type LineItemTotalsInput = {
  price: number;
  quantity: number;
  discount: number;
  vat: number;
};

export function sumLineItemTotals(items: LineItemTotalsInput[]): {
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  total: number;
} {
  let subtotal = 0;
  let discountAmount = 0;
  let vatAmount = 0;

  for (const item of items) {
    const base = item.price * item.quantity;
    const disc = base * (item.discount / 100);
    const sub = base - disc;
    const vat = sub * (item.vat / 100);
    subtotal += base;
    discountAmount += disc;
    vatAmount += vat;
  }

  const roundedSubtotal = roundMoney(subtotal);
  const roundedDiscount = roundMoney(discountAmount);
  const roundedVat = roundMoney(vatAmount);

  return {
    subtotal: roundedSubtotal,
    discountAmount: roundedDiscount,
    vatAmount: roundedVat,
    total: roundMoney(roundedSubtotal - roundedDiscount + roundedVat),
  };
}
