'use client';

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import type {
  CloudHostingPlan,
  EmailPlan,
  HostingPlan,
  MobileCatalog,
  VPSPlan,
} from '@/lib/core/types';

// Shared editor for the editable plan catalogues (Company.planCatalogs).
// The plan id is stable: it is shown read-only for existing plans and
// generated once for new ones, because subscriptions reference it
// (Subscription.planId) - renaming a plan never breaks the match.

export type EditablePlanKind = 'hosting' | 'cloud' | 'vps' | 'email';
type AnyPlan = HostingPlan | CloudHostingPlan | VPSPlan | EmailPlan;

const KIND_TITLES: Record<EditablePlanKind, string> = {
  hosting: 'Hosting Plan',
  cloud: 'Cloud Hosting Plan',
  vps: 'VPS Plan',
  email: 'Email Plan',
};

function newPlanId(): string {
  return `custom-${Math.random().toString(36).slice(2, 10)}`;
}

function num(value: string, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

interface PlanEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: EditablePlanKind;
  plan: AnyPlan | null;
  onSave: (plan: AnyPlan) => void;
}

export function PlanEditorDialog({ open, onOpenChange, kind, plan, onSave }: PlanEditorDialogProps) {
  const [name, setName] = useState('');
  const [isPopular, setIsPopular] = useState(false);
  const [featuresText, setFeaturesText] = useState('');
  // hosting / cloud
  const [type, setType] = useState<string>('web');
  const [subtitle, setSubtitle] = useState('');
  const [monthly, setMonthly] = useState('');
  const [yearly, setYearly] = useState('');
  const [origMonthly, setOrigMonthly] = useState('');
  const [origYearly, setOrigYearly] = useState('');
  const [resources, setResources] = useState<Record<string, string | boolean>>({});
  // vps
  const [price, setPrice] = useState('');
  const [originalPrice, setOriginalPrice] = useState('');
  const [cpu, setCpu] = useState('');
  const [ram, setRam] = useState('');
  const [storageNum, setStorageNum] = useState('');
  const [bandwidth, setBandwidth] = useState('');
  // email
  const [maxMailboxes, setMaxMailboxes] = useState('');
  const [storageGb, setStorageGb] = useState('');
  const [emailsPerDay, setEmailsPerDay] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(plan?.name ?? '');
    setIsPopular(Boolean(plan?.isPopular));
    setFeaturesText((plan?.features ?? []).join('\n'));
    if (kind === 'hosting' || kind === 'cloud') {
      const p = plan as HostingPlan | CloudHostingPlan | null;
      setType(kind === 'cloud' ? 'cloud' : (p?.type ?? 'web'));
      setSubtitle(kind === 'cloud' ? ((p as CloudHostingPlan | null)?.subtitle ?? '') : '');
      setMonthly(p ? String(p.price.monthly) : '');
      setYearly(p ? String(p.price.yearly) : '');
      setOrigMonthly(p?.originalPrice ? String(p.originalPrice.monthly) : '');
      setOrigYearly(p?.originalPrice ? String(p.originalPrice.yearly) : '');
      setResources(
        p?.resources
          ? { ...(p.resources as Record<string, string | boolean>) }
          : { cpu: '', ram: '', storage: '', bandwidth: '' },
      );
    } else if (kind === 'vps') {
      const p = plan as VPSPlan | null;
      setPrice(p ? String(p.price) : '');
      setOriginalPrice(p?.originalPrice != null ? String(p.originalPrice) : '');
      setCpu(p ? String(p.cpu) : '');
      setRam(p ? String(p.ram) : '');
      setStorageNum(p ? String(p.storage) : '');
      setBandwidth(p?.bandwidth ?? '');
    } else {
      const p = plan as EmailPlan | null;
      setPrice(p ? String(p.price) : '');
      setOriginalPrice(p?.originalPrice != null ? String(p.originalPrice) : '');
      setMaxMailboxes(p ? String(p.maxMailboxes) : '');
      setStorageGb(p ? String(p.storage) : '');
      setEmailsPerDay(p ? String(p.emailsPerDay) : '');
    }
  }, [open, kind, plan]);

  // Linked prices (x12 everywhere): the two fields complete each other
  // in BOTH directions - typing a monthly price fills its yearly partner
  // as monthly x 12, and typing a yearly price fills its monthly partner
  // as yearly / 12 (rounded to cents). The field being typed always
  // keeps its exact value; only the partner is derived. Clearing either
  // field clears both.
  const handleMonthly = (value: string) => {
    setMonthly(value);
    if (value === '') { setYearly(''); return; }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) setYearly(String(round2(parsed * 12)));
  };
  const handleYearly = (value: string) => {
    setYearly(value);
    if (value === '') { setMonthly(''); return; }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) setMonthly(String(round2(parsed / 12)));
  };
  const handleOrigMonthly = (value: string) => {
    setOrigMonthly(value);
    if (value === '') { setOrigYearly(''); return; }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) setOrigYearly(String(round2(parsed * 12)));
  };
  const handleOrigYearly = (value: string) => {
    setOrigYearly(value);
    if (value === '') { setOrigMonthly(''); return; }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) setOrigMonthly(String(round2(parsed / 12)));
  };

  const handleSave = () => {
    const features = featuresText.split('\n').map((f) => f.trim()).filter(Boolean);
    const base = { id: plan?.id ?? newPlanId(), name: name.trim(), features, isPopular };
    if (kind === 'hosting' || kind === 'cloud') {
      const prev = (plan as HostingPlan | CloudHostingPlan | null) ?? undefined;
      const monthlyNum = num(monthly);
      const yearlyNum = num(yearly);
      const hasOriginal = origMonthly.trim() !== '' || origYearly.trim() !== '';
      const built = {
        ...prev,
        ...base,
        type: kind === 'cloud' ? ('cloud' as const) : (type as HostingPlan['type']),
        price: { monthly: monthlyNum, yearly: yearlyNum },
        originalPrice: hasOriginal
          ? { monthly: num(origMonthly, monthlyNum), yearly: num(origYearly, yearlyNum) }
          : prev?.originalPrice,
        resources,
      };
      if (kind === 'cloud') {
        onSave({ ...(built as CloudHostingPlan), subtitle: subtitle.trim() || undefined });
      } else {
        onSave(built as HostingPlan);
      }
    } else if (kind === 'vps') {
      const prev = (plan as VPSPlan | null) ?? undefined;
      onSave({
        ...prev,
        ...base,
        price: num(price),
        originalPrice: originalPrice.trim() !== '' ? num(originalPrice) : prev?.originalPrice,
        cpu: num(cpu),
        ram: num(ram),
        storage: num(storageNum),
        bandwidth: bandwidth.trim(),
      } as VPSPlan);
    } else {
      const prev = (plan as EmailPlan | null) ?? undefined;
      const perDayTrimmed = emailsPerDay.trim();
      const perDayNum = Number(perDayTrimmed);
      onSave({
        ...prev,
        ...base,
        price: num(price),
        originalPrice: originalPrice.trim() !== '' ? num(originalPrice) : prev?.originalPrice,
        maxMailboxes: num(maxMailboxes),
        storage: num(storageGb),
        emailsPerDay: perDayTrimmed !== '' && Number.isFinite(perDayNum) ? perDayNum : (perDayTrimmed || 0),
      } as EmailPlan);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{plan ? 'Edit' : 'Add'} {KIND_TITLES[kind]}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Plan Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Business" />
          </div>

          {kind === 'hosting' && (
            <div className="space-y-1.5">
              <Label>Type</Label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="web">Web</option>
                <option value="wordpress">WordPress</option>
                <option value="node">Node.js</option>
                <option value="cloud">Cloud</option>
              </select>
            </div>
          )}

          {kind === 'cloud' && (
            <div className="space-y-1.5">
              <Label>Subtitle</Label>
              <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
            </div>
          )}

          {(kind === 'hosting' || kind === 'cloud') && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Monthly Price</Label>
                  <Input type="number" min="0" step="0.01" value={monthly} onChange={(e) => handleMonthly(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Yearly Price</Label>
                  <Input type="number" min="0" step="0.01" value={yearly} onChange={(e) => handleYearly(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Original Monthly (optional)</Label>
                  <Input type="number" min="0" step="0.01" value={origMonthly} onChange={(e) => handleOrigMonthly(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Original Yearly (optional)</Label>
                  <Input type="number" min="0" step="0.01" value={origYearly} onChange={(e) => handleOrigYearly(e.target.value)} />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Resources</Label>
                {Object.entries(resources).map(([key, value]) => (
                  <div key={key} className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-24 shrink-0 capitalize">{key}</span>
                    {typeof value === 'boolean' ? (
                      <Checkbox
                        checked={value}
                        onCheckedChange={(checked) =>
                          setResources((prev) => ({ ...prev, [key]: Boolean(checked) }))
                        }
                      />
                    ) : (
                      <Input
                        value={String(value)}
                        onChange={(e) => setResources((prev) => ({ ...prev, [key]: e.target.value }))}
                      />
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {kind === 'vps' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Price /mo</Label>
                <Input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Original Price (optional)</Label>
                <Input type="number" min="0" step="0.01" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>CPU Cores</Label>
                <Input type="number" min="0" value={cpu} onChange={(e) => setCpu(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>RAM (GB)</Label>
                <Input type="number" min="0" value={ram} onChange={(e) => setRam(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Storage (GB)</Label>
                <Input type="number" min="0" value={storageNum} onChange={(e) => setStorageNum(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Bandwidth</Label>
                <Input value={bandwidth} onChange={(e) => setBandwidth(e.target.value)} placeholder="e.g. 4 TB" />
              </div>
            </div>
          )}

          {kind === 'email' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Price /mo</Label>
                <Input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Original Price (optional)</Label>
                <Input type="number" min="0" step="0.01" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Max Mailboxes</Label>
                <Input type="number" min="0" value={maxMailboxes} onChange={(e) => setMaxMailboxes(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Storage (GB)</Label>
                <Input type="number" min="0" value={storageGb} onChange={(e) => setStorageGb(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Emails Per Day</Label>
                <Input value={emailsPerDay} onChange={(e) => setEmailsPerDay(e.target.value)} placeholder="e.g. 500 or Unlimited" />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Features (one per line)</Label>
            <Textarea
              value={featuresText}
              onChange={(e) => setFeaturesText(e.target.value)}
              rows={5}
            />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isPopular} onCheckedChange={(checked) => setIsPopular(Boolean(checked))} />
            Most Popular (featured)
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={!name.trim()}>Save Plan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Mobile tier editor (the 3 tiers are fixed by the MobileApp enum; only
// display names and prices are editable) ─────────────────────────────────────

interface MobileTierEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalog: MobileCatalog;
  onSave: (catalog: MobileCatalog) => void;
}

export function MobileTierEditorDialog({ open, onOpenChange, catalog, onSave }: MobileTierEditorDialogProps) {
  const [tiers, setTiers] = useState<MobileCatalog['tiers']>({});
  useEffect(() => {
    if (open) {
      setTiers(JSON.parse(JSON.stringify(catalog.tiers)) as MobileCatalog['tiers']);
    }
  }, [open, catalog]);

  // Tier prices are linked in BOTH directions (same rule as the
  // dual-price plans): monthly fills yearly as x12, yearly fills
  // monthly as /12.
  const setTier = (key: string, field: 'name' | 'monthly' | 'yearly', value: string) => {
    setTiers((prev) => {
      const tier = { ...prev[key] };
      if (field === 'name') {
        tier.name = value;
      } else if (field === 'monthly') {
        tier.monthly = num(value);
        tier.yearly = round2(tier.monthly * 12);
      } else {
        tier.yearly = num(value);
        tier.monthly = round2(tier.yearly / 12);
      }
      return { ...prev, [key]: tier };
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Mobile App Tier Pricing</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {Object.entries(tiers).map(([key, tier]) => (
            <div key={key} className="space-y-2 border rounded-lg p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{key}</p>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label>Display Name</Label>
                  <Input value={tier.name} onChange={(e) => setTier(key, 'name', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Monthly</Label>
                  <Input type="number" min="0" step="0.01" value={String(tier.monthly)} onChange={(e) => setTier(key, 'monthly', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Yearly</Label>
                  <Input type="number" min="0" step="0.01" value={String(tier.yearly)} onChange={(e) => setTier(key, 'yearly', e.target.value)} />
                </div>
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Tiers are fixed (Basic / Pro / Enterprise); only names and prices can change.
            Existing apps keep the price they were created with.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => { onSave({ tiers }); onOpenChange(false); }}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
