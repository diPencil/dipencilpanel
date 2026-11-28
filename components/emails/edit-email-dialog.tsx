'use client';

import React, { useEffect, useId, useState } from 'react';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import type { Domain, Email } from '@/lib/core/types';

function toInputDate(value: string | null | undefined): string {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface EditEmailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email: Email | null;
  domains: Domain[];
}

export function EditEmailDialog({ open, onOpenChange, email, domains }: EditEmailDialogProps) {
  const id = useId();
  const { updateEmail } = useInvoiceData();

  const [handle, setHandle] = useState('');
  const [domainId, setDomainId] = useState('');
  const [storage, setStorage] = useState('');
  const [status, setStatus] = useState<Email['status']>('active');
  const [expiryDate, setExpiryDate] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!email) return;
    setHandle(email.name ?? '');
    setDomainId(email.domainId ?? '');
    setStorage(String(email.storage ?? ''));
    setStatus(email.status ?? 'active');
    setExpiryDate(toInputDate(email.expiryDate));
  }, [email, open]);

  const handleSave = () => {
    if (!email) return;
    if (!handle.trim()) {
      toast.error('Email handle is required');
      return;
    }
    // The server rejects an email without a domain, so the picker is required.
    if (!domainId) {
      toast.error('Please select a domain for this mailbox');
      return;
    }
    const storageValue = parseFloat(storage);
    if (Number.isNaN(storageValue) || storageValue < 0) {
      toast.error('Storage must be a number of GB, 0 or more');
      return;
    }
    const domain = domains.find((d) => d.id === domainId);
    if (!domain) {
      toast.error('Selected domain was not found');
      return;
    }
    setSaving(true);
    try {
      // Pass the domain name too so the row stays consistent in this
      // session; the server re-syncs it from the Domain row anyway.
      updateEmail(email.id, {
        name: handle.trim(),
        domain: `${domain.name}${domain.tld}`,
        domainId,
        storage: storageValue,
        status,
        ...(expiryDate ? { expiryDate: new Date(expiryDate).toISOString() } : {}),
      });
      toast.success('Mailbox updated');
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  if (!email) return null;

  const selectedDomain = domains.find((d) => d.id === domainId);
  const selectedDomainFqdn = selectedDomain ? `${selectedDomain.name}${selectedDomain.tld}` : 'domain';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit mailbox</DialogTitle>
          <DialogDescription>{email.name}@{email.domain}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-handle`}>Email handle</Label>
            <div className="flex items-center gap-2">
              <Input id={`${id}-handle`} value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="e.g. info, sales" />
              <span className="text-muted-foreground font-semibold px-1">
                @{selectedDomainFqdn}
              </span>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-domain`}>Domain (required)</Label>
            <Select value={domainId || 'none'} onValueChange={(v) => setDomainId(v === 'none' ? '' : v)}>
              <SelectTrigger id={`${id}-domain`}>
                <SelectValue placeholder="Select domain" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Select domain</SelectItem>
                {domains.filter((d) => d.clientId === email.clientId).map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}{d.tld}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-storage`}>Storage (GB)</Label>
              <Input id={`${id}-storage`} type="number" min="0" step="0.5" value={storage} onChange={(e) => setStorage(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-expiry`}>Expiry date</Label>
              <Input
                id={`${id}-expiry`}
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-status`}>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as Email['status'])}>
              <SelectTrigger id={`${id}-status`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
