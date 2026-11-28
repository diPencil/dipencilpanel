'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  completeTransferSchema,
  createTransferSchema,
  firstIssueMessage,
  idPairSchema,
  updateTransferSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import { computeEndDate } from '@/lib/billing/billing-utils';

// ─── Decimal serialization ────────────────────────────────────────────────────
// Prisma returns money as Decimal objects after the money_to_decimal
// migration, and Next.js flight serialization rejects Decimal values passed
// to Client Components. Convert every Decimal to a plain number here, on
// the server, before a row leaves the action. DomainTransfer.price and
// Domain.price are non-nullable in the schema, so a missing value becomes 0.
// NOTE: WebsiteMigration.dataSize is also Decimal in the schema, but no
// function in this file (or anywhere under app/actions) returns a
// WebsiteMigration row, so there is nothing to convert here.

type CreateTransferInput = {
  domainName: string;
  tld: string;
  previousProvider: string;
  transferDate: Date | string;
  expiryDate?: Date | string;
  autoRenew?: boolean;
  notes?: string;
  price?: number;
  /** Chosen status at creation; defaults to 'pending'. */
  status?: 'pending' | 'completed' | 'failed';
  clientId: string;
  companyId: string;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllTransfers(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const rows = await prisma.domainTransfer.findMany({
      where: { companyId },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((row) => ({
      ...row,
      price: Number(row.price ?? 0),
    }));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getTransferById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.domainTransfer.findFirst({
      where: { id, companyId },
      include: { client: true },
    });
    if (!data) return { success: false as const, error: 'Transfer not found' };
    return {
      success: true as const,
      data: { ...data, price: Number(data.price ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createTransfer(input: CreateTransferInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'domains', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write.
  const parsed = createTransferSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const client = await prisma.client.findFirst({
      where: { id: validated.clientId, companyId: validated.companyId },
      select: { id: true },
    });
    if (!client) return { success: false as const, error: 'Client not found' };

    const created = await prisma.domainTransfer.create({
      data: {
        domainName: validated.domainName,
        tld: validated.tld,
        previousProvider: validated.previousProvider,
        transferDate: new Date(validated.transferDate),
        expiryDate: validated.expiryDate ? new Date(validated.expiryDate) : null,
        autoRenew: validated.autoRenew ?? true,
        notes: validated.notes,
        price: validated.price ?? 0,
        status: validated.status ?? 'pending',
        clientId: validated.clientId,
        companyId: validated.companyId,
      },
    });
    await logActivity(session, {
      action: 'domain_transfer.create',
      entityType: 'domain_transfer',
      entityId: created.id,
      entityLabel: `${created.domainName}${created.tld}`,
    });
    return {
      success: true as const,
      data: { ...created, price: Number(created.price ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateTransfer(
  id: string,
  companyId: string,
  input: Partial<{
    status: 'pending' | 'completed' | 'failed';
    notes: string;
    expiryDate: Date | string;
    autoRenew: boolean;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write. The spread below now uses the
  // validated (unknown-key-stripped) object instead of the raw input.
  const parsed = updateTransferSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.domainTransfer.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Transfer not found' };

    const updated = await prisma.domainTransfer.update({
      where: { id },
      data: {
        ...validated,
        expiryDate: validated.expiryDate ? new Date(validated.expiryDate) : undefined,
      },
    });
    await logActivity(session, {
      action: 'domain_transfer.update',
      entityType: 'domain_transfer',
      entityId: id,
      entityLabel: `${updated.domainName}${updated.tld}`,
    });
    return {
      success: true as const,
      data: { ...updated, price: Number(updated.price ?? 0) },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteTransfer(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.domainTransfer.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Transfer not found' };
    await prisma.domainTransfer.delete({ where: { id } });
    await logActivity(session, {
      action: 'domain_transfer.delete',
      entityType: 'domain_transfer',
      entityId: id,
      entityLabel: `${existing.domainName}${existing.tld}`,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

/**
 * Completes a domain transfer:
 * 1. Marks transfer as "completed"
 * 2. Creates a Domain record
 * - All in a single transaction.
 *
 * NOTE: This action intentionally does NOT create subscriptions or invoices.
 * Subscription/invoice records are created manually from Billing screens.
 */
export async function completeDomainTransfer(
  transferId: string,
  companyId: string,
  registrar: string,
  nameservers?: string,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'domains', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the registrar and nameservers before any write.
  const parsed = completeTransferSchema.safeParse({ transferId, companyId, registrar, nameservers });
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const transfer = await prisma.domainTransfer.findFirst({
      where: { id: transferId, companyId },
      include: { client: true },
    });
    if (!transfer) return { success: false as const, error: 'Transfer not found' };
    if (transfer.status === 'completed') {
      return { success: false as const, error: 'Transfer is already completed' };
    }

    const price = transfer.price ?? 0;

    const expiryDate = transfer.expiryDate ?? computeEndDate(new Date(), 'yearly');
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    const currency = company?.currency ?? 'USD';

    const result = await prisma.$transaction(async (tx) => {
      // 1. Create Domain
      const domain = await tx.domain.create({
        data: {
          name: transfer.domainName,
          tld: transfer.tld,
          registrar: validated.registrar,
          expiryDate,
          autoRenew: transfer.autoRenew,
          nameservers: validated.nameservers,
          notes: `Transferred from ${transfer.previousProvider}`,
          price,
          currency,
          billingCycle: 'yearly',
          clientId: transfer.clientId,
          companyId,
        },
      });

      // 2. Mark transfer as completed AND store the link to the domain.
      // B33: the page used to keep domainId only in client state, so the
      // "View domain" button vanished on reload. The link is persisted
      // here, in the same transaction, so it survives a reload.
      await tx.domainTransfer.update({
        where: { id: transferId },
        data: { status: 'completed', domainId: domain.id },
      });

      return { domain };
    });

    await logActivity(session, {
      action: 'domain_transfer.complete',
      entityType: 'domain_transfer',
      entityId: transfer.id,
      entityLabel: `${transfer.domainName}${transfer.tld}`,
      details: { domainId: result.domain.id },
    });
    return {
      success: true as const,
      data: {
        domain: { ...result.domain, price: Number(result.domain.price ?? 0) },
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
