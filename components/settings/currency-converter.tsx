'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Company } from '@/lib/core/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CURRENCIES } from '@/lib/core/constants';
import { RefreshCw, TrendingUp, Info, Sparkles, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface CurrencyConverterProps {
  company: Company;
  onUpdateRates: (rates: Record<string, number>) => void;
  isLoading?: boolean;
}

export function CurrencyConverter({ company, onUpdateRates, isLoading }: CurrencyConverterProps) {
  // An emptied field is `undefined` (no rate), never 0: a stored 0 used to
  // display as blank and be treated as 1:1 by convertCurrency.
  const [rates, setRates] = useState<Record<string, number | undefined>>(company.exchangeRates || {});
  const [invalidCurrencies, setInvalidCurrencies] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [ratesSource, setRatesSource] = useState<string | null>(null);
  const baseCurrency = company.currency || 'USD';
  const isDirtyRef = useRef(false);

  // Sync from company prop whenever it loads/changes from DB (only if user isn't mid-edit)
  useEffect(() => {
    if (!isDirtyRef.current) {
      setRates(company.exchangeRates || {});
    }
  }, [company.exchangeRates]);

  const handleRateChange = (currency: string, value: string) => {
    isDirtyRef.current = true;
    // Clearing a field removes the rate instead of saving 0.
    if (value.trim() === '') {
      setRates((prev) => {
        const next = { ...prev };
        delete next[currency];
        return next;
      });
    } else {
      const numValue = parseFloat(value);
      setRates((prev) => ({ ...prev, [currency]: Number.isFinite(numValue) ? numValue : undefined }));
    }
    setInvalidCurrencies((prev) => prev.filter((curr) => curr !== currency));
  };

  const handleSave = () => {
    // Refuse to save a zero, negative, or non-finite rate: convertCurrency
    // returns null for those, so persisting one would only produce
    // "rate missing" errors later. Empty fields are simply not saved.
    const invalid = CURRENCIES.filter((curr) => {
      if (curr === baseCurrency) return false;
      const value = rates[curr];
      return value !== undefined && !(value > 0);
    });
    if (invalid.length > 0) {
      setInvalidCurrencies(invalid);
      toast.error(`Exchange rate must be greater than 0 for: ${invalid.join(', ')}. Fix the value or clear the field before saving.`);
      return;
    }
    setInvalidCurrencies([]);
    isDirtyRef.current = false;
    const cleanRates: Record<string, number> = {};
    for (const [curr, value] of Object.entries(rates)) {
      if (value !== undefined) cleanRates[curr] = value;
    }
    onUpdateRates(cleanRates);
  };

  // Fetch live rates and fill the fields. Nothing is saved until Update Rates is pressed,
  // so the user can review and edit any value first.
  const handleGenerate = async () => {
    setIsGenerating(true);
    try {
      const res = await fetch(`/api/exchange-rates?base=${baseCurrency}`);
      const data = (await res.json()) as {
        success?: boolean;
        rates?: Record<string, number>;
        date?: string | null;
        source?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.rates) {
        toast.error(data.error || 'Could not fetch live rates. Check your connection and try again.');
        return;
      }
      isDirtyRef.current = true;
      // Replace the stored rates with the fresh ones: a currency the
      // provider did not return must not keep a stale stored rate.
      setRates({ ...data.rates });
      setRatesSource(data.source ?? null);
      setLastUpdated(data.date ?? new Date().toLocaleString());
      toast.success('Live rates loaded. Review them, edit any value, then press Update Rates to save.');
    } catch {
      toast.error('Could not fetch live rates. Check your connection and try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-5 w-5 text-primary" />
          <h3 className="text-lg font-bold">Exchange Rates</h3>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={handleGenerate}
            disabled={isLoading || isGenerating}
            size="sm"
            variant="outline"
            className="gap-2"
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {isGenerating ? 'Fetching...' : 'Generate Rates'}
          </Button>
          <Button 
            onClick={handleSave} 
            disabled={isLoading || isGenerating}
            size="sm"
            className="gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            Update Rates
          </Button>
        </div>
      </div>

      {lastUpdated && (
        <p className="text-xs text-muted-foreground -mt-3">
          Live rates from {ratesSource ?? 'live provider'} ({lastUpdated}). Edit any value below, then press Update Rates to save.
        </p>
      )}

      <div className="bg-primary/5 border border-primary/10 rounded-xl p-4 flex items-start gap-3">
        <Info className="h-5 w-5 text-primary mt-0.5" />
        <div className="text-sm">
          <p className="font-bold text-primary mb-1 text-xs uppercase tracking-wider">Base Currency: {baseCurrency}</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            These rates are used to calculate prices when switching currencies. 
            For example, if 1 {baseCurrency} = 50.00 EGP, a $10 invoice will show as 500 EGP.
            Press Generate Rates to fill the fields with live market rates, edit any value you want, then press Update Rates to save.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {CURRENCIES.filter(curr => curr !== baseCurrency).map((curr) => (
          <div key={curr} className="space-y-2">
            <div className="flex justify-between items-center px-1">
              <label className="text-sm font-bold text-gray-700">1 {baseCurrency} =</label>
              <span className="text-[10px] font-bold bg-gray-100 px-2 py-0.5 rounded text-gray-500 uppercase tracking-[0.05em]">{curr}</span>
            </div>
            <div className="relative group">
               <Input
                type="number"
                value={rates[curr] ?? ''}
                onChange={(e) => handleRateChange(curr, e.target.value)}
                placeholder="0.00"
                step="0.01"
                min="0"
                className={`pl-3 h-11 font-mono text-base font-semibold group-hover:border-primary/30 transition-all ${invalidCurrencies.includes(curr) ? 'border-destructive' : 'border-gray-200'}`}
                disabled={isLoading}
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold pointer-events-none text-xs">
                {curr}
              </div>
            </div>
            {invalidCurrencies.includes(curr) && (
              <p className="text-xs text-destructive px-1">Rate must be greater than 0, or clear the field to leave it unset.</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
