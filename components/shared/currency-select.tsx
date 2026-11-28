'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CURRENCIES } from '@/lib/core/constants';

/**
 * The one currency dropdown (currencies rollout): every currency picker
 * renders the shared master list from lib/core/constants. Until the
 * per-company enabled set lands (schema-gated), all companies see the
 * full master list. A stored value outside the list is rendered as an
 * extra option so it is never silently rewritten.
 */
export function CurrencySelect({
  value,
  onValueChange,
  disabled,
  triggerClassName,
  placeholder = 'Select currency',
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  triggerClassName?: string;
  placeholder?: string;
}) {
  const extra =
    value && !(CURRENCIES as readonly string[]).includes(value) ? value : null;
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger className={triggerClassName}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {extra && (
          <SelectItem value={extra}>{extra} (not in list)</SelectItem>
        )}
        {CURRENCIES.map((curr) => (
          <SelectItem key={curr} value={curr}>
            {curr}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
