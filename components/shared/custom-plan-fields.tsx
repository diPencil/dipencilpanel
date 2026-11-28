'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface CustomPlanValue {
  name: string;
  /** Single-price variant (websites, emails). */
  price: string;
  /** Dual-price variant (hosting, VPS). */
  monthlyPrice: string;
  yearlyPrice: string;
}

export const emptyCustomPlan: CustomPlanValue = {
  name: '',
  price: '',
  monthlyPrice: '',
  yearlyPrice: '',
};

/**
 * Shared "custom plan" fields (custom-plans rollout): a free plan name
 * plus price inputs. Every plan module's server schema already accepts a
 * free planName string (mobile apps are the exception and are handled
 * separately), so a custom plan is simply another name + price, and
 * renewals reuse the stored price automatically.
 */
export function CustomPlanFields({
  variant,
  value,
  onChange,
}: {
  variant: 'single' | 'dual';
  value: CustomPlanValue;
  onChange: (next: CustomPlanValue) => void;
}) {
  const set = (patch: Partial<CustomPlanValue>) => onChange({ ...value, ...patch });
  // Dual variant: the two fields complete each other in BOTH directions
  // - monthly fills yearly as monthly x 12, yearly fills monthly as
  // yearly / 12 (rounded to cents). The field being typed keeps its
  // exact value; clearing either field clears both.
  const handleMonthly = (next: string) => {
    if (next === '') {
      set({ monthlyPrice: '', yearlyPrice: '' });
      return;
    }
    const parsed = Number(next);
    set({
      monthlyPrice: next,
      yearlyPrice: Number.isFinite(parsed)
        ? String(Math.round(parsed * 12 * 100) / 100)
        : value.yearlyPrice,
    });
  };
  const handleYearly = (next: string) => {
    if (next === '') {
      set({ monthlyPrice: '', yearlyPrice: '' });
      return;
    }
    const parsed = Number(next);
    set({
      yearlyPrice: next,
      monthlyPrice: Number.isFinite(parsed)
        ? String(Math.round((parsed / 12) * 100) / 100)
        : value.monthlyPrice,
    });
  };
  return (
    <div className="space-y-3">
      <div>
        <Label>Plan Name *</Label>
        <Input
          className="mt-1.5"
          placeholder="e.g. Custom Growth"
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      {variant === 'dual' ? (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Monthly Price *</Label>
            <Input
              className="mt-1.5"
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={value.monthlyPrice}
              onChange={(e) => handleMonthly(e.target.value)}
            />
          </div>
          <div>
            <Label>Yearly Price *</Label>
            <Input
              className="mt-1.5"
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={value.yearlyPrice}
              onChange={(e) => handleYearly(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <div>
          <Label>Price *</Label>
          <Input
            className="mt-1.5"
            type="number"
            min="0"
            step="0.01"
            placeholder="0.00"
            value={value.price}
            onChange={(e) => set({ price: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}
