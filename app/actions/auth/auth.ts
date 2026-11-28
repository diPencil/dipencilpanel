'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { firstIssueMessage, loginSchema, updateAccountSchema } from '@/lib/actions/validation';
import { prisma } from '@/lib/db/prisma';
import {
  verifyPassword,
  hashPassword,
  setSessionCookie,
  clearSessionCookie,
  getSession,
  getUserIdFromSessionCookie,
} from '@/lib/auth/auth';
import type { AccountActivityData } from '@/lib/auth/account-activity-types';
import { hasPermission } from '@/lib/auth/api-auth';
import { getOperatorCompanyId } from '@/lib/auth/auth-guard';
import { logActivity } from '@/lib/audit/activity-log.server';
import { fetchAccountActivity } from '@/lib/auth/account-activity.server';

export interface LoginResult {
  success: boolean;
  error?: string;
  /** R-10: true when the account must rotate its password before using the panel. */
  mustChangePassword?: boolean;
}

// ─── Login throttling ─────────────────────────────────────────────────────────
// In-memory, per-process throttle. It stops casual credential stuffing against a
// single account. A multi-instance deployment should move this to Redis.

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function loginKey(identifier: string): string {
  return identifier.trim().toLowerCase();
}

/** Returns true when the caller must wait before trying again. */
function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);

  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return false;
  }

  entry.count += 1;
  return entry.count > MAX_LOGIN_ATTEMPTS;
}

function clearLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

export async function loginAction(
  identifier: string, // username OR email
  password: string,
  remember: boolean,
): Promise<LoginResult> {
  const parsedLogin = loginSchema.safeParse({ identifier, password, remember });
  if (!parsedLogin.success) {
    return { success: false, error: firstIssueMessage(parsedLogin.error) };
  }

  const key = loginKey(identifier);
  if (isLoginRateLimited(key)) {
    return {
      success: false,
      error: 'Too many attempts. Please wait a few minutes and try again.',
    };
  }

  try {
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { username: identifier.trim().toLowerCase() },
          { email: identifier.trim().toLowerCase() },
        ],
        status: 'active',
      },
    });

    if (!user || !user.password) {
      return { success: false, error: 'Invalid credentials. Please try again.' };
    }

    const valid = await verifyPassword(password, user.password);
    if (!valid) {
      return { success: false, error: 'Invalid credentials. Please try again.' };
    }

    // A4: there is no published bootstrap password anymore, so there is
    // nothing to refuse here. Do not reintroduce a refusal based on a
    // hard-coded password: the live admin account may still use the old
    // bootstrap password and must be able to sign in and rotate it.

    // Update lastLogin
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    await setSessionCookie(
      {
        userId: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        avatar: user.avatar ?? undefined,
        mustChangePassword: user.mustChangePassword,
      },
      remember,
    );

    clearLoginAttempts(key);

    await logActivity(
      {
        userId: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        isAuthenticated: true,
      },
      {
        action: 'auth.login',
        entityType: 'auth',
        entityId: user.id,
        entityLabel: user.name,
      },
    );

    return { success: true, mustChangePassword: user.mustChangePassword };
  } catch (err) {
    console.error('[loginAction]', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}

export async function logoutAction(): Promise<void> {
  const session = await getSession();
  const userId = session?.userId ?? (await getUserIdFromSessionCookie());

  if (userId) {
    try {
      const { count } = await prisma.user.updateMany({
        where: { id: userId },
        data: { lastLogoutAt: new Date() },
      });
      if (count === 0) {
        console.warn('[logoutAction] no user row updated for id', userId);
      }
    } catch (err) {
      console.error('[logoutAction] lastLogoutAt', err);
    }
  } else {
    console.warn('[logoutAction] no userId from session or JWT cookie');
  }

  await clearSessionCookie();
  redirect('/login');
}

export async function getCurrentUser() {
  return getSession();
}

export type MyPermissions = {
  isSuperAdmin: boolean;
  ownCompanyId: string;
  isOperator: boolean;
  permissions: Record<
    string,
    { view: boolean; create: boolean; edit: boolean; delete: boolean }
  > | null;
};

/**
 * Panel item ب: the signed-in user's own role permissions, for sidebar
 * hiding and page guards in the client. This is presentation only - the
 * server actions re-check every permission themselves (item أ). Fails
 * closed: an unreadable role yields no permissions, never full access.
 */
export async function getMyPermissions(): Promise<
  { success: true; data: MyPermissions } | { success: false; error: string }
> {
  const session = await getSession();
  if (!session) return { success: false as const, error: 'Not authenticated' };
  try {
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { status: true, companyId: true, role: { select: { permissions: true } } },
    });
    if (!user || user.status !== 'active') {
      return { success: false as const, error: 'Not authenticated' };
    }
    const raw = user.role?.permissions ?? null;
    const isSuperAdmin = hasPermission(raw, '*', 'view');
    let permissions: MyPermissions['permissions'] = null;
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          permissions = parsed as MyPermissions['permissions'];
        }
      } catch {
        permissions = null;
      }
    }
    const operatorId = await getOperatorCompanyId();
    const isOperator = isSuperAdmin && operatorId !== null && user.companyId === operatorId;
    return {
      success: true as const,
      data: { isSuperAdmin, permissions, ownCompanyId: user.companyId, isOperator },
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export type AccountActivity = AccountActivityData;

/** Prefer `fetchAccountActivity()` from RSC; this wraps the same logic for rare client refresh. */
export async function getAccountActivityAction(): Promise<AccountActivity | null> {
  try {
    return await fetchAccountActivity();
  } catch (err) {
    console.error('[getAccountActivityAction]', err);
    return null;
  }
}

export interface UpdateAccountResult {
  success: boolean;
  error?: string;
}

export async function updateAccountAction(input: {
  name?: string;
  username?: string;
  email?: string;
  avatar?: string;
  currentPassword?: string;
  newPassword?: string;
}): Promise<UpdateAccountResult> {
  const session = await getSession();
  if (!session) return { success: false, error: 'Not authenticated.' };

  // B2: validate the account patch before any write. Password strength
  // (minimum length) is audit item B3, not B2, and is left to that item.
  const parsed = updateAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;

  try {
    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return { success: false, error: 'User not found.' };

    const updateData: Record<string, unknown> = {};

    if (validated.name?.trim()) updateData.name = validated.name.trim();
    if (validated.avatar !== undefined) updateData.avatar = validated.avatar;
    if (validated.email?.trim()) {
      const emailTaken = await prisma.user.findFirst({
        where: { email: validated.email.trim().toLowerCase(), NOT: { id: user.id } },
      });
      if (emailTaken) return { success: false, error: 'Email already in use.' };
      updateData.email = validated.email.trim().toLowerCase();
    }
    if (validated.username?.trim()) {
      const usernameTaken = await prisma.user.findFirst({
        where: { username: validated.username.trim().toLowerCase(), NOT: { id: user.id } },
      });
      if (usernameTaken) return { success: false, error: 'Username already taken.' };
      updateData.username = validated.username.trim().toLowerCase();
    }

    if (validated.newPassword?.trim()) {
      if (!validated.currentPassword?.trim()) {
        return { success: false, error: 'Current password is required to set a new one.' };
      }
      const valid = user.password ? await verifyPassword(validated.currentPassword, user.password) : false;
      if (!valid) return { success: false, error: 'Current password is incorrect.' };
      updateData.password = await hashPassword(validated.newPassword);
      // R-10: an explicit password change always satisfies the forced rotation.
      updateData.mustChangePassword = false;
    }

    if (Object.keys(updateData).length === 0) {
      return { success: false, error: 'No changes to save.' };
    }

    const updated = await prisma.user.update({ where: { id: user.id }, data: updateData });

    // Refresh session cookie with new name/email/username (and the rotated flag).
    await setSessionCookie({
      userId: updated.id,
      username: updated.username,
      name: updated.name,
      email: updated.email,
      avatar: updated.avatar ?? undefined,
      mustChangePassword: updated.mustChangePassword,
    });

    return { success: true };
  } catch (err) {
    console.error('[updateAccountAction]', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}

// ─── R-10: forced password rotation ──────────────────────────────────────────

const forcePasswordSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, 'Use at least 8 characters.')
      .max(128, 'Use at most 128 characters.'),
    confirmPassword: z.string().min(1, 'Confirm the new password.'),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: 'The passwords do not match.',
    path: ['confirmPassword'],
  });

