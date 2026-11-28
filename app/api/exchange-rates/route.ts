import { NextResponse } from 'next/server';
import { CURRENCIES } from '@/lib/core/constants';
import { requireApiSession, requireSuperAdmin } from '@/lib/auth/api-auth';

const SUPPORTED: ReadonlySet<string> = new Set<string>(CURRENCIES);

type LiveRatesResponse = {
  result?: string;
  base_code?: string;
  time_last_update_utc?: string;
  date?: string;
  rates?: Record<string, number>;
};

/**
 * Fetch live rates for a base currency from a free, no-key provider.
 * Tries open.er-api.com first, falls back to api.exchangerate-api.com.
 * Results are cached server-side for one hour.
 */
async function fetchLiveRates(base: string): Promise<{ data: LiveRatesResponse; source: string } | null> {
  const urls = [
    `https://open.er-api.com/v6/latest/${base}`,
    `https://api.exchangerate-api.com/v4/latest/${base}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { next: { revalidate: 3600 } });
      if (!res.ok) continue;
      const data = (await res.json()) as LiveRatesResponse;
      if (data && data.rates && typeof data.rates === 'object') {
        return { data, source: new URL(url).hostname };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const admin = await requireSuperAdmin(auth.session);
  if (!admin.ok) return admin.response;

  const { searchParams } = new URL(request.url);
  const base = (searchParams.get('base') || 'USD').toUpperCase();
  if (!SUPPORTED.has(base)) {
    return NextResponse.json({ error: `Unsupported base currency: ${base}` }, { status: 400 });
  }

  const result = await fetchLiveRates(base);
  if (!result || !result.data.rates) {
    return NextResponse.json(
      { error: 'Could not fetch live exchange rates. Please try again.' },
      { status: 502 },
    );
  }
  const data = result.data;

  const rates: Record<string, number> = {};
  for (const curr of CURRENCIES) {
    if (curr === base) continue;
    const value = data.rates[curr];
    if (typeof value === 'number' && Number.isFinite(value)) {
      rates[curr] = Math.round(value * 10000) / 10000;
    }
  }

  return NextResponse.json({
    success: true,
    base,
    date: data.time_last_update_utc ?? data.date ?? null,
    rates,
    source: result.source,
  });
}
