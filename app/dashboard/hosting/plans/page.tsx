'use client';

import { useState } from 'react';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlanEditorDialog } from '@/components/shared/plan-editor-dialog';
import { ConfirmDeleteDialog } from '@/components/shared/confirm-delete-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { HostingPlan, CloudHostingPlan } from '@/lib/core/types';
import {
  CheckCircle2,
  HardDrive,
  Cpu,
  Database,
  Globe,
  Server,
  Cloud,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-react';

// Editable catalogue: plans start from the built-in defaults in
// lib/core/constants.ts (HOSTING_PLANS / CLOUD_HOSTING_PLANS) and any edits
// are saved per company in Company.planCatalogs via the plans actions.
// Existing subscriptions keep the price/name they were created with.

// ─── Web Hosting Plans Section ────────────────────────────────────────────────

function WebHostingPlansSection() {
  const { hostingPlans, updateHostingPlans } = useInvoiceData();
  const plans: HostingPlan[] = hostingPlans ?? [];
  const [editing, setEditing] = useState<HostingPlan | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleting, setDeleting] = useState<HostingPlan | null>(null);

  const handleSave = (plan: HostingPlan) => {
    updateHostingPlans(
      plans.some((p) => p.id === plan.id)
        ? plans.map((p) => (p.id === plan.id ? plan : p))
        : [...plans, plan],
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">
            Web Hosting Plans
          </h2>
          <p className="text-muted-foreground text-sm mt-0.5">Shared hosting plans for websites and WordPress.</p>
        </div>
        <Button onClick={() => { setEditing(null); setEditorOpen(true); }} className="gap-2">
          <Plus size={15} /> Add Plan
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {plans.map((plan) => (
          <Card key={plan.id} className={`p-6 border-2 flex flex-col gap-5 relative shadow-sm ${plan.isPopular ? 'border-primary/40' : 'border-border/50'}`}>
            {plan.isPopular && (
              <Badge className="absolute -top-3 left-4 bg-foreground text-background">MOST POPULAR</Badge>
            )}

            <div className="absolute top-3 right-3 flex gap-1">
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditing(plan); setEditorOpen(true); }}>
                <Pencil size={13} />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setDeleting(plan)}>
                <Trash2 size={13} />
              </Button>
            </div>

            {/* Plan Name */}
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Plan Name</p>
              <p className="font-bold text-lg">{plan.name}</p>
            </div>

            {/* Pricing */}
            <div className="grid grid-cols-2 gap-3 pb-4 border-b border-border/50">
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Original Price</p>
                <p className="text-muted-foreground line-through">${(plan.originalPrice?.monthly ?? plan.price.monthly).toFixed(2)}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Sale Price /mo</p>
                <p className="font-bold">${plan.price.monthly.toFixed(2)}</p>
              </div>
            </div>

            {/* Resources */}
            <div className="grid grid-cols-2 gap-4 border-b border-border/50 pb-4">
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Cpu size={12} /> CPU
                </p>
                <p className="text-sm font-medium">{plan.resources.cpu}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Database size={12} /> RAM
                </p>
                <p className="text-sm font-medium">{plan.resources.ram}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <HardDrive size={12} /> Storage
                </p>
                <p className="text-sm font-medium">{plan.resources.storage}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Globe size={12} /> Bandwidth
                </p>
                <p className="text-sm font-medium">{plan.resources.bandwidth || 'Unlimited'}</p>
              </div>
            </div>

            {/* Features */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Features</p>
              <div className="space-y-2 max-h-32 overflow-y-auto pr-1">
                {plan.features.map((feature, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-foreground/40 shrink-0" />
                    <span className="text-sm">{feature}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-auto pt-6 border-t border-border/50">
              {plan.isPopular && (
                <p className="w-full text-center text-[10px] font-bold uppercase tracking-widest px-3 py-2 rounded-full bg-foreground text-background">
                  Featured Plan
                </p>
              )}
            </div>
          </Card>
        ))}
        {plans.length === 0 && (
          <div className="lg:col-span-3 py-20 text-center border-2 border-dashed rounded-2xl flex flex-col items-center gap-4">
            <HardDrive size={40} className="text-muted-foreground opacity-20" />
            <div>
              <h3 className="font-bold text-lg">No Web Hosting Plans</h3>
              <p className="text-muted-foreground">No plans yet. Add your first plan.</p>
            </div>
          </div>
        )}
      </div>

      <PlanEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        kind="hosting"
        plan={editing}
        onSave={(plan) => handleSave(plan as HostingPlan)}
      />
      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        onConfirm={() => {
          if (deleting) updateHostingPlans(plans.filter((p) => p.id !== deleting.id));
          setDeleting(null);
        }}
        title={`Delete plan "${deleting?.name ?? ''}"?`}
        description="The plan will be removed from the catalogue. Existing subscriptions keep the plan name and price they were created with."
      />
    </div>
  );
}

// ─── Cloud Hosting Plans Section ──────────────────────────────────────────────

function CloudHostingPlansSection() {
  const { cloudHostingPlans, updateCloudHostingPlans } = useInvoiceData();
  const plans: CloudHostingPlan[] = cloudHostingPlans ?? [];
  const [editing, setEditing] = useState<CloudHostingPlan | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleting, setDeleting] = useState<CloudHostingPlan | null>(null);

  const handleSave = (plan: CloudHostingPlan) => {
    updateCloudHostingPlans(
      plans.some((p) => p.id === plan.id)
        ? plans.map((p) => (p.id === plan.id ? plan : p))
        : [...plans, plan],
    );
  };

  const cloudResourceFields = [
    { key: 'cpu', label: 'CPU Cores', icon: Cpu },
    { key: 'ram', label: 'RAM', icon: Database },
    { key: 'storage', label: 'Storage', icon: HardDrive },
    { key: 'inodes', label: 'Inodes', icon: Server },
    { key: 'phpWorkers', label: 'PHP Workers', icon: Server },
    { key: 'websites', label: 'Websites', icon: Globe },
    { key: 'nodeApps', label: 'Node.js Apps', icon: Globe },
  ] as const;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">
            Cloud Hosting Plans
          </h2>
          <p className="text-muted-foreground text-sm mt-0.5">Dedicated cloud tiers with full resource control and scalability.</p>
        </div>
        <Button onClick={() => { setEditing(null); setEditorOpen(true); }} className="gap-2">
          <Plus size={15} /> Add Plan
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {plans.map((plan) => (
          <Card key={plan.id} className={`p-6 border-2 flex flex-col gap-5 relative shadow-sm ${plan.isPopular ? 'border-violet-400/60' : 'border-border/50'}`}>
            {plan.isPopular && (
              <Badge className="absolute -top-3 left-4 bg-violet-600 text-white">MOST POPULAR</Badge>
            )}

            <div className="absolute top-3 right-3 flex gap-1">
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditing(plan); setEditorOpen(true); }}>
                <Pencil size={13} />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setDeleting(plan)}>
                <Trash2 size={13} />
              </Button>
            </div>

            {/* Name & Subtitle */}
            <div className="space-y-2">
              <div className="space-y-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Plan Name</p>
                <p className="font-bold text-base">{plan.name}</p>
              </div>
              {plan.subtitle ? (
                <p className="text-sm text-muted-foreground">{plan.subtitle}</p>
              ) : null}
            </div>

            {/* Pricing */}
            <div className="grid grid-cols-2 gap-3 pb-4 border-b border-border/50">
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Original Price</p>
                <p className="text-muted-foreground line-through">${(plan.originalPrice?.monthly ?? plan.price.monthly).toFixed(2)}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Sale /mo</p>
                <p className="font-black text-base">${plan.price.monthly.toFixed(2)}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Discount %</p>
                <p className="text-sm font-medium">{plan.discount ?? 0}%</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Free Months</p>
                <p className="text-sm font-medium">{plan.freeMonths ?? 0}</p>
              </div>
            </div>

            {/* Resources */}
            <div className="space-y-2.5 pb-4 border-b border-border/50">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5"><Cpu size={12} /> Resources</p>
              {cloudResourceFields.map(({ key, label }) => (
                <div key={key} className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground font-bold w-24 shrink-0">{label}</span>
                  <span className="text-xs">{String(plan.resources[key] ?? '')}</span>
                </div>
              ))}
            </div>

            {/* Features */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Features</p>
              <div className="space-y-1.5">
                {plan.features.map((feature, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-violet-400 shrink-0" />
                    <span className="text-xs">{feature}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-auto pt-6 border-t border-border/50">
              <div className="flex flex-col gap-1.5 mb-4 p-3 bg-muted/30 rounded-xl">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground font-medium">Monthly Total</span>
                  <span className="font-bold underline decoration-dotted text-foreground">${plan.price.monthly.toFixed(2)} /mo</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground font-medium">Yearly Total</span>
                  <span className="font-bold text-foreground">
                    ${(plan.price.monthly * (12 - (plan.freeMonths || 0))).toFixed(2)} /yr
                  </span>
                </div>
              </div>

              {plan.isPopular && (
                <p className="w-full text-center text-[10px] font-bold uppercase tracking-widest px-3 py-2 rounded-full bg-violet-600 text-white">
                  Featured Plan
                </p>
              )}
            </div>
          </Card>
        ))}
        {plans.length === 0 && (
          <div className="lg:col-span-3 py-20 text-center border-2 border-dashed rounded-2xl flex flex-col items-center gap-4">
            <Cloud size={40} className="text-muted-foreground opacity-20" />
            <div>
              <h3 className="font-bold text-lg">No Cloud Hosting Plans</h3>
              <p className="text-muted-foreground">No plans yet. Add your first plan.</p>
            </div>
          </div>
        )}
      </div>

      <PlanEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        kind="cloud"
        plan={editing}
        onSave={(plan) => handleSave(plan as CloudHostingPlan)}
      />
      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        onConfirm={() => {
          if (deleting) updateCloudHostingPlans(plans.filter((p) => p.id !== deleting.id));
          setDeleting(null);
        }}
        title={`Delete plan "${deleting?.name ?? ''}"?`}
        description="The plan will be removed from the catalogue. Existing subscriptions keep the plan name and price they were created with."
      />
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function HostingPlansPage() {
  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500 pb-12">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Hosting Plans</h1>
        <p className="text-muted-foreground mt-1">Pricing, resources and features for all hosting services</p>
      </div>

      <Card className="p-4 border-dashed bg-muted/20">
        <p className="text-sm text-muted-foreground">
          Editable catalogue. Plans start from the built-in defaults and your changes are saved
          to your company and used for new hosting. Existing subscriptions keep the price and
          plan name they were created with.
        </p>
      </Card>

      <Tabs defaultValue="web" className="w-full">
        <TabsList className="mb-6 h-11">
          <TabsTrigger value="web" className="gap-2 px-6">
            <HardDrive size={15} /> Web Hosting
          </TabsTrigger>
          <TabsTrigger value="cloud" className="gap-2 px-6">
            <Cloud size={15} /> Cloud Hosting
          </TabsTrigger>
        </TabsList>

        <TabsContent value="web">
          <WebHostingPlansSection />
        </TabsContent>

        <TabsContent value="cloud">
          <CloudHostingPlansSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}
