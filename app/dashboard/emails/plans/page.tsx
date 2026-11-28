'use client';

import { useState } from 'react';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlanEditorDialog } from '@/components/shared/plan-editor-dialog';
import { ConfirmDeleteDialog } from '@/components/shared/confirm-delete-dialog';
import type { EmailPlan } from '@/lib/core/types';
import {
  CheckCircle2,
  HardDrive,
  Users,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-react';

// Editable catalogue: plans start from the built-in defaults in
// context/InvoiceContext.tsx and edits are saved per company in
// Company.planCatalogs via the plans actions. Existing subscriptions
// keep the price/name they were created with.
export default function EmailPlansPage() {
  const { emailPlans, updateEmailPlans } = useInvoiceData();
  const plans: EmailPlan[] = emailPlans ?? [];
  const [editing, setEditing] = useState<EmailPlan | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleting, setDeleting] = useState<EmailPlan | null>(null);

  const handleSave = (plan: EmailPlan) => {
    updateEmailPlans(
      plans.some((p) => p.id === plan.id)
        ? plans.map((p) => (p.id === plan.id ? plan : p))
        : [...plans, plan],
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500 pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Email Plans</h1>
          <p className="text-muted-foreground mt-1">Pricing, limits and features for email services</p>
        </div>
        <Button onClick={() => { setEditing(null); setEditorOpen(true); }} className="gap-2">
          <Plus size={15} /> Add Plan
        </Button>
      </div>

      <Card className="p-4 border-dashed bg-muted/20">
        <p className="text-sm text-muted-foreground">
          Editable catalogue. Plans start from the built-in defaults and your changes are saved
          to your company. Existing subscriptions keep the price and plan name they were created with.
        </p>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mt-4">
        {plans.map((plan) => (
          <Card key={plan.id} className={`p-6 border-2 flex flex-col gap-6 relative shadow-sm ${plan.isPopular ? 'border-foreground/20' : 'border-border/50'}`}>
            {plan.isPopular && (
              <Badge className="absolute -top-3 left-4 bg-foreground text-background">POPULAR PLAN</Badge>
            )}

            <div className="absolute top-3 right-3 flex gap-1">
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditing(plan); setEditorOpen(true); }}>
                <Pencil size={13} />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setDeleting(plan)}>
                <Trash2 size={13} />
              </Button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Plan Name</p>
                <p className="font-bold text-lg">{plan.name}</p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Original Price</p>
                  <p className="text-muted-foreground line-through">${(plan.originalPrice ?? plan.price).toFixed(2)}</p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Sale Price /mo</p>
                  <p className="text-xl font-black">${plan.price.toFixed(2)}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pb-4 border-b border-border/50">
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Users size={12} /> Max Mailboxes
                </p>
                <p className="text-sm font-medium">{plan.maxMailboxes}</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <HardDrive size={12} /> Storage (GB)
                </p>
                <p className="text-sm font-medium">{plan.storage}</p>
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Features List</p>
              <div className="space-y-2">
                {plan.features.map((feature, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-foreground/40 shrink-0" />
                    <span className="text-sm">{feature}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-auto pt-6 border-t border-border/50">
              <div className="flex flex-col gap-1.5 mb-4 p-3 bg-muted/30 rounded-xl">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground font-medium">Monthly Total</span>
                  <span className="font-bold underline decoration-dotted text-foreground">${plan.price.toFixed(2)} /mo</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground font-medium">Yearly Total</span>
                  <span className="font-bold text-foreground">${(plan.price * 12).toFixed(2)} /yr</span>
                </div>
              </div>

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
            <Users size={40} className="text-muted-foreground opacity-20" />
            <div>
              <h3 className="font-bold text-lg">No Email Plans Found</h3>
              <p className="text-muted-foreground">No plans yet. Add your first plan.</p>
            </div>
          </div>
        )}
      </div>

      <PlanEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        kind="email"
        plan={editing}
        onSave={(plan) => handleSave(plan as EmailPlan)}
      />
      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        onConfirm={() => {
          if (deleting) updateEmailPlans(plans.filter((p) => p.id !== deleting.id));
          setDeleting(null);
        }}
        title={`Delete plan "${deleting?.name ?? ''}"?`}
        description="The plan will be removed from the catalogue. Existing subscriptions keep the plan name and price they were created with. Domains whose plan no longer exists fall back to the default mailbox limit (10)."
      />
    </div>
  );
}
