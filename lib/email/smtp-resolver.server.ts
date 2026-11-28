/**
 * Shared SMTP resolver (batch 4, B21). Server-only.
 *
 * DB-first: SMTP settings come from Company Settings (Company.smtpHost and
 * friends) and fall back to the SMTP_* environment variables only when the
 * company has no SMTP host stored. Returns null when neither source is
 * configured, so callers can fail with a generic message.
 *
 * The stored DB password is decrypted with decryptMailPassword from
 * ./mail-credentials.server (owned by worker W4B). That helper returns
 * legacy plaintext values as-is, so mail keeps working before re-encryption.
 * Env passwords are used as-is and are never decrypted. No password value
 * is ever logged or returned to a caller.
 */

import nodemailer from 'nodemailer';
import { prisma } from '@/lib/db/prisma';
import { decryptMailPassword } from './mail-credentials.server';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
}

const FALLBACK_FROM_NAME = 'diPencil Panel';

function parsePort(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export async function resolveSmtpConfig(companyId: string): Promise<SmtpConfig | null> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      name: true,
      email: true,
      smtpHost: true,
      smtpPort: true,
      smtpEncryption: true,
      smtpUser: true,
      smtpPass: true,
      smtpFromName: true,
      smtpFromEmail: true,
      smtpAuthEnabled: true,
    },
  });

  // DB-first: a stored host wins outright. Env is only a fallback when the
  // company has no host stored, never mixed field by field with DB values.
  const dbHost = company?.smtpHost?.trim() || '';
  if (dbHost) {
    const authEnabled = company?.smtpAuthEnabled ?? true;
    const user = company?.smtpUser?.trim() || '';
    const pass = decryptMailPassword(company?.smtpPass);
    const port = company?.smtpPort ?? parsePort(process.env.SMTP_PORT, 465);
    const from =
      company?.smtpFromEmail?.trim() ||
      company?.email?.trim() ||
      process.env.SMTP_FROM?.trim() ||
      user;
    if (authEnabled && (!user || !pass)) return null;
    if (!from) return null;
    return {
      host: dbHost,
      port,
      secure: company?.smtpEncryption === 'SSL' || port === 465,
      user,
      pass,
      from,
      fromName: company?.smtpFromName?.trim() || company?.name?.trim() || FALLBACK_FROM_NAME,
    };
  }

  const host = process.env.SMTP_HOST?.trim() || '';
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const from = process.env.SMTP_FROM?.trim() || user;
  const port = parsePort(process.env.SMTP_PORT, 465);
  if (!host || !user || !pass || !from) return null;
  return {
    host,
    port,
    secure: port === 465,
    user,
    pass,
    from,
    fromName: company?.name?.trim() || FALLBACK_FROM_NAME,
  };
}

export async function getSmtpTransporter(companyId: string): Promise<nodemailer.Transporter | null> {
  const config = await resolveSmtpConfig(companyId);
  if (!config) return null;
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
  });
}
