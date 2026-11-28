import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

const COOKIE_NAME = 'dipencil_session';

// '/invoice' is the tokenised public invoice view (batch 4, B22): the HMAC
// token in the URL is the credential and the page verifies it, so no
// session is required. Nothing else under /invoice is public.
const PUBLIC_PATHS = ['/login', '/invoice'];

/** R-10: reachable without a rotated password (the screen itself, sign-out target). */
const PASSWORD_CHANGE_PATHS = ['/change-password'];

/** Only real static assets may skip the session check. */
const STATIC_FILE_PATTERN =
  /\.(?:avif|css|gif|ico|jpe?g|js|json|map|otf|png|svg|ttf|txt|webmanifest|webp|woff2?|xml)$/i;

/**
 * Session secret from the environment only. There is no fallback: an unset
 * or empty AUTH_SECRET fails closed here instead of verifying sessions
 * against a published secret. The edge runtime cannot import
 * lib/auth/auth.ts, so this check intentionally mirrors it.
 */
function getSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error('AUTH_SECRET environment variable is not set. Set AUTH_SECRET in the environment to enable session verification.');
  }
  return new TextEncoder().encode(secret);
}

async function getSessionPayload(request: NextRequest): Promise<{ mustChangePassword?: boolean } | null> {
  const token = request.cookies.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const secret = getSecret();
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as { mustChangePassword?: boolean };
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Allow public paths, Next.js internals and real static assets.
  // `/api/*` is skipped here on purpose: every Route Handler verifies the
  // session itself (see lib/api-auth.ts) because it is a public endpoint.
  if (
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/')) ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    STATIC_FILE_PATTERN.test(pathname)
  ) {
    return NextResponse.next();
  }

  const payload = await getSessionPayload(request);
  const authed = payload !== null;

  // Redirect root → dashboard or login
  if (pathname === '/') {
    return NextResponse.redirect(
      new URL(authed ? '/dashboard' : '/login', request.url),
    );
  }

  // Protect all other routes
  if (!authed) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // R-10: a bootstrap session may only reach the password change screen.
  // This is a UX gate (edge runtime has no database); the security gate lives
  // in requireSession() / requireApiSession(), which read MySQL.
  if (
    payload?.mustChangePassword &&
    !PASSWORD_CHANGE_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))
  ) {
    return NextResponse.redirect(new URL('/change-password', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
