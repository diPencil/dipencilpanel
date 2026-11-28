'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { logActivity } from '@/lib/audit/activity-log.server';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  areValidIds,
  createClientGroupSchema,
  createClientSchema,
  firstIssueMessage,
  idPairSchema,
  updateClientGroupSchema,
  updateClientSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';

// ─── Types ────────────────────────────────────────────────────────────────────

type ClientInput = {
  name: string;
  email: string;
  phone?: string;
  address?: string;
  companyName?: string;
  companyId: string;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllClients(companyId: string, page = 1, limit = 100) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.client.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getClientById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.client.findFirst({
      where: { id, companyId },
      include: {
        domains: true,
        hosting: true,
        vps: true,
        emails: true,
        websites: true,
        subscriptions: { where: { status: 'active' } },
        invoices: { orderBy: { issueDate: 'desc' }, take: 10 },
        payments: { orderBy: { date: 'desc' }, take: 10 },
      },
    });
    if (!data) return { success: false as const, error: 'Client not found' };
    // Decimal fix: the included relations carry Decimal money columns, and
    // Next.js flight serialization rejects Decimal values passed to Client
    // Components. Convert every Decimal to a plain number here, on the
    // server, before returning. Subscription.providerPrice is nullable in
    // the schema and in the client type, so null stays null.
    return {
      success: true as const,
      data: {
        ...data,
        domains: data.domains.map((d) => ({ ...d, price: Number(d.price ?? 0) })),
        hosting: data.hosting.map((h) => ({ ...h, price: Number(h.price ?? 0) })),
        vps: data.vps.map((v) => ({ ...v, price: Number(v.price ?? 0) })),
        emails: data.emails.map((e) => ({ ...e, price: Number(e.price ?? 0) })),
        websites: data.websites.map((w) => ({ ...w, planPrice: Number(w.planPrice ?? 0) })),
        subscriptions: data.subscriptions.map((s) => ({
          ...s,
          price: Number(s.price ?? 0),
          providerPrice: s.providerPrice == null ? null : Number(s.providerPrice),
        })),
        invoices: data.invoices.map((i) => ({
          ...i,
          subtotal: Number(i.subtotal ?? 0),
          discountAmount: Number(i.discountAmount ?? 0),
          vatAmount: Number(i.vatAmount ?? 0),
          total: Number(i.total ?? 0),
        })),
        payments: data.payments.map((p) => ({ ...p, amount: Number(p.amount ?? 0) })),
      },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createClient(input: ClientInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'clients', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write.
  const parsed = createClientSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const { name, email, phone, address, companyName, companyId } = validated;
    const data = await prisma.client.create({
      data: {
        name,
        email,
        phone,
        address,
        companyName,
        companyId,
      },
    });
    await logActivity(session, {
      action: 'client.create',
      entityType: 'client',
      entityId: data.id,
      entityLabel: data.name,
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateClient(
  id: string,
  companyId: string,
  input: Partial<ClientInput>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write.
  const parsed = updateClientSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    // Verify tenant ownership before update
    const existing = await prisma.client.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Access denied' };

    const { name, email, phone, address, companyName } = validated;
    // A company move (Edit Client) is honoured: the caller must also have
    // edit access to the target company, and the companyName snapshot
    // follows the target company's real name. Related records (services,
    // invoices) keep their own companyId - a move re-files the client
    // itself, which is the case for a client created under the wrong
    // company before it has records of its own.
    let targetCompanyId = companyId;
    let targetCompanyName = companyName;
    if (validated.companyId && validated.companyId !== companyId) {
      await requireTenantAccess(validated.companyId);
      const targetPermission = await requirePermission(session, 'clients', 'edit');
      if (!targetPermission.ok) {
        return { success: false as const, error: 'Forbidden' };
      }
      const target = await prisma.company.findUnique({
        where: { id: validated.companyId },
        select: { id: true, name: true },
      });
      if (!target) return { success: false as const, error: 'Company not found' };
      targetCompanyId = target.id;
      targetCompanyName = target.name;
    }
    const data = await prisma.client.update({
      where: { id },
      data: {
        name,
        email,
        phone,
        address,
        companyName: targetCompanyName,
        ...(targetCompanyId !== companyId ? { companyId: targetCompanyId } : {}),
      },
    });
    await logActivity(session, {
      action: 'client.update',
      entityType: 'client',
      entityId: data.id,
      entityLabel: data.name,
      ...(targetCompanyId !== companyId
        ? { details: { movedFromCompanyId: companyId, movedToCompanyId: targetCompanyId } }
        : {}),
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteClient(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.client.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Client not found' };
    // Invoices and payments are onDelete: Restrict, so the database would
    // reject the delete. Active subscriptions cascade, but deleting a client
    // must not silently cancel an active subscription, so refuse first and
    // tell the user exactly what still exists. All other client relations
    // (domains, transfers, hosting, VPS, emails, websites, mobile apps)
    // are onDelete: Cascade and are removed with the client.
    const [invoiceCount, paymentCount, activeSubscriptionCount] = await Promise.all([
      prisma.invoice.count({ where: { clientId: id, companyId } }),
      prisma.payment.count({ where: { clientId: id, companyId } }),
      prisma.subscription.count({ where: { clientId: id, companyId, status: 'active' } }),
    ]);
    if (invoiceCount > 0 || paymentCount > 0 || activeSubscriptionCount > 0) {
      const parts: string[] = [];
      if (invoiceCount > 0) parts.push(`${invoiceCount} invoice${invoiceCount === 1 ? '' : 's'}`);
      if (paymentCount > 0) parts.push(`${paymentCount} payment${paymentCount === 1 ? '' : 's'}`);
      if (activeSubscriptionCount > 0)
        parts.push(`${activeSubscriptionCount} active subscription${activeSubscriptionCount === 1 ? '' : 's'}`);
      const total = invoiceCount + paymentCount + activeSubscriptionCount;
      return {
        success: false as const,
        error: `Cannot delete this client: ${parts.join(', ')} ${total === 1 ? 'exists' : 'exist'}. Delete or transfer those records first.`,
      };
    }
    await prisma.client.delete({ where: { id } });
    await logActivity(session, {
      action: 'client.delete',
      entityType: 'client',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Client Groups ────────────────────────────────────────────────────────────

export async function getAllClientGroups(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.clientGroup.findMany({
      where: { companyId },
      orderBy: { createdAt: 'asc' },
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function createClientGroup(input: {
  name: string;
  description?: string;
  color?: string;
  companyId: string;
}) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'clients', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write.
  const parsed = createClientGroupSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  try {
    const data = await prisma.clientGroup.create({
      data: { ...parsed.data, clientIds: '[]' },
    });
    await logActivity(session, {
      action: 'client_group.create',
      entityType: 'client_group',
      entityId: data.id,
      entityLabel: data.name,
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateClientGroup(
  id: string,
  companyId: string,
  input: Partial<{ name: string; description: string; color: string; clientIds: string }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write.
  const parsed = updateClientGroupSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  try {
    const existing = await prisma.clientGroup.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Group not found' };
    const data = await prisma.clientGroup.update({ where: { id }, data: parsed.data });
    await logActivity(session, {
      action: 'client_group.update',
      entityType: 'client_group',
      entityId: data.id,
      entityLabel: data.name,
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteClientGroup(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.clientGroup.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Group not found' };
    await prisma.clientGroup.delete({ where: { id } });
    await logActivity(session, {
      action: 'client_group.delete',
      entityType: 'client_group',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function toggleClientInGroup(
  groupId: string,
  clientId: string,
  companyId: string,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'clients', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  if (!areValidIds(groupId, clientId, companyId)) {
    return { success: false as const, error: 'Invalid reference' };
  }
  try {
    const group = await prisma.clientGroup.findFirst({ where: { id: groupId, companyId } });
    if (!group) return { success: false as const, error: 'Group not found' };

    const ids: string[] = JSON.parse(group.clientIds || '[]');
    const updated = ids.includes(clientId)
      ? ids.filter((id) => id !== clientId)
      : [...ids, clientId];

    const data = await prisma.clientGroup.update({
      where: { id: groupId },
      data: { clientIds: JSON.stringify(updated) },
    });
    await logActivity(session, {
      action: 'client_group.toggle',
      entityType: 'client_group',
      entityId: groupId,
      entityLabel: group.name,
      details: { clientId },
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
