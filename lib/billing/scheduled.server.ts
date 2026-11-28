/**
 * Server-only scheduled billing worker (audit item A7).
 *
 * This module holds the session-free cores of the renewal flow so both the
 * super-admin server action and the cron route can run them. Nothing here
 * reads a session or a cookie: callers own the authorisation (super-admin
 * guard on the action, Bearer CRON_SECRET on the route).
 *
 * Renewal rules are unchanged: autoRenew + active subscriptions whose end
 * date is within 7 days (or already passed) get a renewal invoice through
 * the same path as a manual renew, unless an unpaid invoice is already
 * linked. Totals and VAT still go through calcTotals.
 */

import { prisma } from '@/lib/db/prisma';
import {
  createWithFreshInvoiceNumber,
  computeEndDate,
  calcTotals,
  markOverdueInvoices,
  subscriptionInvoiceLineName,
  resolveSubscriptionDomainName,
} from './billing-utils';

export type ScheduledBillingResult = {
  overdueMarked: number;
  renewedCount: number;
  renewedIds: string[];
};

/**
 * Generates a renewal invoice for a subscription and extends its end date.
 */
export async function renewSubscriptionInternal(id: string, companyId: string) {
  try {
    const subscription = await prisma.subscription.findFirst({
      where: { id, companyId },
      include: { client: true, invoices: { take: 1 } },
    });
    if (!subscription) return { success: false as const, error: 'Subscription not found' };

    // Look up linked domain name for the description: the subscription's
    // own domain, else the linked service row's domain, else a domain
    // pointing back here. Null when nothing is linked; the service name
    // then stands on its own in the line name.
    const linkedDomainName = await resolveSubscriptionDomainName(subscription);

    function buildDescription(prefix: string) {
      const base = subscriptionInvoiceLineName(subscription!, linkedDomainName);
      return prefix ? `${prefix} ${base}` : base;
    }

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const taxRate = company?.taxRate ?? 0;

    // If no invoices yet, we bill for the current period, but the end date
    // is still extended by one cycle (B38): billing for a period must not
    // leave the subscription ending where it already was.
    const isFirstInvoice = subscription.invoices.length === 0;
    const extendedEndDate = computeEndDate(subscription.endDate, subscription.billingCycle);
    
    let issueDate: Date;
    let nextBillingDate: Date;
    let updateEndDate: Date;

    if (isFirstInvoice) {
      issueDate = subscription.startDate;
      nextBillingDate = subscription.endDate;
      updateEndDate = extendedEndDate;
    } else {
      issueDate = subscription.endDate;
      nextBillingDate = extendedEndDate;
      updateEndDate = extendedEndDate;
    }

    const totals = calcTotals([
      {
        price: subscription.price,
        quantity: 1,
        discount: 0,
        vat: taxRate,
      },
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const updatedSubscription = await tx.subscription.update({
        where: { id },
        data: { endDate: updateEndDate, status: 'active' },
      });

      const invoice = await createWithFreshInvoiceNumber(
        companyId,
        'client',
        (number) =>
          tx.invoice.create({
            data: {
              number,
              issueDate,
              dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // Due in 7 days from TODAY
              nextBillingDate,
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
              subscriptionId: id,
              items: {
                create: {
                  description: isFirstInvoice
                    ? buildDescription('')
                    : buildDescription('Renewal'),
                  quantity: 1,
                  price: subscription.price,
                  discount: 0,
                  vat: taxRate,
                },
              },
            },
            include: { items: true, subscription: true },
          }),
        tx,
      );

      return { invoice, subscription: updatedSubscription };
    });

    // Decimal fix: Prisma returns money as Decimal objects, and Next.js
    // flight serialization rejects Decimal values passed to Client
    // Components. Convert every Decimal to a plain number here, at the
    // source, so no caller can leak one: the action-boundary serializers
    // in subscriptions.ts and the service renew functions already convert
    // again, and Number() on a plain number is a no-op.
    const invoice = result.invoice;
    const nestedSubscription = invoice.subscription;
    return {
      success: true as const,
      data: {
        invoice: {
          ...invoice,
          subtotal: Number(invoice.subtotal ?? 0),
          discountAmount: Number(invoice.discountAmount ?? 0),
          vatAmount: Number(invoice.vatAmount ?? 0),
          total: Number(invoice.total ?? 0),
          items: invoice.items.map((item) => ({
            ...item,
            price: Number(item.price ?? 0),
            discount: Number(item.discount ?? 0),
            vat: Number(item.vat ?? 0),
          })),
          subscription: nestedSubscription
            ? {
                ...nestedSubscription,
                price: Number(nestedSubscription.price ?? 0),
                providerPrice:
                  nestedSubscription.providerPrice == null
                    ? null
                    : Number(nestedSubscription.providerPrice),
              }
            : null,
        },
        subscription: {
          ...result.subscription,
          price: Number(result.subscription.price ?? 0),
          providerPrice:
            result.subscription.providerPrice == null
              ? null
              : Number(result.subscription.providerPrice),
        },
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function utcDayStart(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * For subscriptions with autoRenew + active: if end date is within 7 days (or already passed),
 * generates a renewal invoice via the same path as manual renew - unless an unpaid invoice
 * is already linked (avoids stacking / duplicate runs).
 */
export async function runSubscriptionAutoRenewalsInternal(companyId: string) {
  try {
    const subs = await prisma.subscription.findMany({
      where: {
        companyId,
        autoRenew: true,
        status: 'active',
      },
    });

    const renewedIds: string[] = [];
    const todayUtc = utcDayStart(new Date());

    for (const sub of subs) {
      const endUtc = utcDayStart(new Date(sub.endDate));
      const daysLeft = Math.round((endUtc - todayUtc) / MS_PER_DAY);
      if (daysLeft > 7) continue;

      const unpaid = await prisma.invoice.findFirst({
        where: {
          subscriptionId: sub.id,
          paymentStatus: 'unpaid',
        },
      });
      if (unpaid) continue;

      const res = await renewSubscriptionInternal(sub.id, companyId);
      if (res.success) {
        renewedIds.push(sub.id);
      }
    }

    return { success: true as const, renewedCount: renewedIds.length, renewedIds };
  } catch (error) {
    return {
      success: false as const,
      error: String(error),
      renewedCount: 0,
      renewedIds: [] as string[],
    };
  }
}

/**
 * Shared scheduled-billing run for one company: mark overdue invoices, then
 * run the auto-renewal loop. Throws on a renewal failure so callers report
 * it instead of silently returning a partial success.
 */
export async function runScheduledBillingForCompany(
  companyId: string,
): Promise<ScheduledBillingResult> {
  const overdueMarked = await markOverdueInvoices(companyId);
  const renewals = await runSubscriptionAutoRenewalsInternal(companyId);
  if (!renewals.success) {
    throw new Error(renewals.error ?? 'Auto-renewal run failed');
  }
  return {
    overdueMarked,
    renewedCount: renewals.renewedCount,
    renewedIds: renewals.renewedIds,
  };
}
