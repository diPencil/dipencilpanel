import { Company } from '@/lib/core/types';
import type { MoneyInput } from './money';

/**
 * Convert an amount from one currency to another using the company's exchange rates.
 *
 * Returns `null` when the conversion cannot be performed: the amount is not a
 * finite number, or a rate the conversion needs is missing, zero, or not
 * finite. Callers must surface the missing rate instead of showing the
 * unconverted amount as if it were converted. A missing rate is never
 * treated as 1:1.
 */
export function convertCurrency(
  amount: MoneyInput,
  from: string,
  to: string,
  company: Company
): number | null {
  // Coerce: after the Decimal migration a Prisma money value arrives as a
  // Decimal object, and Number.isFinite(Decimal) is false. Number(Decimal)
  // uses its valueOf and yields the plain number, so this stays correct
  // for both Float (today) and Decimal (after migration) callers.
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  if (from === to) return n;

  const rates = company.exchangeRates || {};

  // Logic:
  // 1. If 'from' is base (e.g. USD), multiply by 'to' rate.
  // 2. If 'to' is base (e.g. USD), divide by 'from' rate.
  // 3. Cross conversion: Convert 'from' to base, then base to 'to'.

  const baseCurrency = company.currency || 'USD';

  const rateFor = (currency: string): number | null => {
    const rate = rates[currency];
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
  };

  let amountInBase = n;

  // Step 1: Convert to base (USD)
  if (from !== baseCurrency) {
    const rateToFrom = rateFor(from);
    if (rateToFrom === null) return null;
    amountInBase = n / rateToFrom;
  }

  // Step 2: Convert from base to target
  if (to === baseCurrency) {
    return amountInBase;
  }
  const rateToTarget = rateFor(to);
  if (rateToTarget === null) return null;
  return amountInBase * rateToTarget;
}

/**
 * Sum amounts held in mixed currencies, converted to `to`.
 *
 * Returns `total: null` plus the currencies whose rate is missing when any
 * conversion fails, so callers can show "rate missing" instead of a wrong
 * total. Amounts already in `to` need no rate and always succeed.
 */
export function sumConverted(
  entries: { amount: MoneyInput; currency: string }[],
  to: string,
  company: Company
): { total: number | null; missingCurrencies: string[] } {
  let total = 0;
  const missing = new Set<string>();
  for (const entry of entries) {
    const converted = convertCurrency(entry.amount, entry.currency, to, company);
    if (converted === null) {
      missing.add(entry.currency);
    } else {
      total += converted;
    }
  }
  return { total: missing.size > 0 ? null : total, missingCurrencies: [...missing] };
}

/**
 * Parse the exchange-rates JSON stored on the company row (a JSON string in
 * the database) into a rate table. Returns an empty table when the value is
 * missing or malformed, never throws.
 */
export function parseExchangeRates(raw: string | null | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const rates: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        rates[key] = value;
      }
    }
    return rates;
  } catch {
    return {};
  }
}

/**
 * Strict conversion against an explicit rate table, for server code that
 * only has the parsed rates (not a full Company object). Same rules as
 * convertCurrency: returns null when a needed rate is missing, zero, or not
 * finite, so callers can reject the operation instead of comparing
 * unconverted amounts. Rates are units of the currency per 1 unit of the
 * base currency.
 */
export function convertCurrencyWithRates(
  amount: MoneyInput,
  from: string,
  to: string,
  baseCurrency: string,
  rates: Record<string, number>,
): number | null {
  // Coerce for the same Decimal reason as convertCurrency above.
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  if (from === to) return n;
  let amountInBase = n;
  if (from !== baseCurrency) {
    const rateFrom = rates[from];
    if (typeof rateFrom !== 'number' || !Number.isFinite(rateFrom) || rateFrom <= 0) return null;
    amountInBase = n / rateFrom;
  }
  if (to === baseCurrency) return amountInBase;
  const rateTo = rates[to];
  if (typeof rateTo !== 'number' || !Number.isFinite(rateTo) || rateTo <= 0) return null;
  return amountInBase * rateTo;
}
