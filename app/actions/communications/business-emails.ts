'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import {
  createBusinessEmailSchema,
  firstIssueMessage,
  idPairSchema,
  sendBusinessEmailSchema,
  updateBusinessEmailSchema,
} from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import { logActivity } from '@/lib/audit/activity-log.server';
import { getSmtpTransporter, resolveSmtpConfig } from '@/lib/email/smtp-resolver.server';

// ─── Types ────────────────────────────────────────────────────────────────────

export type BusinessEmailType = 'quotation' | 'contract' | 'project_start' | 'custom';
export type BusinessEmailStatus = 'draft' | 'sent';

export interface BusinessEmailRecord {
  id: string;
  companyId: string;
  clientId: string | null;
  type: BusinessEmailType;
  subject: string;
  body: string;
  status: BusinessEmailStatus;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBusinessEmailInput {
  companyId: string;
  clientId?: string | null;
  type: BusinessEmailType;
  subject: string;
  body: string;
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getBusinessEmailById(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.businessEmail.findFirst({ where: { id, companyId } });
    if (!data) return { success: false as const, error: 'Not found' };
    return {
      success: true as const,
      data: {
        ...data,
        type: data.type as BusinessEmailType,
        status: data.status as BusinessEmailStatus,
        sentAt: data.sentAt?.toISOString() ?? null,
        createdAt: data.createdAt.toISOString(),
        updatedAt: data.updatedAt.toISOString(),
      },
    };
  } catch (e) {
    return { success: false as const, error: String(e) };
  }
}

export async function getAllBusinessEmails(companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const data = await prisma.businessEmail.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      success: true as const,
      data: data.map((e) => ({
        ...e,
        type: e.type as BusinessEmailType,
        status: e.status as BusinessEmailStatus,
        sentAt: e.sentAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
        updatedAt: e.updatedAt.toISOString(),
      })),
    };
  } catch (e) {
    return { success: false as const, error: String(e) };
  }
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createBusinessEmail(input: CreateBusinessEmailInput) {
  const session = await requireTenantAccess(input.companyId);
  const permission = await requirePermission(session, 'billing', 'create');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate before any write.
  const parsed = createBusinessEmailSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const data = await prisma.businessEmail.create({
      data: {
        companyId: validated.companyId,
        clientId: validated.clientId ?? null,
        type: validated.type,
        subject: validated.subject,
        body: validated.body,
        status: 'draft',
      },
    });
    await logActivity(session, {
      action: 'business_email.create',
      entityType: 'business_email',
      entityId: data.id,
      entityLabel: data.subject,
    });
    return {
      success: true as const,
      data: {
        ...data,
        type: data.type as BusinessEmailType,
        status: data.status as BusinessEmailStatus,
        sentAt: data.sentAt?.toISOString() ?? null,
        createdAt: data.createdAt.toISOString(),
        updatedAt: data.updatedAt.toISOString(),
      },
    };
  } catch (e) {
    return { success: false as const, error: String(e) };
  }
}

export async function updateBusinessEmail(
  id: string,
  companyId: string,
  input: Partial<Omit<CreateBusinessEmailInput, 'companyId'>>,
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the patch before any write.
  const parsed = updateBusinessEmailSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;
  try {
    const existing = await prisma.businessEmail.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Email not found' };
    const data = await prisma.businessEmail.update({
      where: { id },
      data: {
        ...(validated.clientId !== undefined && { clientId: validated.clientId }),
        ...(validated.type && { type: validated.type }),
        ...(validated.subject && { subject: validated.subject }),
        ...(validated.body !== undefined && { body: validated.body }),
      },
    });
    await logActivity(session, {
      action: 'business_email.update',
      entityType: 'business_email',
      entityId: id,
      entityLabel: data.subject,
    });
    return {
      success: true as const,
      data: {
        ...data,
        type: data.type as BusinessEmailType,
        status: data.status as BusinessEmailStatus,
        sentAt: data.sentAt?.toISOString() ?? null,
        createdAt: data.createdAt.toISOString(),
        updatedAt: data.updatedAt.toISOString(),
      },
    };
  } catch (e) {
    return { success: false as const, error: String(e) };
  }
}

