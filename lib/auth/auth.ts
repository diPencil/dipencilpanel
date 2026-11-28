/**
 * Authentication utilities - session via HTTP-only JWT cookie.
 * Ready to upgrade to Auth.js / NextAuth later.
 */

import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/db/prisma';

// ─── constants ────────────────────────────────────────────────────────────────

const COOKIE_NAME = 'dipencil_session';
const SESSION_DURATION = 7 * 24 * 60 * 60; // 7 days in seconds

/**
 * Session signing secret from the environment only. There is no fallback:
 * an unset or empty AUTH_SECRET fails closed here, at first use, so a
 * misconfigured deployment can never mint or accept sessions signed with
 * a published secret. Callers must not catch this error as an invalid token.
 */
function getSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error('AUTH_SECRET environment variable is not set. Set AUTH_SECRET in the environment to enable session signing and verification.');
  }
  return new TextEncoder().encode(secret);
}

// ─── types ────────────────────────────────────────────────────────────────────

export interface SessionPayload {
  userId: string;
  username: string;
  name: string;
  email: string;
  avatar?: string;
  /** R-10: mirrored into the JWT so middleware can redirect without a DB read. */
  mustChangePassword?: boolean;
  isAuthenticated: true;
}

// ─── password helpers (bcryptjs - server-only) ───────────────────────────────

export async function hashPassword(plain: string): Promise<string> {
  const bcrypt = await import('bcryptjs');
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  const bcrypt = await import('bcryptjs');
  return bcrypt.compare(plain, hash);
}

// ─── JWT session ──────────────────────────────────────────────────────────────

export async function createSessionToken(payload: Omit<SessionPayload, 'isAuthenticated'>): Promise<string> {
  // Never put avatar (base64) in the JWT - it exceeds cookie size limits (~4KB) and breaks the session.
  const jwtPayload = { ...payload };
  delete jwtPayload.avatar;
  return new SignJWT({ ...jwtPayload, isAuthenticated: true })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DURATION}s`)
    .sign(getSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  const secret = getSecret();
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

/** userId from the session JWT only (no DB). Use when `getSession()` is null but the cookie may still be valid (e.g. logout). */
export async function getUserIdFromSessionCookie(): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const p = await verifySessionToken(token);
  return p?.userId ?? null;
}

/** When the current JWT was issued (start of this browser session for "session duration"). */
export async function getSessionTokenIssuedAt(): Promise<Date | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const secret = getSecret();
  try {
    const { payload } = await jwtVerify(token, secret);
    const raw = payload.iat;
    const sec =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string'
          ? Number(raw)
          : typeof raw === 'bigint'
            ? Number(raw)
            : NaN;
    if (!Number.isFinite(sec)) return null;
    return new Date(sec * 1000);
  } catch {
    return null;
  }
}

// ─── cookie helpers (server-only, use inside Server Actions / Route Handlers) ─

export async function setSessionCookie(payload: Omit<SessionPayload, 'isAuthenticated'>, remember = false): Promise<void> {
  const token = await createSessionToken(payload);
  const jar = await cookies();
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: remember ? SESSION_DURATION : undefined, // undefined = session cookie
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
}

export async function getSession(): Promise<SessionPayload | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const jwtPayload = await verifySessionToken(token);
  if (!jwtPayload?.userId) return null;

  try {
    const user = await prisma.user.findUnique({
      where: { id: jwtPayload.userId },
      select: {
        id: true,
        username: true,
        name: true,
        email: true,
        avatar: true,
        status: true,
        mustChangePassword: true,
      },
    });
    if (!user || user.status !== 'active') return null;

    return {
      userId: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      avatar: user.avatar ?? undefined,
      mustChangePassword: user.mustChangePassword,
      isAuthenticated: true,
    };
  } catch (err) {
    console.error('[getSession] failed to load user', err);
    return null;
  }
}