/**
 * Change the password of a session flagged by `mustChangePassword`.
 *
 * Uses `getSession()` directly (not `requireSession()`) so the forced-change
 * gate cannot redirect the action into a loop. The action refuses to run for a
 * session that is not flagged: an unflagged user must go through
 * `updateAccountAction`, which verifies the current password.
 */
export async function forceChangePasswordAction(input: {
  newPassword: string;
  confirmPassword: string;
}): Promise<UpdateAccountResult> {
  const session = await getSession();
  if (!session) return { success: false, error: 'Not authenticated.' };
  if (!session.mustChangePassword) {
    return { success: false, error: 'Use account settings to change your password.' };
  }

  const parsed = forcePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid password.' };
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return { success: false, error: 'User not found.' };

    // A forced rotation must actually rotate: refuse the current password.
    if (user.password && (await verifyPassword(parsed.data.newPassword, user.password))) {
      return { success: false, error: 'Choose a password different from the current one.' };
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        password: await hashPassword(parsed.data.newPassword),
        mustChangePassword: false,
      },
    });

    // Re-issue the session without the flag so middleware lets the dashboard through.
    await setSessionCookie({
      userId: updated.id,
      username: updated.username,
      name: updated.name,
      email: updated.email,
      avatar: updated.avatar ?? undefined,
      mustChangePassword: false,
    });

    return { success: true };
  } catch (err) {
    console.error('[forceChangePasswordAction]', err);
    return { success: false, error: 'Something went wrong. Please try again.' };
  }
}
