/**
 * Scheduled billing cron route (audit item A7).
 *
 * GET /api/cron/renewals[?companyId=...]
 *
 * Auth is ONLY a Bearer token: Authorization: Bearer <CRON_SECRET>. There is
 * no session fallback and no default secret. When CRON_SECRET is unset, or
 * the token is missing or does not match, the route answers 401 and runs
 * nothing (fail closed).
 *
 * Without ?companyId= it runs the scheduled billing for every company;
 * with it, only that company (404 when it does not exist). Each run marks
 * overdue invoices and then creates renewal invoices for auto-renew
 * subscriptions whose end date is within 7 days (or already passed).
 */

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { runScheduledBillingForCompany } from '@/lib/billing/scheduled.server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (!secret || !token || token !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get('companyId');

  try {
    let companyIds: string[];
    if (companyId) {
      const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true },
      });
      if (!company) {
        return NextResponse.json({ error: 'Company not found' }, { status: 404 });
      }
      companyIds = [company.id];
    } else {
      const companies = await prisma.company.findMany({ select: { id: true } });
      companyIds = companies.map((company) => company.id);
    }

    const results = [];
    for (const id of companyIds) {
      const result = await runScheduledBillingForCompany(id);
      results.push({ companyId: id, ...result });
    }

    return NextResponse.json({ success: true, results });
  } catch (error) {
    console.error('Scheduled billing cron error:', error);
    return NextResponse.json({ error: 'Scheduled billing failed' }, { status: 500 });
  }
}
