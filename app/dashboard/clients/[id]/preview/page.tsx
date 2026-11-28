'use client';

/**
 * Operator "View as client" preview (g20).
 *
 * There is NO client portal and NO client login in this system: the
 * only client-facing surface is the public tokenised invoice page
 * (/invoice/[token]). This page is an operator-only, read-only preview
 * of everything a client owns - their domains, hosting, email, VPS and
 * invoices - so the Pencil admin can see the client's world exactly as
 * recorded, for any company. It grants the client nothing and changes
 * nothing: no actions, no edits, no session for the client.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInvoiceData } from '@/context/InvoiceContext';
import { useUser } from '@/context/UserContext';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ChevronLeft, Eye, Lock } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/core/formatting';

function Section({
  title,
  empty,
  children,
}: {
  title: string;
  empty: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card className="p-6 space-y-3">
      <h2 className="text-base font-bold">{title}</h2>
      {empty ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <div className="divide-y">{children}</div>
      )}
    </Card>
  );
}

function Row({
  main,
  sub,
  right,
}: {
  main: string;
  sub?: string;
  right?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="font-medium truncate">{main}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </div>
      {right && (
        <span className="text-sm text-muted-foreground whitespace-nowrap">{right}</span>
      )}
    </div>
  );
}

export default function ClientPreviewPage() {
  const params = useParams();
  const { isOperator } = useUser();
  const {
    clients = [],
    allClients = [],
    allCompanies = [],
    currentCompany,
    setActiveCompany,
    domains = [],
    hosting = [],
    emails = [],
    vps = [],
    invoices = [],
  } = useInvoiceData();

  const clientId = params.id as string;
  const client = useMemo(
    () => clients.find((c) => c.id === clientId) ?? allClients.find((c) => c.id === clientId),
    [clients, allClients, clientId],
  );
  const company = useMemo(
    () => allCompanies.find((c) => c.id === client?.companyId),
    [allCompanies, client],
  );

  // Same console-switch pattern as the client profile: the service
  // lists are scoped to the active company, so open the client's own
  // company (once per client) to show their real data.
  const switchRef = useRef<string | null>(null);
  useEffect(() => {
    if (!client) return;
    const inActiveCompany = clients.some((c) => c.id === clientId);
    if (
      !inActiveCompany &&
      client.companyId !== currentCompany?.id &&
      switchRef.current !== clientId
    ) {
      switchRef.current = clientId;
      setActiveCompany(client.companyId);
    }
  }, [client, clients, clientId, currentCompany, setActiveCompany]);

  const clientDomains = useMemo(() => domains.filter((d) => d.clientId === clientId), [domains, clientId]);
  const clientHosting = useMemo(() => hosting.filter((h) => h.clientId === clientId), [hosting, clientId]);
  const clientEmails = useMemo(() => emails.filter((e) => e.clientId === clientId), [emails, clientId]);
  const clientVPS = useMemo(() => vps.filter((v) => v.clientId === clientId), [vps, clientId]);
  const clientInvoices = useMemo(() => invoices.filter((i) => i.clientId === clientId), [invoices, clientId]);

  if (!isOperator) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <Card className="p-8 text-center space-y-3">
          <Lock className="h-8 w-8 mx-auto text-muted-foreground" />
          <h1 className="text-xl font-bold">Operator only</h1>
          <p className="text-sm text-muted-foreground">
            The client preview is available to the Pencil admin only.
          </p>
          <Link href={`/dashboard/clients/${clientId}`}>
            <Button variant="outline">Back to client</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="flex flex-col items-center justify-center p-20 space-y-4">
        <h1 className="text-2xl font-bold">Client not found</h1>
        <Link href="/dashboard/clients">
          <Button variant="outline">Back to Clients</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10 max-w-5xl mx-auto">
      <div className="flex items-center gap-3">
        <Link href={`/dashboard/clients/${clientId}`}>
          <Button variant="ghost" size="icon" className="rounded-xl h-10 w-10 border border-border/50">
            <ChevronLeft className="h-5 w-5" />
          </Button>
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Client preview</h1>
      </div>

      <Card className="p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800">
        <div className="flex items-start gap-3">
          <Eye className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
          <div className="text-sm">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              You are viewing as {client.name}
              {company ? ` — ${company.name}` : ''}
            </p>
            <p className="text-amber-800/80 dark:text-amber-200/70 mt-0.5">
              Operator preview, read-only. This is everything the client owns as recorded in the
              panel. The client has no login and sees none of this — the only thing a client can
              open today is a single invoice through its private link.
            </p>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{client.name}</h2>
            <p className="text-sm text-muted-foreground">
              {client.email}
              {client.phone ? ` · ${client.phone}` : ''}
            </p>
          </div>
          <Badge variant="secondary">{company?.name ?? '—'}</Badge>
        </div>
      </Card>

      <Section title={`Domains (${clientDomains.length})`} empty={clientDomains.length === 0}>
        {clientDomains.map((d) => (
          <Row
            key={d.id}
            main={`${d.name}${d.tld}`}
            sub={`Status: ${d.status}`}
            right={d.expiryDate ? `Expires ${formatDate(d.expiryDate)}` : undefined}
          />
        ))}
      </Section>

      <Section title={`Hosting (${clientHosting.length})`} empty={clientHosting.length === 0}>
        {clientHosting.map((h) => (
          <Row
            key={h.id}
            main={h.name}
            sub={`${h.planName} · Status: ${h.status}`}
            right={h.expiryDate ? `Expires ${formatDate(h.expiryDate)}` : undefined}
          />
        ))}
      </Section>

      <Section title={`Email (${clientEmails.length})`} empty={clientEmails.length === 0}>
        {clientEmails.map((e) => (
          <Row
            key={e.id}
            main={e.name}
            sub={`${e.domain} · Status: ${e.status}`}
            right={e.expiryDate ? `Expires ${formatDate(e.expiryDate)}` : undefined}
          />
        ))}
      </Section>

      <Section title={`VPS (${clientVPS.length})`} empty={clientVPS.length === 0}>
        {clientVPS.map((v) => (
          <Row
            key={v.id}
            main={v.name}
            sub={`${v.planName} · Status: ${v.status}`}
            right={v.expiryDate ? `Expires ${formatDate(v.expiryDate)}` : undefined}
          />
        ))}
      </Section>

      <Section title={`Invoices (${clientInvoices.length})`} empty={clientInvoices.length === 0}>
        {clientInvoices.map((inv) => (
          <Row
            key={inv.id}
            main={`Invoice ${inv.number}`}
            sub={`Issued ${formatDate(inv.issueDate)} · Due ${formatDate(inv.dueDate)} · ${inv.status} / ${inv.paymentStatus}`}
            right={formatCurrency(inv.total, inv.currency)}
          />
        ))}
      </Section>
    </div>
  );
}
