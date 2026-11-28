'use server';

import { prisma } from '@/lib/db/prisma';
import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  cloudHostingPlanSchema,
  emailPlanSchema,
  firstIssueMessage,
  hostingPlanSchema,
  idSchema,
  mobileCatalogSchema,
  planCatalogsSchema,
  vpsPlanSchema,
} from '@/lib/actions/validation';
import { logActivity } from '@/lib/audit/activity-log.server';
import type { PlanCatalogKind, PlanCatalogs } from '@/lib/core/types';

// Editable plan catalogues live as JSON in Company.planCatalogs. A missing
// kind means "use the built-in defaults from code" - the context does that
// merge, so reads here return only what the company actually saved.

const KIND_MODULE: Record<PlanCatalogKind, string> = {
  hosting: 'hosting',
  cloud: 'hosting',
  vps: 'vps',
  email: 'emails',
  mobile: 'mobile_apps',
};

function parseStoredCatalogs(raw: string | null | undefined): PlanCatalogs {
  if (!raw) return {};
  try {
    const parsed = planCatalogsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as PlanCatalogs) : {};
  } catch {
    return {};
  }
}

export async function getPlanCatalogs(companyId: string) {
  await requireTenantAccess(companyId);
  const parsedCompanyId = idSchema.safeParse(companyId);
  if (!parsedCompanyId.success) {
    return { success: false as const, error: 'Invalid company' };
  }
  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { planCatalogs: true },
    });
    return { success: true as const, data: parseStoredCatalogs(company?.planCatalogs) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function savePlanCatalog(companyId: string, kind: PlanCatalogKind, catalog: unknown) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, KIND_MODULE[kind], 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }

  let validated: unknown;
  let names: string[] = [];
  if (kind === 'hosting' || kind === 'cloud') {
    const schema = kind === 'hosting' ? hostingPlanSchema : cloudHostingPlanSchema;
    const parsed = schema.array().max(50).safeParse(catalog);
    if (!parsed.success) return { success: false as const, error: firstIssueMessage(parsed.error) };
    validated = parsed.data;
    names = parsed.data.map((plan) => plan.name);
  } else if (kind === 'vps') {
    const parsed = vpsPlanSchema.array().max(50).safeParse(catalog);
    if (!parsed.success) return { success: false as const, error: firstIssueMessage(parsed.error) };
    validated = parsed.data;
    names = parsed.data.map((plan) => plan.name);
  } else if (kind === 'email') {
    const parsed = emailPlanSchema.array().max(50).safeParse(catalog);
    if (!parsed.success) return { success: false as const, error: firstIssueMessage(parsed.error) };
    validated = parsed.data;
    names = parsed.data.map((plan) => plan.name);
  } else {
    const parsed = mobileCatalogSchema.safeParse(catalog);
    if (!parsed.success) return { success: false as const, error: firstIssueMessage(parsed.error) };
    validated = parsed.data;
    names = Object.values(parsed.data.tiers).map((tier) => tier.name);
  }

  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { planCatalogs: true },
    });
    if (!company) return { success: false as const, error: 'Company not found' };
    const all = parseStoredCatalogs(company.planCatalogs);
    (all as Record<string, unknown>)[kind] = validated;
    await prisma.company.update({
      where: { id: companyId },
      data: { planCatalogs: JSON.stringify(all) },
    });
    await logActivity(session, {
      action: 'plan_catalog.update',
      entityType: 'plan_catalog',
      entityId: kind,
      entityLabel: kind,
      details: { kind, plans: names },
    });
    return { success: true as const, data: all };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
