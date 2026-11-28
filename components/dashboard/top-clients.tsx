'use client';

import React from 'react';
import Link from 'next/link';
import { Client, Company, Invoice, Payment } from '@/lib/core/types';
import { formatCurrency } from '@/lib/core/formatting';
import { getCollectedRevenue } from '@/lib/billing/money';

interface TopClientsProps {
  clients: Client[];
  invoices: Invoice[];
  /** Completed payments; when provided with `company`, clients rank by collected revenue. */
  payments?: Payment[];
  /** Company for currency conversion; required to rank by collected revenue. */
  company?: Company;
  /** Display currency for revenue totals (defaults to company default). */
  currency?: string;
}

export function TopClients({ clients = [], invoices = [], payments, company, currency = 'USD' }: TopClientsProps) {
  const baseCurrency = company?.currency || currency;
  const clientRevenue = (clients || []).map((client) => {
    const clientInvoices = (invoices || []).filter((inv) => inv?.clientId === client?.id);
    const invoiceCount = clientInvoices.length;
    // Rank by collected revenue (completed payments only, converted to the
    // base currency) when payment data is available. A null total means a
    // needed exchange rate is missing; those clients sort last and show
    // "Rate missing". Without payment data, fall back to the invoiced total
    // so callers without payments still render.
    let totalRevenue: number | null;
    if (payments && company) {
      totalRevenue = getCollectedRevenue(
        payments.filter((p) => p?.clientId === client?.id),
        company,
      ).total;
    } else {
      totalRevenue = clientInvoices.reduce((sum, inv) => sum + (inv?.total || 0), 0);
    }
    return { client, totalRevenue, invoiceCount };
  });

  const topClients = [...(clientRevenue || [])]
    .sort((a, b) => (b.totalRevenue ?? -1) - (a.totalRevenue ?? -1))
    .slice(0, 5);

  return (
    <div className="rounded-lg border border-border bg-card p-6">
      <div className="mb-6">
        <h3 className="text-lg font-semibold">Top Clients</h3>
        <p className="text-sm text-muted-foreground">Clients by revenue</p>
      </div>

      {topClients.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-muted-foreground">No client data yet</p>
        </div>
      ) : (
        <div className="space-y-4">
          {topClients.map(({ client, totalRevenue, invoiceCount }) => (
            <Link
              key={client.id}
              href={`/dashboard/clients/${client.id}`}
              className="flex items-center justify-between p-3 rounded-lg hover:bg-muted transition-colors"
            >
              <div className="flex-1">
                <p className="font-medium">{client.name}</p>
                <p className="text-xs text-muted-foreground">
                  {invoiceCount} invoice{invoiceCount !== 1 ? 's' : ''}
                </p>
              </div>
              <p className="font-semibold text-primary">
                {totalRevenue === null ? 'Rate missing' : formatCurrency(totalRevenue, baseCurrency)}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
