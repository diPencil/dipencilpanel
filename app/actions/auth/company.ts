'use server';

import { requireSession, requireOperatorAdmin, getSessionTenant } from '@/lib/auth/auth-guard';
import { hasPermission } from '@/lib/auth/api-auth';
import {
  createCompanySchema,
  firstIssueMessage,
  idSchema,
  updateCompanySchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import type { CompanyStatus } from '@prisma/client';
import { encryptMailPassword } from '@/lib/email/mail-credentials.server';
import { logActivity } from '@/lib/audit/activity-log.server';

// ─── Types ────────────────────────────────────────────────────────────────────

type CompanyInput = {
  name: string;
  ownerName?: string;
  email?: string;
  phone?: string;
  address?: string;
  vatNumber?: string;
  logo?: string;
  invoiceLogo?: string;
  invoiceEmailHeaderHtml?: string | null;
  invoiceEmailBodyHtml?: string | null;
  invoiceEmailFooterHtml?: string | null;
  reminderEmailHeaderHtml?: string | null;
  reminderEmailBodyHtml?: string | null;
  reminderEmailFooterHtml?: string | null;
  dipencilLogo?: string | null;
  dipencilSellerName?: string | null;
  dipencilSellerLines?: string | null;
  dipencilFooterLeft?: string | null;
  dipencilFooterRight?: string | null;
  clientInvoiceFooterLeft?: string | null;
  clientInvoiceFooterRight?: string | null;
  clientSellerName?: string | null;
  projectName?: string | null;
  favicon?: string | null;
  loginLogo?: string | null;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpEncryption?: string | null;
  smtpUser?: string | null;
  smtpPass?: string | null;
  smtpFromName?: string | null;
  smtpFromEmail?: string | null;
  smtpTimeout?: number | null;
  smtpAuthEnabled?: boolean | null;
  imapProtocol?: string | null;
  imapHost?: string | null;
  imapPort?: number | null;
  imapEncryption?: string | null;
  imapUser?: string | null;
  imapPass?: string | null;
  imapMailbox?: string | null;
  currency?: string;
  taxRate?: number;
  exchangeRates?: string;
  status?: CompanyStatus;
};

// ─── Queries ──────────────────────────────────────────────────────────────────

/**
 * A11: mail passwords never leave the server. Strip the stored values from a
 * company row and report only whether each password is set.
 */
function withoutMailPasswords<T extends { smtpPass?: string | null; imapPass?: string | null; taxRate?: unknown }>(
  row: T,
): Omit<T, 'smtpPass' | 'imapPass' | 'taxRate'> & {
  taxRate: number;
  smtpConfigured: boolean;
  imapConfigured: boolean;
} {
  const { smtpPass, imapPass, taxRate, ...rest } = row;
  return {
    ...rest,
    // Decimal fix: Prisma returns taxRate as a Decimal object, and Next.js
    // flight serialization rejects Decimal values passed to Client
    // Components. Convert it to a plain number here, on the server.
    taxRate: taxRate == null ? 0 : Number(taxRate),
    smtpConfigured: Boolean(smtpPass),
    imapConfigured: Boolean(imapPass),
  };
}

export async function getPublicBranding() {
  try {
    const comp = await prisma.company.findFirst({
      select: {
        name: true,
        projectName: true,
        logo: true,
        loginLogo: true,
        favicon: true,
      },
    });
    return {
      success: true as const,
      data: {
        name: comp?.name || 'Pencil for E-Marketing LLC',
        projectName: comp?.projectName || 'diPencil Panel',
        logo: comp?.logo || '/pencil-logo.png',
        loginLogo: comp?.loginLogo || '/favicon.png',
        favicon: comp?.favicon || '/favicon.svg',
      },
    };
  } catch {
    return {
      success: true as const,
      data: {
        name: 'Pencil for E-Marketing LLC',
        projectName: 'diPencil Panel',
        logo: '/pencil-logo.png',
        loginLogo: '/favicon.png',
        favicon: '/favicon.svg',
      },
    };
  }
}

export async function getCompanies() {
  await requireSession();
  try {
    const tenant = await getSessionTenant();
    if (!tenant) return { success: false as const, error: 'Unauthorized' };

    const user = await prisma.user.findUnique({
      where: { id: tenant.session.userId },
      select: { companyId: true, role: { select: { permissions: true } } },
    });
    const isSuperAdmin = user?.role?.permissions ? hasPermission(user.role.permissions, '*', 'view') : false;

    // Super admins (operator console) may list every company. Everyone else
    // only ever sees their own tenant.
    const rows = await prisma.company.findMany({
      where: isSuperAdmin ? undefined : { id: tenant.companyId },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { users: true } } },
    });
    const data = rows.map((row) => withoutMailPasswords(row));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function getCompany(id: string) {
  await requireSession();
  try {
    const tenant = await getSessionTenant();
    if (!tenant) return { success: false as const, error: 'Unauthorized' };

    const user = await prisma.user.findUnique({
      where: { id: tenant.session.userId },
      select: { companyId: true, role: { select: { permissions: true } } },
    });
    const isSuperAdmin = user?.role?.permissions ? hasPermission(user.role.permissions, '*', 'view') : false;
    if (!isSuperAdmin && user?.companyId !== id) {
      return { success: false as const, error: 'Company not found' };
    }

    const row = await prisma.company.findUnique({ where: { id } });
    if (!row) return { success: false as const, error: 'Company not found' };
    const data = withoutMailPasswords(row);
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createCompany(input: CompanyInput) {
  // Companies are Pencil-side records: only a Pencil admin (operator)
  // may create them. Companies have no admin accounts of their own.
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  // B2: validate before any write. Mail passwords are still encrypted
  // on write below (batch 4, B29); validation runs on the plain input.
  const parsed = createCompanySchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    // B29: encrypt mail passwords at rest; only a non-empty value is stored.
    const data: CompanyInput = { ...validated };
    if (typeof data.smtpPass === 'string' && data.smtpPass.trim() !== '') {
      data.smtpPass = encryptMailPassword(data.smtpPass.trim());
    }
    if (typeof data.imapPass === 'string' && data.imapPass.trim() !== '') {
      data.imapPass = encryptMailPassword(data.imapPass.trim());
    }
    // Engineer decision 2026-11-28: companies have no users or admins of
    // their own, so creating a company no longer provisions default
    // roles or a first admin user. Panel users are Pencil staff only.
    const company = await prisma.company.create({ data });
    await logActivity(session, {
      action: 'company.create',
      entityType: 'company',
      entityId: company.id,
      entityLabel: company.name,
    });
    return {
      success: true as const,
      data: withoutMailPasswords(company),
    };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

const ALLOWED_COMPANY_UPDATE_KEYS = [
  'name',
  'ownerName',
  'email',
  'phone',
  'address',
  'vatNumber',
  'logo',
  'invoiceLogo',
  'invoiceEmailHeaderHtml',
  'invoiceEmailBodyHtml',
  'invoiceEmailFooterHtml',
  'reminderEmailHeaderHtml',
  'reminderEmailBodyHtml',
  'reminderEmailFooterHtml',
  'dipencilLogo',
  'dipencilSellerName',
  'dipencilSellerLines',
  'dipencilFooterLeft',
  'dipencilFooterRight',
  'clientInvoiceFooterLeft',
  'clientInvoiceFooterRight',
  'clientSellerName',
  'projectName',
  'favicon',
  'loginLogo',
  'smtpHost',
  'smtpPort',
  'smtpEncryption',
  'smtpUser',
  'smtpPass',
  'smtpFromName',
  'smtpFromEmail',
  'smtpTimeout',
  'smtpAuthEnabled',
  'imapProtocol',
  'imapHost',
  'imapPort',
  'imapEncryption',
  'imapUser',
  'imapPass',
  'imapMailbox',
  'currency',
  'taxRate',
  'exchangeRates',
  'status',
] as const;

export async function updateCompany(id: string, input: Partial<CompanyInput>) {
  // A5 + engineer decision 2026-11-28: company settings include SMTP/IMAP
  // credentials and mail templates, and companies are managed by Pencil
  // only - so only a Pencil admin (operator) may change any company's
  // settings, including Pencil's own (the Settings page uses this too).
  const activitySession = await requireOperatorAdmin();
  if (!activitySession) return { success: false as const, error: 'Forbidden' };
  // B2: validate the patch before any write.
  const parsed = updateCompanySchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const cleanData: Record<string, unknown> = {};
    for (const key of ALLOWED_COMPANY_UPDATE_KEYS) {
      const val = (validated as Record<string, unknown>)[key];
      if (val !== undefined) {
        cleanData[key] = val;
      }
    }

    // A11: a blank mail password means "keep the stored one". Never overwrite
    // a stored password with an empty value: the edit form sends blank when
    // the user did not type a new password.
    if (typeof cleanData.smtpPass === 'string' && cleanData.smtpPass.trim() === '') {
      delete cleanData.smtpPass;
    }
    if (typeof cleanData.imapPass === 'string' && cleanData.imapPass.trim() === '') {
      delete cleanData.imapPass;
    }

    // B29: encrypt mail passwords at rest (AES-256-CBC, `iv:cipher` hex).
    // Blank values were deleted above, so only a newly typed password
    // reaches here and the stored value is never overwritten with ''.
    if (typeof cleanData.smtpPass === 'string' && cleanData.smtpPass.trim() !== '') {
      cleanData.smtpPass = encryptMailPassword(cleanData.smtpPass.trim());
    }
    if (typeof cleanData.imapPass === 'string' && cleanData.imapPass.trim() !== '') {
      cleanData.imapPass = encryptMailPassword(cleanData.imapPass.trim());
    }

    // B27: rates are stored per base currency ("1 USD = 50 EGP"). If the base
    // currency changes, the stored rates would be read under the new base and
    // every conversion would be wrong, so clear them. The user re-generates
    // rates for the new base in Settings, Currency & Rates. An explicit
    // exchangeRates payload in the same call is respected as-is.
    if (typeof cleanData.currency === 'string' && !('exchangeRates' in cleanData)) {
      const stored = await prisma.company.findUnique({
        where: { id },
        select: { currency: true },
      });
      if (stored && stored.currency !== cleanData.currency) {
        cleanData.exchangeRates = null;
      }
    }

    const updated = await prisma.company.update({
      where: { id },
      data: cleanData as Partial<CompanyInput>,
    });
    await logActivity(activitySession, {
      action: 'company.update',
      entityType: 'company',
      entityId: updated.id,
      entityLabel: updated.name,
      // Field names only; mail passwords are flagged, never valued.
      details: {
        fields: Object.keys(cleanData).filter((key) => key !== 'smtpPass' && key !== 'imapPass'),
        smtpPasswordChanged: 'smtpPass' in cleanData,
        imapPasswordChanged: 'imapPass' in cleanData,
      },
    });
    return { success: true as const, data: withoutMailPasswords(updated) };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteCompany(id: string) {
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  const parsedId = idSchema.safeParse(id);
  if (!parsedId.success) {
    return { success: false as const, error: firstIssueMessage(parsedId.error) };
  }
  try {
    const oldest = await prisma.company.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (oldest?.id === id) {
      return { success: false as const, error: 'Cannot delete the primary operator company.' };
    }
    const existing = await prisma.company.findUnique({
      where: { id },
      select: { name: true },
    });
    await prisma.company.delete({ where: { id } });
    await logActivity(session, {
      action: 'company.delete',
      entityType: 'company',
      entityId: id,
      entityLabel: existing?.name ?? null,
    });
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
