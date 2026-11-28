'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useInvoiceData } from '@/context/InvoiceContext';
import type { Invoice, Payment } from '@/lib/core/types';
import { formatCurrency, formatInvoiceNumber } from '@/lib/core/formatting';

interface RecordPaymentDialogProps {
  invoice: Invoice | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function todayInputValue(): string {
  return new Date().toISOString().slice(0, 10);
}

export function RecordPaymentDialog({ invoice, open, onOpenChange }: RecordPaymentDialogProps) {
  const { payments, addPayment, getClient } = useInvoiceData();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Payment['method']>('card');
  const [date, setDate] = useState(todayInputValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const paidAmount = useMemo(() => {
    if (!invoice) return 0;
    return payments
      .filter((p) => p.invoiceId === invoice.id && p.status === 'completed')
      .reduce((sum, p) => sum + p.amount, 0);
  }, [payments, invoice]);

  const remaining = invoice ? Math.max(0, Math.round((invoice.total - paidAmount) * 100) / 100) : 0;

  useEffect(() => {
    if (open) {
      setAmount('');
      setMethod('card');
      setDate(todayInputValue());
      setNotes('');
      setError('');
    }
  }, [open, invoice?.id]);

  if (!invoice) return null;

  const parsedAmount = Number(amount);
  const amountError =
    amount.trim() === ''
      ? ''
      : !Number.isFinite(parsedAmount) || parsedAmount <= 0
        ? 'Enter an amount greater than zero.'
        : parsedAmount > remaining + 0.005
          ? `Amount is more than the remaining balance of ${formatCurrency(remaining, invoice.currency)}.`
          : '';

  const handleSubmit = () => {
    if (amountError) {
      setError(amountError);
      return;
    }
    if (amount.trim() === '') {
      setError('Enter an amount greater than zero.');
      return;
    }
    const client = getClient(invoice.clientId);
    addPayment({
      clientId: invoice.clientId,
      clientName: client?.name ?? '',
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      amount: Math.round(parsedAmount * 100) / 100,
      currency: invoice.currency,
      method,
      date: date || todayInputValue(),
      status: 'completed',
      notes: notes.trim() ? notes.trim() : undefined,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            Record a payment against {formatInvoiceNumber(invoice.number)}. Remaining balance:{' '}
            <strong>{formatCurrency(remaining, invoice.currency)}</strong>
            {paidAmount > 0 && (
              <> (already paid {formatCurrency(paidAmount, invoice.currency)})</>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="record-payment-amount">Amount ({invoice.currency})</Label>
            <Input
              id="record-payment-amount"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              max={remaining}
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError('');
              }}
            />
            {amountError && <p className="text-xs text-destructive mt-1">{amountError}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="record-payment-method">Method</Label>
            <select
              id="record-payment-method"
              value={method}
              onChange={(e) => setMethod(e.target.value as Payment['method'])}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <option value="card">Card</option>
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank transfer</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="record-payment-date">Date</Label>
            <Input
              id="record-payment-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="record-payment-notes">Notes <span className="font-normal normal-case">(optional)</span></Label>
            <Input
              id="record-payment-notes"
              type="text"
              placeholder="e.g. First instalment"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={amount.trim() === '' || amountError !== ''}>
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
