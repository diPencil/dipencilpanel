'use server';

import { requireOperatorAdmin, requireTenantAccess } from '@/lib/auth/auth-guard';
import { logActivity } from '@/lib/audit/activity-log.server';
import { hasPermission, requirePermission } from '@/lib/auth/api-auth';
import {
  createRoleSchema,
  firstIssueMessage,
  idPairSchema,
  updateRoleSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';

type CreateRoleInput = {
  name: string;
  description?: string;
  permissions: string; // JSON string
  companyId: string;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllRoles(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'roles', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.role.findMany({
      where: { companyId },
      include: { _count: { select: { users: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getRoleById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'roles', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.role.findFirst({
      where: { id, companyId },
      include: { users: { select: { id: true, name: true, email: true } } },
    });
    if (!data) return { success: false as const, error: 'Role not found' };
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createRole(input: CreateRoleInput) {
  // Role management is Pencil-admin only (operator gate): a role can
  // grant full access, so no tenant-side account may create roles.
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  await requireTenantAccess(input.companyId);
  // B2: validate before any write.
  const parsed = createRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  try {
    const data = await prisma.role.create({ data: parsed.data });
    await logActivity(session, {
      action: 'role.create',
      entityType: 'role',
      entityId: data.id,
      entityLabel: data.name,
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateRole(
  id: string,
  companyId: string,
  input: Partial<{ name: string; description: string; permissions: string }>,
) {
  // Role management is Pencil-admin only (operator gate): a role can
  // grant full access, so no tenant-side account may edit roles.
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  await requireTenantAccess(companyId);
  // B2: validate the patch before any write.
  const parsed = updateRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  try {
    const existing = await prisma.role.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Role not found' };

    // F1: last-administrator protection, mirroring deleteUser. If this
    // is the company's only full-access role and users hold it, an edit
    // that removes full access would leave the company with no
    // administrator at all - refuse it. Renames, and edits that keep
    // full access, are unaffected.
    if (
      hasPermission(existing.permissions, '*', 'view') &&
      parsed.data.permissions !== undefined &&
      !hasPermission(parsed.data.permissions, '*', 'view')
    ) {
      const otherRoles = await prisma.role.findMany({
        where: { companyId, NOT: { id } },
        select: { id: true, permissions: true },
      });
      const otherAdminRoleIds = otherRoles
        .filter((r) => hasPermission(r.permissions, '*', 'view'))
        .map((r) => r.id);
      const [holdersHere, adminsRemain] = await Promise.all([
        prisma.user.count({ where: { companyId, roleId: id } }),
        prisma.user.count({ where: { companyId, roleId: { in: otherAdminRoleIds } } }),
      ]);
      if (holdersHere > 0 && adminsRemain === 0) {
        return {
          success: false as const,
          error: 'Cannot remove full access from the last administrator role of this company.',
        };
      }
    }

    const data = await prisma.role.update({ where: { id }, data: parsed.data });
    await logActivity(session, {
      action: 'role.update',
      entityType: 'role',
      entityId: data.id,
      entityLabel: data.name,
      // Field names only: the permissions payload itself is never logged.
      details: { fields: Object.keys(parsed.data) },
    });
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteRole(id: string, companyId: string) {
  // Role management is Pencil-admin only (operator gate): a role can
  // grant full access, so no tenant-side account may delete roles.
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  await requireTenantAccess(companyId);
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.role.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Role not found' };

    // Prevent deletion if users are assigned
    const usersWithRole = await prisma.user.count({ where: { roleId: id } });
    if (usersWithRole > 0) {
      return {
        success: false as const,
        error: `Cannot delete role: ${usersWithRole} user(s) are assigned to it`,
      };
    }

    await prisma.role.delete({ where: { id } });
    await logActivity(session, {
      action: 'role.delete',
      entityType: 'role',
      entityId: id,
      entityLabel: existing.name,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}