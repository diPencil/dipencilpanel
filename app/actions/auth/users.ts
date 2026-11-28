'use server';

import { getOperatorCompanyId, requireOperatorAdmin, requireTenantAccess } from '@/lib/auth/auth-guard';
import { hasPermission, requirePermission } from '@/lib/auth/api-auth';
import { logActivity } from '@/lib/audit/activity-log.server';
import {
  createUserSchema,
  firstIssueMessage,
  idPairSchema,
  updateUserSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import type { UserStatus } from '@prisma/client';
import { hashPassword } from '@/lib/auth/auth';

// Strip the password hash from a user record before returning it. A rest
// destructure would leave the password binding unused, and dropping the
// key would leak the hash, so the key is removed from a copy instead.
function withoutPassword<T extends { password: string }>(user: T): Omit<T, 'password'> {
  const copy = { ...user } as Omit<T, 'password'> & { password?: string };
  delete copy.password;
  return copy;
}

type CreateUserInput = {
  name: string;
  username: string;
  email: string;
  password: string;
  avatar?: string;
  roleId: string;
  companyId: string;
  status?: UserStatus;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllUsers(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'users', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.user.findMany({
      where: { companyId },
      include: { role: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    // Strip password from output
    return { success: true as const, data: data.map(withoutPassword) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getUserById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'users', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.user.findFirst({
      where: { id, companyId },
      include: { role: true },
    });
    if (!data) return { success: false as const, error: 'User not found' };
    return { success: true as const, data: withoutPassword(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createUser(input: CreateUserInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'users', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // Users are Pencil staff only (Admin / Support): accounts can be
  // created solely under the operator company - contracted companies
  // have no users of their own.
  const operatorCompanyId = await getOperatorCompanyId();
  if (!operatorCompanyId || input.companyId !== operatorCompanyId) {
    return {
      success: false as const,
      error: 'Users can only be created under the operator company.',
    };
  }
  // B2: validate before any write. Password strength is audit item B3.
  const parsed = createUserSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const username = validated.username.trim().toLowerCase();
    const email = validated.email.trim().toLowerCase();
    if (!username || !email || !validated.password.trim()) {
      return { success: false as const, error: 'Username, email, and password are required.' };
    }

    const usernameTaken = await prisma.user.findFirst({ where: { username } });
    if (usernameTaken) {
      return { success: false as const, error: 'Username is already taken.' };
    }

    const emailTaken = await prisma.user.findFirst({ where: { email } });
    if (emailTaken) {
      return { success: false as const, error: 'Email is already in use.' };
    }

    // A3: the assigned role must belong to the target company, and only a
    // super admin may assign a role that grants full access.
    const role = await prisma.role.findUnique({
      where: { id: validated.roleId },
      select: { companyId: true, permissions: true },
    });
    if (!role || role.companyId !== validated.companyId) {
      return { success: false as const, error: 'Role not found' };
    }
    if (hasPermission(role.permissions, '*', 'view') && !permission.isSuperAdmin) {
      return { success: false as const, error: 'Forbidden' };
    }

    const data = await prisma.user.create({
      data: {
        name: validated.name.trim(),
        username,
        email,
        password: await hashPassword(validated.password),
        avatar: validated.avatar,
        roleId: validated.roleId,
        companyId: validated.companyId,
        status: validated.status ?? 'active',
        mustChangePassword: true,
      },
    });
    await logActivity(session, {
      action: 'user.create',
      entityType: 'user',
      entityId: data.id,
      entityLabel: data.name,
      details: { username: data.username },
    });
    return { success: true as const, data: withoutPassword(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function updateUser(
  id: string,
  companyId: string,
  input: Partial<{
    name: string;
    username: string;
    email: string;
    password: string;
    avatar: string;
    roleId: string;
    status: UserStatus;
    lastLogin: Date;
  }>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'users', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write.
  const parsed = updateUserSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.user.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'User not found' };

    // Users are Pencil staff only: accounts outside the operator
    // company are legacy rows and cannot be edited here.
    const operatorCompanyId = await getOperatorCompanyId();
    if (!operatorCompanyId || companyId !== operatorCompanyId) {
      return {
        success: false as const,
        error: 'Only operator-company users can be edited.',
      };
    }

    // A3: a supplied role must belong to this company, and only a super
    // admin may assign a role that grants full access.
    if (validated.roleId) {
      const role = await prisma.role.findUnique({
        where: { id: validated.roleId },
        select: { companyId: true, permissions: true },
      });
      if (!role || role.companyId !== companyId) {
        return { success: false as const, error: 'Role not found' };
      }
      if (hasPermission(role.permissions, '*', 'view') && !permission.isSuperAdmin) {
        return { success: false as const, error: 'Forbidden' };
      }
    }

    // Password resets and role changes are super-admin only.
    if ((validated.password?.trim() || validated.roleId) && !permission.isSuperAdmin) {
      return { success: false as const, error: 'Forbidden' };
    }

    // F1: last-administrator protection, mirroring deleteUser. Moving
    // the company's last full-access user to a lesser role, or
    // deactivating that user, would lock the company out of user and
    // role management - refuse both, exactly like the delete path.
    // Any other edit (name, email, password, a move to another
    // full-access role) is unaffected.
    if (validated.roleId !== undefined || validated.status !== undefined) {
      const currentRole = await prisma.role.findUnique({
        where: { id: existing.roleId },
        select: { permissions: true },
      });
      if (hasPermission(currentRole?.permissions ?? '', '*', 'view')) {
        let stripsAdmin = false;
        if (validated.roleId !== undefined && validated.roleId !== existing.roleId) {
          const newRole = await prisma.role.findUnique({
            where: { id: validated.roleId },
            select: { permissions: true },
          });
          stripsAdmin = !hasPermission(newRole?.permissions ?? '', '*', 'view');
        }
        if (
          validated.status !== undefined &&
          validated.status !== 'active' &&
          existing.status === 'active'
        ) {
          stripsAdmin = true;
        }
        if (stripsAdmin) {
          const others = await prisma.user.findMany({
            where: { companyId, NOT: { id } },
            select: { role: { select: { permissions: true } } },
          });
          const anotherAdminRemains = others.some((u) =>
            hasPermission(u.role?.permissions ?? '', '*', 'view'),
          );
          if (!anotherAdminRemains) {
            return {
              success: false as const,
              error: 'Cannot remove the last administrator of this company.',
            };
          }
        }
      }
    }

    const dataToUpdate: Record<string, unknown> = {};

    if (validated.name?.trim()) dataToUpdate.name = validated.name.trim();

    if (validated.username?.trim()) {
      const username = validated.username.trim().toLowerCase();
      const usernameTaken = await prisma.user.findFirst({ where: { username, NOT: { id } } });
      if (usernameTaken) return { success: false as const, error: 'Username is already taken.' };
      dataToUpdate.username = username;
    }

    if (validated.email?.trim()) {
      const email = validated.email.trim().toLowerCase();
      const emailTaken = await prisma.user.findFirst({ where: { email, NOT: { id } } });
      if (emailTaken) return { success: false as const, error: 'Email is already in use.' };
      dataToUpdate.email = email;
    }

    if (validated.avatar !== undefined) dataToUpdate.avatar = validated.avatar;
    if (validated.roleId) dataToUpdate.roleId = validated.roleId;
    if (validated.status) dataToUpdate.status = validated.status;
    if (validated.lastLogin) dataToUpdate.lastLogin = validated.lastLogin;

    if (validated.password?.trim()) {
      dataToUpdate.password = await hashPassword(validated.password.trim());
      dataToUpdate.mustChangePassword = true;
    }

    if (Object.keys(dataToUpdate).length === 0) {
      return { success: false as const, error: 'No changes to save.' };
    }

    const data = await prisma.user.update({ where: { id }, data: dataToUpdate });
    await logActivity(session, {
      action: 'user.update',
      entityType: 'user',
      entityId: data.id,
      entityLabel: data.name,
      details: {
        fields: Object.keys(dataToUpdate).filter((key) => key !== 'password' && key !== 'mustChangePassword'),
        passwordReset: 'password' in dataToUpdate,
      },
    });
    return { success: true as const, data: withoutPassword(data) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteUser(
  id: string,
  companyId: string,
  opts?: { operatorOverride?: boolean },
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'users', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // Nobody may delete their own account: the session would be left without
  // an owner, and deleting the only administrator would lock the panel.
  if (id === session.userId) {
    return { success: false as const, error: 'You cannot delete your own account.' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.user.findFirst({
      where: { id, companyId },
      include: { role: { select: { permissions: true } } },
    });
    if (!existing) return { success: false as const, error: 'User not found' };

    // Narrow operator override: a leftover user of a contracted company
    // (companies have no admins of their own anymore) can be removed
    // ONLY by the operator (Pencil) admin explicitly opting in. The
    // last-administrator guard below is skipped on that path - the
    // leftover company is locked out of nothing, because panel users
    // exist only under the operator company. The removal is logged as
    // an override (see the logActivity call below).
    const operatorCompanyId = await getOperatorCompanyId();
    const isLeftoverCompanyUser = operatorCompanyId !== null && companyId !== operatorCompanyId;
    let operatorOverride = false;
    if (isLeftoverCompanyUser) {
      if (!opts?.operatorOverride) {
        return {
          success: false as const,
          error: 'Users outside the operator company can only be removed by an operator override.',
        };
      }
      const operatorSession = await requireOperatorAdmin();
      if (!operatorSession) {
        return { success: false as const, error: 'Forbidden: operator admin only' };
      }
      operatorOverride = true;
    }

    // Refuse to delete the last super admin of the company: without one,
    // nobody could manage users, roles or company settings afterwards.
    if (!operatorOverride && hasPermission(existing.role?.permissions ?? '', '*', 'view')) {
      const others = await prisma.user.findMany({
        where: { companyId, NOT: { id } },
        select: { role: { select: { permissions: true } } },
      });
      const anotherAdminRemains = others.some((u) =>
        hasPermission(u.role?.permissions ?? '', '*', 'view'),
      );
      if (!anotherAdminRemains) {
        return {
          success: false as const,
          error: 'Cannot delete the last administrator of this company.',
        };
      }
    }
    await prisma.user.delete({ where: { id } });
    await logActivity(session, {
      action: 'user.delete',
      entityType: 'user',
      entityId: id,
      entityLabel: existing.name,
      details: {
        username: existing.username,
        ...(operatorOverride ? { operatorOverride: true, leftoverCompanyId: companyId } : {}),
      },
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}