export async function deleteBusinessEmail(id: string, companyId: string) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'delete');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  const parsedIds = idPairSchema.safeParse({ id, companyId });
  if (!parsedIds.success) {
    return { success: false as const, error: firstIssueMessage(parsedIds.error) };
  }
  try {
    const existing = await prisma.businessEmail.findFirst({ where: { id, companyId } });
    if (!existing) return { success: false as const, error: 'Email not found' };
    await prisma.businessEmail.delete({ where: { id } });
    await logActivity(session, {
      action: 'business_email.delete',
      entityType: 'business_email',
      entityId: id,
      entityLabel: existing.subject,
    });
    return { success: true as const };
  } catch (e) {
    return { success: false as const, error: String(e) };
  }
}

// ─── Send ──────────────────────────────────────────────────────────────────────

export async function sendBusinessEmail(id: string, companyId: string, toEmail: string, cc: string[] = []) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  // B2: validate the recipient and every CC address before any mail is sent.
  const parsed = sendBusinessEmailSchema.safeParse({ id, companyId, toEmail, cc });
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;

  try {
    // B21: DB-first SMTP (Company Settings) with env fallback, via the shared resolver.
    const smtp = await resolveSmtpConfig(companyId);
    const transporter = smtp ? await getSmtpTransporter(companyId) : null;
    if (!smtp || !transporter) {
      return {
        success: false as const,
        error: 'SMTP is not configured. Set it in Settings -> Email Configuration, or set SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM in your environment.',
      };
    }

    const email = await prisma.businessEmail.findFirst({ where: { id, companyId } });
    if (!email) return { success: false as const, error: 'Email not found' };

    const company = await prisma.company.findUnique({ where: { id: companyId } });

    // Wrap plain body in a nice HTML email
    const bodyHtml = email.body
      .split('\n')
      .map((line) => `<p style="margin:0 0 10px;font-size:14px;color:#374151;line-height:1.7;">${line || '&nbsp;'}</p>`)
      .join('');

    const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:32px 16px;">
  <tr><td align="center">
    <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
      <tr><td style="background:#ffffff;padding:28px 40px;text-align:center;border-bottom:1px solid #e5e7eb;">
        <img src="https://dipencil.com/wp-content/uploads/2023/07/pencil-1-Recovered.png" alt="${company?.name ?? 'diPencil Panel'}" width="140" style="max-width:140px;height:auto;display:block;margin:0 auto;border:0;" />
      </td></tr>
      <tr><td style="padding:32px 40px;">${bodyHtml}</td></tr>
      <tr><td style="background:#f9fafb;padding:20px 40px;border-top:1px solid #e5e7eb;text-align:center;">
        <p style="margin:0;font-size:12px;color:#9ca3af;">Pencil for E-Marketing Ltd &middot; Hosting &amp; Digital System Provider</p>
        <p style="margin:4px 0 0;font-size:11px;color:#d1d5db;">${company?.email ?? ''}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

    const validCc = (validated.cc ?? []).map((e) => e.trim()).filter((e) => e && e !== toEmail);

    await transporter.sendMail({
      from: `"${smtp.fromName}" <${smtp.from}>`,
      to: validated.toEmail,
      ...(validCc.length > 0 && { cc: validCc.join(', ') }),
      subject: email.subject,
      text: email.body,
      html,
    });

    await prisma.businessEmail.update({
      where: { id },
      data: { status: 'sent', sentAt: new Date() },
    });

    await logActivity(session, {
      action: 'business_email.send',
      entityType: 'business_email',
      entityId: id,
      entityLabel: email.subject,
    });
    return { success: true as const };
  } catch (e) {
    console.error('[sendBusinessEmail] failed to send business email', e);
    return { success: false as const, error: 'Failed to send the email. Please check the SMTP settings and try again.' };
  }
}
