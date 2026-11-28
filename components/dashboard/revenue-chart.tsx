'use client';

import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { formatCurrency } from '@/lib/core/formatting';

interface RevenueChartProps {
  data: {
    month: string;
    // Null when the month cannot be converted because a rate is missing.
    revenue: number | null;
  }[];
  /** Currency for tooltip amounts (defaults to USD). */
  currency?: string;
}

export function RevenueChart({ data, currency = 'USD' }: RevenueChartProps) {
  return (
    <div className="rounded-lg border border-border bg-card p-6">
      <div className="mb-6">
        <h3 className="text-lg font-semibold">Monthly Revenue</h3>
        <p className="text-sm text-muted-foreground">Revenue trend over the last 6 months</p>
      </div>

      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis stroke="var(--color-muted-foreground)" />
          <YAxis stroke="var(--color-muted-foreground)" />
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--color-background)',
              border: '1px solid var(--color-border)',
              borderRadius: '6px',
            }}
            labelStyle={{ color: 'var(--color-foreground)' }}
            formatter={(value) =>
              typeof value === 'number' ? formatCurrency(value, currency) : 'Rate missing'
            }
          />
          <Legend />
          <Line
            type="monotone"
            dataKey="revenue"
            stroke="var(--color-chart-1)"
            dot={false}
            name="Revenue"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
