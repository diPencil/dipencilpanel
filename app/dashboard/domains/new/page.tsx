'use client';

import React, { Suspense, useMemo, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Globe, ShieldCheck, ReceiptText } from 'lucide-react';
import { formatCurrency } from '@/lib/core/formatting';
import { REGISTRAR_NAMESERVERS } from '@/lib/core/constants';
import { useToast } from '@/hooks/use-toast';

function formatInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function NewDomainPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlClientApplied = useRef(false);
  const { toast } = useToast();
  const { 
    clients = [], 
    websites = [], 
    emails = [], 
    vps = [],
    vpsPlans = [],
    hosting = [],
    emailPlans = [],
    allCompanies = [],
    allClients = [],
    currentCompany,
    setActiveCompany,
    addDomainAsync,
    updateWebsite,
    updateEmail,
    updateVPS
  } = useInvoiceData();


  // Clients are picked per company from the ALL-companies list (like
  // the Clients page): the tenant-scoped `clients` only holds the
  // active company's clients, which left other companies' clients
  // unselectable here.
  const clientPool = allClients.length > 0 ? allClients : clients;

  const [domainName, setDomainName] = useState('');
  const [tld, setTld] = useState('.net');
  const [showAddTld, setShowAddTld] = useState(false);
  const [customTld, setCustomTld] = useState('');
  
  const [selectedCompanyId, setSelectedCompanyId] = useState('');

  // Sync selectedCompanyId to first non-system company once context loads
  useEffect(() => {
    if (!selectedCompanyId && allCompanies.length > 0 && currentCompany?.id) {
      setSelectedCompanyId(currentCompany.id);
    }
  }, [allCompanies, currentCompany?.id, selectedCompanyId]);
  const [clientId, setClientId] = useState('');
  const [hostingId, setHostingId] = useState('');
  const [hostingType, setHostingType] = useState<'internal' | 'external'>('internal');
  const [expiryDate, setExpiryDate] = useState(formatInputDate(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)));
  const [autoRenew, setAutoRenew] = useState(true);
  const [websiteId, setWebsiteId] = useState('');
  const [emailId, setEmailId] = useState('');
  const [vpsId, setVpsId] = useState('');
  const [registrar, setRegistrar] = useState('Hostinger');
  const [price, setPrice] = useState<number>(0);
  const [reminderDays, setReminderDays] = useState<number | null>(null);

  const selectedClient = clientPool.find((client) => client.id === clientId);

  const filteredClients = useMemo(() => {
    if (!selectedCompanyId) return clientPool;
    const selectedCompany = allCompanies.find(c => c.id === selectedCompanyId);
    if (!selectedCompany) return clientPool;
    // Match by companyId FK (new clients) OR by companyName string (existing/legacy clients)
    return clientPool.filter(c =>
      c.companyId === selectedCompanyId ||
      (c.companyName && c.companyName.toLowerCase() === selectedCompany.name.toLowerCase())
    );
  }, [clientPool, selectedCompanyId, allCompanies]);

  // If company filter changes, drop client only when they are no longer in the filtered list
  useEffect(() => {
    setClientId((prev) => {
      if (prev && filteredClients.some((c) => c.id === prev)) return prev;
      return '';
    });
  }, [selectedCompanyId, filteredClients]);

  useEffect(() => {
    if (clientId) return;
    if (filteredClients.length > 0) {
      setClientId(filteredClients[0].id);
    }
  }, [filteredClients, clientId]);

  // Deep link: /domains/new?clientId=...
  useEffect(() => {
    if (urlClientApplied.current) return;
    const q = searchParams.get('clientId');
    if (!q || !clientPool.some((c) => c.id === q)) return;
    urlClientApplied.current = true;
    const cl = clientPool.find((c) => c.id === q);
    if (cl?.companyId) {
      setSelectedCompanyId(cl.companyId);
      if (cl.companyId !== currentCompany?.id) setActiveCompany(cl.companyId);
    }
    setClientId(q);
  }, [searchParams, clientPool, currentCompany?.id, setActiveCompany]);

  const filteredWebsites = websites.filter(w => w.clientId === clientId);
  const websitesByType = useMemo(() => {
    const types: Record<string, typeof filteredWebsites> = {};
    filteredWebsites.forEach(w => {
      const label = w.type === 'wordpress' ? 'WordPress' : w.type === 'node' ? 'Node.js' : w.type === 'php' ? 'PHP / Laravel' : 'Static HTML';
      if (!types[label]) types[label] = [];
      types[label].push(w);
    });
    return types;
  }, [filteredWebsites]);
  const filteredVPS = vps.filter(v => v.clientId === clientId);
  const filteredEmails = emails.filter(e => e.clientId === clientId);
  const filteredHosting = hosting.filter(h => h.clientId === clientId);

  // Clear the hosting link when it no longer belongs to the selected client
  useEffect(() => {
    if (hostingId && !hosting.some((h) => h.id === hostingId && h.clientId === clientId)) {
      setHostingId('');
    }
  }, [clientId, hosting, hostingId]);

  const normalizeOptionalSelection = (value: string) => (value === 'none' ? '' : value);

  const fullDomain = useMemo(() => {
    const root = domainName.trim().toLowerCase().replace(/\s+/g, '-').replace(/\.+$/, '');
    const suffix = tld.startsWith('.') ? tld.trim() : `.${tld.trim()}`;
    return root ? `${root}${suffix}` : `example${suffix}`;
  }, [domainName, tld]);


  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!domainName.trim() || !clientId) {
      toast({ title: 'Missing information', description: 'Please enter a domain name and client.', variant: 'destructive' });
      return;
    }

    // Validate TLD when custom add is enabled
    if (showAddTld) {
      if (!customTld.trim()) {
        toast({ title: 'Missing TLD', description: 'Please enter a TLD for the domain.', variant: 'destructive' });
        return;
      }
    } else if (!tld || !tld.trim()) {
      toast({ title: 'Missing TLD', description: 'Please select a TLD.', variant: 'destructive' });
      return;
    }

    // Price is required and must be positive
    if (!price || Number.isNaN(price) || price <= 0) {
      toast({ title: 'Invalid price', description: 'Please enter a valid yearly price for the domain.', variant: 'destructive' });
      return;
    }

    const expiry = new Date(expiryDate);

    try {
      const companyId = currentCompany?.id || selectedCompanyId;
      if (!companyId) {
        toast({ title: 'Error', description: 'No company found. Please refresh and try again.', variant: 'destructive' });
        return;
      }

      console.log('[CreateDomain] Starting process for:', fullDomain);

      // Use awaitable API to ensure server-side success before redirect.
      // Nameservers default to the selected registrar's nameservers (see
      // lib/core/constants.ts). DNS records are not stored by the panel,
      // so none are fabricated here.
      // planName / nextInvoiceDate / linkedServices below are required by
      // the Domain type but are not persisted: the server drops them and
      // defaults the subscription plan name to "Domain Registration". The
      // picked services are linked for real after creation, below.
      const res = await addDomainAsync({
        name: domainName.trim().toLowerCase().replace(/\s+/g, '-'),
        tld: tld.startsWith('.') ? tld.trim() : `.${tld.trim()}`,
        clientId,
        companyId,
        registrar,
        expiryDate: expiry.toISOString(),
        autoRenew,
        reminderDays: reminderDays ?? null,
        price: Number(price),
        billingCycle: 'yearly',
        status: 'active',
        planName: '',
        nameservers: REGISTRAR_NAMESERVERS[registrar] ?? [],
        nextInvoiceDate: expiry.toISOString(),
        linkedServices: { websiteIds: [], emailIds: [], vpsIds: [] },
        hostingId: hostingId || undefined,
        hostingType,
        notes: selectedClient ? `Registered for ${selectedClient.name}` : undefined,
      });

      if (res.success) {
        // Link the picked services to the new domain for real. Only ids
        // that exist in the client's service lists are linked; the email
        // and VPS pickers also offer plan options (values like "plan-<id>")
        // which are not service ids and are skipped here.
        const newDomainId = res.data.domain.id as string;
        if (websiteId && filteredWebsites.some((w) => w.id === websiteId)) {
          updateWebsite(websiteId, { domainId: newDomainId });
        }
        if (emailId && filteredEmails.some((e) => e.id === emailId)) {
          updateEmail(emailId, { domainId: newDomainId });
        }
        if (vpsId && filteredVPS.some((v) => v.id === vpsId)) {
          updateVPS(vpsId, { domainId: newDomainId });
        }
        toast({ title: 'Domain created', description: `${fullDomain} was created successfully.` });
        router.push('/dashboard/domains');
      }
      // On failure addDomainAsync already shows the server error, so there
      // is no second toast here.
    } catch (err) {
      toast({ title: 'Error', description: 'Failed to create domain. Please try again.', variant: 'destructive' });
      console.error('[CreateDomain]', err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button asChild variant="ghost" size="icon" className="rounded-full">
          <Link href="/dashboard/domains">
            <ArrowLeft className="h-5 w-5" />
            <span className="sr-only">Back</span>
          </Link>
        </Button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Create a Domain</h1>
          <p className="text-muted-foreground mt-1">Create a domain and attach it to a client. Billing and subscriptions are added manually.</p>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card className="p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium">Domain name</label>
                <Input value={domainName} onChange={(event) => setDomainName(event.target.value)} placeholder="pencil" />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">TLD</label>
                <Select value={showAddTld ? '__add__' : tld} onValueChange={(val) => {
                  if (val === '__add__') {
                    setShowAddTld(true);
                    setTld('');
                  } else {
                    setShowAddTld(false);
                    setTld(val);
                  }
                }}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Select TLD" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value=".com">.com</SelectItem>
                    <SelectItem value=".net">.net</SelectItem>
                    <SelectItem value=".org">.org</SelectItem>
                    <SelectItem value=".dev">.dev</SelectItem>
                    <SelectItem value=".io">.io</SelectItem>
                    <SelectItem value="__add__">Add new TLD...</SelectItem>
                  </SelectContent>
                </Select>

                {showAddTld && (
                  <div className="mt-2">
                    <Input placeholder="e.g. .shop or shop" value={customTld} onChange={(e) => {
                      const v = e.target.value;
                      setCustomTld(v);
                      // normalize to include dot when storing in tld state
                      setTld(v.startsWith('.') ? v : v ? `.${v}` : '');
                    }} />
                    <p className="text-xs text-muted-foreground mt-1">Enter a custom TLD (with or without a leading dot).</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Select Company</label>
                <Select value={selectedCompanyId} onValueChange={(val) => {
                  setSelectedCompanyId(val);
                  if (val !== currentCompany?.id) setActiveCompany(val);
                  setWebsiteId('');
                  setVpsId('');
                }}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Choose a company" /></SelectTrigger>
                  <SelectContent>
                    {allCompanies.map((com) => (
                        <SelectItem key={com.id} value={com.id}>{com.name}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Select Client</label>
                <Select value={clientId} onValueChange={setClientId}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Choose a client" /></SelectTrigger>
                  <SelectContent>
                    {filteredClients.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">No clients for this company</div>
                    ) : (
                      filteredClients.map((client) => (
                        <SelectItem key={client.id} value={client.id}>{client.name}</SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Hosting account (optional)</label>
                <Select value={hostingId || 'none'} onValueChange={(value) => setHostingId(normalizeOptionalSelection(value))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="No hosting linked" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No hosting linked</SelectItem>
                    {filteredHosting.length === 0 && (
                      <div className="px-3 py-2 text-xs text-muted-foreground">No hosting accounts for this client</div>
                    )}
                    {filteredHosting.map((h) => (
                      <SelectItem key={h.id} value={h.id}>{h.name} - {h.planName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">The hosting account this domain lives on. Add hosting first if it does not exist yet.</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Domain location</label>
                <Select value={hostingType} onValueChange={(value) => setHostingType(value as 'internal' | 'external')}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="internal">Internal - with us / hosted by us</SelectItem>
                    <SelectItem value="external">External - registered elsewhere</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">Internal means the domain is with us; external means it is registered elsewhere.</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Price (yearly)</label>
                <Input type="number" step="0.01" min="0" value={String(price)} onChange={(e) => setPrice(parseFloat(e.target.value || '0'))} placeholder="12.99" />
                <p className="text-xs text-muted-foreground">Enter the yearly price for this domain (required).</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Registrar</label>
                <Select value={registrar} onValueChange={setRegistrar}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Select registrar" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Hostinger">Hostinger</SelectItem>
                    <SelectItem value="GoDaddy">GoDaddy</SelectItem>
                    <SelectItem value="Namecheap">Namecheap</SelectItem>
                    <SelectItem value="Cloudflare">Cloudflare</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Expiration date</label>
                <Input className="w-full" type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} />
                <p className="text-xs text-muted-foreground mt-1">Pick an expiration date for the domain.</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Reminder before expiry</label>
                <Select value={reminderDays === null ? 'none' : String(reminderDays)} onValueChange={(val) => setReminderDays(val === 'none' ? null : parseInt(val, 10))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="No reminder" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No reminder</SelectItem>
                    <SelectItem value="7">1 week</SelectItem>
                    <SelectItem value="14">2 weeks</SelectItem>
                    <SelectItem value="21">3 weeks</SelectItem>
                    <SelectItem value="30">1 month</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">Optional reminder before expiration.</p>
              </div>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              <div className="space-y-2">
                <label className="text-sm font-medium">Assign website</label>
                <Select value={websiteId || 'none'} onValueChange={(value) => setWebsiteId(normalizeOptionalSelection(value))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {filteredWebsites.length === 0 && (
                      <div className="px-3 py-2 text-xs text-muted-foreground">No websites for this client</div>
                    )}
                    {Object.entries(websitesByType).map(([type, sites]) => (
                      <React.Fragment key={type}>
                        <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{type}</div>
                        {sites.map((website) => (
                          <SelectItem key={website.id} value={website.id}>{website.name} - {website.domain}</SelectItem>
                        ))}
                      </React.Fragment>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Assign email</label>
                <Select value={emailId || 'none'} onValueChange={(val) => setEmailId(normalizeOptionalSelection(val))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {filteredEmails.length > 0 && (
                      <>
                        <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Active Emails</div>
                        {filteredEmails.map((email) => (
                          <SelectItem key={email.id} value={email.id}>{email.name}@{email.domain}</SelectItem>
                        ))}
                      </>
                    )}
                    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{filteredEmails.length > 0 ? 'Available Plans' : 'Email Plans'}</div>
                    {emailPlans.map((plan) => (
                      <SelectItem key={`plan-${plan.id}`} value={`plan-${plan.id}`}>{plan.name} - {formatCurrency(plan.price, currentCompany?.currency || 'USD')}/mo</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground mt-1">Assign an existing email account or select a plan.</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Assign VPS</label>
                <Select value={vpsId || 'none'} onValueChange={(value) => setVpsId(normalizeOptionalSelection(value))}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {filteredVPS.length > 0 && (
                      <>
                        <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Active Servers</div>
                        {filteredVPS.map((server) => (
                          <SelectItem key={server.id} value={server.id}>{server.name} ({server.planName})</SelectItem>
                        ))}
                      </>
                    )}
                    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{filteredVPS.length > 0 ? 'Available Plans' : 'VPS Plans'}</div>
                    {vpsPlans.map((plan) => (
                      <SelectItem key={`plan-${plan.id}`} value={`plan-${plan.id}`}>{plan.name} - {formatCurrency(plan.price, currentCompany?.currency || 'USD')}/mo</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-border bg-muted/30 p-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Auto-renew
                </div>
                <p className="text-xs text-muted-foreground">Enable yearly renewal reminders and invoice generation.</p>
              </div>
              <Switch checked={autoRenew} onCheckedChange={setAutoRenew} />
            </div>

            <div className="flex flex-wrap gap-3">
              <Button type="submit" className="gap-2">
                <ReceiptText className="h-4 w-4" />
                Create Domain
              </Button>
              <Button type="button" variant="outline" onClick={() => router.push('/dashboard/domains')}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>

        <div className="space-y-6">
          <Card className="p-6 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Globe className="h-4 w-4" />
              Preview
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Full domain</p>
                <p className="mt-1 text-2xl font-bold break-all">{fullDomain}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{registrar}</Badge>
                <Badge variant="outline">Yearly billing</Badge>
                <Badge variant={autoRenew ? 'default' : 'secondary'}>{autoRenew ? 'Auto-renew on' : 'Auto-renew off'}</Badge>
              </div>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p><span className="font-medium text-foreground">Client:</span> {selectedClient?.name ?? 'No client selected'}</p>
                <p><span className="font-medium text-foreground">Registrar:</span> {registrar}</p>
                <p><span className="font-medium text-foreground">Price:</span> {formatCurrency(Number(price), 'USD')} / year</p>
                <p><span className="font-medium text-foreground">Expiration:</span> {expiryDate || 'Pick a date'}</p>
                {reminderDays ? (
                  <p><span className="font-medium text-foreground">Reminder:</span> {reminderDays === 7 ? '1 week' : reminderDays === 14 ? '2 weeks' : reminderDays === 21 ? '3 weeks' : reminderDays === 30 ? '1 month' : `${reminderDays} days`} before expiry</p>
                ) : null}
              </div>
            </div>
          </Card>

          <Card className="p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Linked services</h2>
            <div className="mt-4 space-y-3 text-sm">
              <div className="rounded-xl border border-border bg-background p-3">
                <p className="font-medium">Website</p>
                <p className="text-muted-foreground">{websiteId ? websites.find((website) => website.id === websiteId)?.name : 'None selected'}</p>
              </div>
              <div className="rounded-xl border border-border bg-background p-3">
                <p className="font-medium">Email</p>
                <p className="text-muted-foreground">{emailId ? `${emails.find((email) => email.id === emailId)?.name}@${emails.find((email) => email.id === emailId)?.domain}` : 'None selected'}</p>
              </div>
              <div className="rounded-xl border border-border bg-background p-3">
                <p className="font-medium">VPS</p>
                <p className="text-muted-foreground">{vpsId ? vps.find((server) => server.id === vpsId)?.name : 'None selected'}</p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function NewDomainPage() {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground text-sm text-center">Loading…</div>}>
      <NewDomainPageInner />
    </Suspense>
  );
}