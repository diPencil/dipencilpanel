'use client';

import React, { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ChevronRight, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import type { MobileAppFramework, MobileAppPlan, MobileAppStatus, MobileAppType } from '@/lib/core/types';

function toInputDate(value: string | null | undefined): string {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const APP_TYPES: { value: MobileAppType; label: string }[] = [
  { value: 'android', label: 'Android' },
  { value: 'ios', label: 'iOS' },
  { value: 'windows', label: 'Windows' },
];

const FRAMEWORKS: { value: MobileAppFramework; label: string }[] = [
  { value: 'flutter', label: 'Flutter' },
  { value: 'react_native', label: 'React Native' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'swift', label: 'Swift' },
  { value: 'java', label: 'Java' },
  { value: 'dart', label: 'Dart' },
  { value: 'python', label: 'Python' },
  { value: 'nodejs', label: 'Node.js' },
  { value: 'native', label: 'Native' },
];

const PLANS: { value: MobileAppPlan; label: string }[] = [
  { value: 'basic', label: 'Basic' },
  { value: 'pro', label: 'Pro' },
  { value: 'enterprise', label: 'Enterprise' },
];

const STATUSES: { value: MobileAppStatus; label: string }[] = [
  { value: 'development', label: 'Development' },
  { value: 'live', label: 'Live' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'expired', label: 'Expired' },
  { value: 'active', label: 'Active' },
];

// B35/B37: dedicated edit form for a mobile app. The create wizard is not
// reused here; this page edits the stored fields directly via updateMobileApp.
export default function MobileAppEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { mobileApps, domains, hosting, vps, isLoading, updateMobileApp } = useInvoiceData();

  const app = mobileApps.find((a) => a.id === id);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [appType, setAppType] = useState<MobileAppType>('android');
  const [framework, setFramework] = useState<MobileAppFramework>('flutter');
  const [plan, setPlan] = useState<MobileAppPlan>('basic');
  const [status, setStatus] = useState<MobileAppStatus>('development');
  const [expiryDate, setExpiryDate] = useState('');
  const [domainId, setDomainId] = useState('');
  const [hostingId, setHostingId] = useState('');
  const [vpsId, setVpsId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!app) return;
    setName(app.name ?? '');
    setDescription(app.description ?? '');
    setAppType(app.appType);
    setFramework(app.framework);
    setPlan(app.plan);
    setStatus(app.status);
    setExpiryDate(toInputDate(app.expiryDate));
    setDomainId(app.domainId ?? '');
    setHostingId(app.hostingId ?? '');
    setVpsId(app.vpsId ?? '');
  }, [app]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!app) {
    return (
      <Card className="py-20 text-center border-dashed">
        <Smartphone className="h-12 w-12 text-muted-foreground/20 mx-auto mb-4" />
        <h2 className="text-xl font-bold mb-2">Application not found</h2>
        <p className="text-muted-foreground text-sm mb-6">
          This app may have been deleted or the link is incorrect.
        </p>
        <Button asChild>
          <Link href="/dashboard/mobile-apps">Back to Applications</Link>
        </Button>
      </Card>
    );
  }

  const handleSave = () => {
    if (!name.trim()) {
      toast.error('App name is required');
      return;
    }
    setSaving(true);
    try {
      // Hosting/VPS links can be changed here, but not cleared: the server
      // update accepts no null/empty value for them, so picking None leaves
      // the current link in place. The domain link can be cleared (null).
      updateMobileApp(app.id, {
        name: name.trim(),
        description: description.trim(),
        appType,
        framework,
        plan,
        status,
        ...(expiryDate ? { expiryDate: new Date(expiryDate).toISOString() } : {}),
        domainId: domainId || null,
        ...(hostingId ? { hostingId } : {}),
        ...(vpsId ? { vpsId } : {}),
      });
      toast.success('Application updated');
      router.push(`/dashboard/mobile-apps/${app.id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <nav className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/dashboard/mobile-apps" className="hover:text-foreground transition-colors">
          Mobile Applications
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link href={`/dashboard/mobile-apps/${app.id}`} className="hover:text-foreground transition-colors">
          {app.name}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground font-medium">Edit</span>
      </nav>

      <div>
        <h1 className="text-3xl font-bold tracking-tight">Edit {app.name}</h1>
        <p className="text-muted-foreground mt-1">Update the app details and its linked services.</p>
      </div>

      <Card className="p-6 shadow-sm">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="app-name">App name</Label>
            <Input id="app-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-type">Platform</Label>
            <Select value={appType} onValueChange={(v) => setAppType(v as MobileAppType)}>
              <SelectTrigger id="app-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {APP_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-framework">Framework</Label>
            <Select value={framework} onValueChange={(v) => setFramework(v as MobileAppFramework)}>
              <SelectTrigger id="app-framework"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FRAMEWORKS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-plan">Plan</Label>
            <Select value={plan} onValueChange={(v) => setPlan(v as MobileAppPlan)}>
              <SelectTrigger id="app-plan"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PLANS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-status">Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as MobileAppStatus)}>
              <SelectTrigger id="app-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-expiry">Expiry date</Label>
            <Input
              id="app-expiry"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
            />
          </div>

          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="app-description">Description</Label>
            <Textarea
              id="app-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="What does this app do?"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-domain">Linked domain (optional)</Label>
            <Select value={domainId || 'none'} onValueChange={(v) => setDomainId(v === 'none' ? '' : v)}>
              <SelectTrigger id="app-domain"><SelectValue placeholder="No domain linked" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No domain linked</SelectItem>
                {domains.filter((d) => d.clientId === app.clientId).map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}{d.tld}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-hosting">Hosting (optional)</Label>
            <Select value={hostingId || 'none'} onValueChange={(v) => setHostingId(v === 'none' ? '' : v)}>
              <SelectTrigger id="app-hosting"><SelectValue placeholder="No hosting linked" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No hosting linked</SelectItem>
                {hosting.filter((h) => h.clientId === app.clientId).map((h) => (
                  <SelectItem key={h.id} value={h.id}>{h.name} - {h.planName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="app-vps">VPS (optional)</Label>
            <Select value={vpsId || 'none'} onValueChange={(v) => setVpsId(v === 'none' ? '' : v)}>
              <SelectTrigger id="app-vps"><SelectValue placeholder="No VPS linked" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No VPS linked</SelectItem>
                {vps.filter((s) => s.clientId === app.clientId).map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.name} - {s.planName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <p className="mt-4 text-xs text-muted-foreground">
          Hosting and VPS links can be changed here. Clearing a hosting or VPS link is not supported by the
          server yet, so picking None keeps the current link; the domain link can be cleared.
        </p>

        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save changes'}
          </Button>
          <Button variant="outline" asChild>
            <Link href={`/dashboard/mobile-apps/${app.id}`}>Cancel</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
