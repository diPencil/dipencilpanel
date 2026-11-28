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
import type { Domain, VPS } from '@/lib/core/types';

function toInputDate(value: string | null | undefined): string {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Location / OS / IP have no columns; the create flow packs them into the
// free-text notes field as "Location: X; OS: Y; IP: Z". Parse and repack
// with the same shape, keeping any other notes segments untouched.
function parseNoteValue(notes: string | null | undefined, key: string): string {
  if (!notes) return '';
  const match = notes.match(new RegExp(`${key}:\\s*([^;]+)`));
  return match ? match[1].trim() : '';
}

function withNoteValue(notes: string, key: string, value: string): string {
  const parts = notes.split(';').map((s) => s.trim()).filter(Boolean);
  const kept = parts.filter((p) => !p.toLowerCase().startsWith(`${key.toLowerCase()}:`));
  const trimmed = value.trim();
  if (trimmed) kept.push(`${key}: ${trimmed}`);
  return kept.join('; ');
}

export interface EditVpsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vps: VPS | null;
  domains: Domain[];
}

export function EditVpsDialog({ open, onOpenChange, vps, domains }: EditVpsDialogProps) {
  const id = useId();
  const { updateVPS } = useInvoiceData();

  const [name, setName] = useState('');
  const [planName, setPlanName] = useState('');
  const [ram, setRam] = useState('');
  const [storage, setStorage] = useState('');
  const [cpu, setCpu] = useState('');
  const [status, setStatus] = useState<VPS['status']>('active');
  const [expiryDate, setExpiryDate] = useState('');
  const [domainId, setDomainId] = useState('');
  const [location, setLocation] = useState('');
  const [os, setOs] = useState('');
  const [ip, setIp] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!vps) return;
    setName(vps.name ?? '');
    setPlanName(vps.planName ?? '');
    setRam(String(vps.ram ?? ''));
    setStorage(String(vps.storage ?? ''));
    setCpu(String(vps.cpu ?? ''));
    setStatus(vps.status ?? 'active');
    setExpiryDate(toInputDate(vps.expiryDate));
    setDomainId(vps.domainId ?? '');
    setLocation(parseNoteValue(vps.notes, 'Location'));
    setOs(parseNoteValue(vps.notes, 'OS'));
    setIp(parseNoteValue(vps.notes, 'IP'));
  }, [vps, open]);

  const handleSave = () => {
    if (!vps) return;
    if (!name.trim()) {
      toast.error('VPS name is required');
      return;
    }
    if (!planName.trim()) {
      toast.error('Plan name is required');
      return;
    }
    const ramValue = parseInt(ram, 10);
    const storageValue = parseInt(storage, 10);
    const cpuValue = parseInt(cpu, 10);
    if (Number.isNaN(ramValue) || Number.isNaN(storageValue) || Number.isNaN(cpuValue)) {
      toast.error('RAM, storage and CPU must be whole numbers');
      return;
    }
    setSaving(true);
    try {
      const notes = withNoteValue(
        withNoteValue(withNoteValue(vps.notes ?? '', 'Location', location), 'OS', os),
        'IP',
        ip,
      );
      updateVPS(vps.id, {
        name: name.trim(),
        planName: planName.trim(),
        ram: ramValue,
        storage: storageValue,
        cpu: cpuValue,
        status,
        ...(expiryDate ? { expiryDate: new Date(expiryDate).toISOString() } : {}),
        notes,
        domainId: domainId || null,
      });
      toast.success('VPS updated');
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  if (!vps) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit VPS</DialogTitle>
          <DialogDescription>{vps.name}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-plan`}>Plan name</Label>
            <Input id={`${id}-plan`} value={planName} onChange={(e) => setPlanName(e.target.value)} />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-cpu`}>CPU (vCPU)</Label>
              <Input id={`${id}-cpu`} type="number" min="0" step="1" value={cpu} onChange={(e) => setCpu(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-ram`}>RAM (GB)</Label>
              <Input id={`${id}-ram`} type="number" min="0" step="1" value={ram} onChange={(e) => setRam(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-storage`}>Storage (GB)</Label>
              <Input id={`${id}-storage`} type="number" min="0" step="1" value={storage} onChange={(e) => setStorage(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-status`}>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as VPS['status'])}>
                <SelectTrigger id={`${id}-status`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="expiring">Expiring soon</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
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
            <Label htmlFor={`${id}-domain`}>Linked domain (optional)</Label>
            <Select value={domainId || 'none'} onValueChange={(v) => setDomainId(v === 'none' ? '' : v)}>
              <SelectTrigger id={`${id}-domain`}>
                <SelectValue placeholder="No domain linked" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No domain linked</SelectItem>
                {domains.filter((d) => d.clientId === vps.clientId).map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}{d.tld}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-location`}>Location</Label>
              <Input id={`${id}-location`} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Europe" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-os`}>OS</Label>
              <Input id={`${id}-os`} value={os} onChange={(e) => setOs(e.target.value)} placeholder="e.g. Ubuntu 22.04" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-ip`}>IP address</Label>
              <Input id={`${id}-ip`} value={ip} onChange={(e) => setIp(e.target.value)} placeholder="e.g. 1.2.3.4" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Location, OS and IP are stored in the VPS notes, as in the create flow.</p>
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
