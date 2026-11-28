'use client';

import React, { useEffect, useState } from 'react';
import { useInvoiceData } from '@/context/InvoiceContext';
import { Card } from '@/components/ui/card';
import { getActivityLog, type ActivityLogRow } from '@/app/actions/audit/activity-log';

function formatDetails(details: string | null): string {
  if (!details) return '';
  try {
    const parsed = JSON.parse(details) as Record<string, unknown>;
    return Object.entries(parsed)
      .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
      .join(' · ');
  } catch {
    return details;
  }
}

export default function ActivityLogPage() {
  const { currentCompany } = useInvoiceData();
  const [rows, setRows] = useState<ActivityLogRow[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'denied' | 'error'>('loading');

  useEffect(() => {
    if (!currentCompany?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await getActivityLog(currentCompany.id);
        if (cancelled) return;
        if (result.success) {
          setRows(result.data);
          setState('ready');
        } else {
          setState('error');
        }
      } catch {
        // The server action refuses non-super-admins before returning.
        if (!cancelled) setState('denied');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentCompany?.id]);

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Activity Log</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Who did what in this company. Visible to super admins only.
        </p>
      </div>

      {state === 'loading' && (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {state === 'denied' && (
        <Card className="p-6 text-sm text-muted-foreground">
          This page is available to super admins only.
        </Card>
      )}
      {state === 'error' && (
        <Card className="p-6 text-sm text-destructive">
          Failed to load the activity log. Please try again.
        </Card>
      )}
      {state === 'ready' && rows.length === 0 && (
        <Card className="p-6 text-sm text-muted-foreground">
          No activity recorded yet.
        </Card>
      )}
      {state === 'ready' && rows.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left">
                  <th className="px-4 py-3 font-semibold">Time</th>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Action</th>
                  <th className="px-4 py-3 font-semibold">Entity</th>
                  <th className="px-4 py-3 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium">{row.userName}</span>
                      {row.userRole && (
                        <span className="text-muted-foreground"> · {row.userRole}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{row.action}</td>
                    <td className="px-4 py-3">
                      {row.entityLabel || row.entityType}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatDetails(row.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
