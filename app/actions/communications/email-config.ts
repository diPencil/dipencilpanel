'use server';

import { requireOperatorAdmin, requireTenantAccess } from '@/lib/auth/auth-guard';
import { firstIssueMessage, imapTestSchema, smtpTestSchema } from '@/lib/actions/validation';
import { prisma } from '@/lib/db/prisma';
import nodemailer from 'nodemailer';
import net from 'net';
import tls from 'tls';
import { decryptMailPassword, encryptMailPassword } from '@/lib/email/mail-credentials.server';

export interface SmtpTestInput {
  companyId: string;
  testRecipient?: string;
  host?: string;
  port?: number;
  encryption?: string;
  user?: string;
  pass?: string;
  fromName?: string;
  fromEmail?: string;
  timeout?: number;
  authEnabled?: boolean;
}

export interface ImapTestInput {
  companyId: string;
  protocol?: string;
  host?: string;
  port?: number;
  encryption?: string;
  user?: string;
  pass?: string;
  mailbox?: string;
}

/**
 * True when a stored value is already in `ivHex:cipherHex` form. Mirrors
 * the format check in lib/email/mail-credentials.server.ts; kept local so
 * that module keeps exactly its two exported functions.
 */
function isEncryptedMailPassword(value: string): boolean {
  const parts = value.split(':');
  if (parts.length !== 2) return false;
  const [ivHex, dataHex] = parts;
  return /^[0-9a-fA-F]{32}$/.test(ivHex) && /^[0-9a-fA-F]+$/.test(dataHex) && dataHex.length % 2 === 0;
}

/**
 * B29 lazy re-encrypt: a stored legacy-plaintext password that was just
 * used successfully is re-saved encrypted, so existing rows migrate on
 * first use without a data migration. Best effort only: a failure here
 * must never fail the test that already succeeded, and the value written
 * is the same plaintext, only encoded.
 */
async function reEncryptStoredPassword(
  companyId: string,
  field: 'smtpPass' | 'imapPass',
  stored: string | null | undefined,
): Promise<void> {
  if (!stored || isEncryptedMailPassword(stored)) return;
  try {
    await prisma.company.update({
      where: { id: companyId },
      data: { [field]: encryptMailPassword(stored.trim()) },
    });
  } catch {
    // Best effort; the mail test already succeeded.
  }
}

export async function testOutgoingSmtpAction(input: SmtpTestInput) {
  // A5: this sends a real email to an arbitrary recipient using company
  // SMTP credentials, so only the operator (Pencil) admin may run it -
  // companies have no admins of their own.
  const operatorSession = await requireOperatorAdmin();
  if (!operatorSession) {
    return { success: false as const, error: 'Forbidden: operator admin only' };
  }
  await requireTenantAccess(input.companyId);
  // B2: validate the supplied settings (port 1-65535, encryption enum,
  // valid recipient / sender emails) before any connection is attempted.
  // The stored-password decrypt and lazy re-encrypt below (batch 4, B29)
  // are untouched.
  const parsed = smtpTestSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;

  try {
    const company = await prisma.company.findUnique({ where: { id: validated.companyId } });

    const host = validated.host?.trim() || company?.smtpHost?.trim() || process.env.SMTP_HOST?.trim();
    const port = Number(validated.port ?? company?.smtpPort ?? process.env.SMTP_PORT ?? 465);
    const encryption = validated.encryption ?? company?.smtpEncryption ?? 'SSL';
    const user = validated.user?.trim() || company?.smtpUser?.trim() || process.env.SMTP_USER?.trim();
    // B29: the stored password is encrypted at rest; decrypt it before use.
    // A fresh password typed in the form takes precedence over the stored one.
    const pass = validated.pass?.trim() || decryptMailPassword(company?.smtpPass).trim() || process.env.SMTP_PASS?.trim();
    const fromName = validated.fromName?.trim() || company?.smtpFromName?.trim() || company?.name || 'diPencil Panel';
    const fromEmail = validated.fromEmail?.trim() || company?.smtpFromEmail?.trim() || company?.email || process.env.SMTP_FROM?.trim() || user;
    const timeout = Number(validated.timeout ?? company?.smtpTimeout ?? 30);
    const authEnabled = validated.authEnabled ?? company?.smtpAuthEnabled ?? true;

    if (!host) {
      return { success: false as const, error: 'SMTP Host is required.' };
    }

    const secure = encryption === 'SSL' || port === 465;

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: authEnabled && user ? { user, pass: pass || '' } : undefined,
      connectionTimeout: timeout * 1000,
      greetingTimeout: timeout * 1000,
      socketTimeout: timeout * 1000,
    });

    // 1. Verify connection
    await transporter.verify();

    // B29: the stored password just proved valid, so re-save it encrypted
    // when it is still legacy plaintext. Only when no fresh password was
    // typed for this test (the stored value is the one that was used).
    if (!validated.pass?.trim()) {
      await reEncryptStoredPassword(validated.companyId, 'smtpPass', company?.smtpPass);
    }

    // 2. If test recipient is provided, send real test email
    if (validated.testRecipient && validated.testRecipient.trim()) {
      const recipient = validated.testRecipient.trim();
      await transporter.sendMail({
        from: `"${fromName}" <${fromEmail || user}>`,
        to: recipient,
        subject: `[Verification] diPencil Panel SMTP Outgoing Test`,
        text: `This is a test email sent from diPencil Panel to verify your outgoing SMTP configuration.\n\nHost: ${host}:${port} (${encryption})\nTimestamp: ${new Date().toISOString()}`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
            <div style="margin-bottom: 20px;">
              <span style="display: inline-block; padding: 4px 10px; background-color: #ecfdf5; color: #059669; font-size: 12px; font-weight: 600; border-radius: 9999px;">SMTP Connected</span>
            </div>
            <h2 style="margin: 0 0 12px 0; color: #0f172a; font-size: 20px;">Outgoing Mail Verified</h2>
            <p style="margin: 0 0 16px 0; color: #475569; font-size: 14px; line-height: 1.5;">
              Congratulations! Your SMTP settings in <strong>diPencil Panel</strong> have been tested and verified successfully.
            </p>
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; font-size: 12px; color: #334155; line-height: 1.6;">
              <div><strong>Host:</strong> ${host}</div>
              <div><strong>Port:</strong> ${port} (${encryption})</div>
              <div><strong>Sender:</strong> ${fromName} &lt;${fromEmail}&gt;</div>
              <div><strong>Recipient:</strong> ${recipient}</div>
            </div>
            <p style="margin: 20px 0 0 0; font-size: 11px; color: #94a3b8;">
              diPencil Panel - System Verification Service
            </p>
          </div>
        `,
      });

      return {
        success: true as const,
        message: `SMTP connection verified and test email sent to ${recipient}.`,
      };
    }

    return {
      success: true as const,
      message: `SMTP connection to ${host}:${port} verified successfully.`,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { success: false as const, error: `SMTP Error: ${errorMsg}` };
  }
}

export async function testIncomingMailAction(input: ImapTestInput) {
  // A5: this probes the company mail server with stored credentials, so
  // only the operator (Pencil) admin may run it - companies have no
  // admins of their own.
  const operatorSession = await requireOperatorAdmin();
  if (!operatorSession) {
    return { success: false as const, error: 'Forbidden: operator admin only' };
  }
  await requireTenantAccess(input.companyId);
  // B2: validate the supplied settings (port 1-65535, encryption /
  // protocol enums) before any connection is attempted. The lazy
  // re-encrypt below (batch 4, B29) is untouched.
  const parsed = imapTestSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false as const, error: firstIssueMessage(parsed.error) };
  }
  const validated = parsed.data;

  try {
    const company = await prisma.company.findUnique({ where: { id: validated.companyId } });

    const host = validated.host?.trim() || company?.imapHost?.trim();
    const port = Number(validated.port ?? company?.imapPort ?? 993);
    const protocol = validated.protocol || company?.imapProtocol || 'IMAP';
    const encryption = validated.encryption ?? company?.imapEncryption ?? 'SSL';

    if (!host) {
      return { success: false as const, error: 'Incoming Host is required.' };
    }

    // Test network connection and TLS handshake
    const isTls = encryption === 'SSL' || port === 993 || port === 995;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Connection to ${host}:${port} timed out after 10 seconds.`));
      }, 10000);

      if (isTls) {
        const socket = tls.connect(
          {
            host,
            port,
            rejectUnauthorized: false,
            timeout: 8000,
          },
          () => {
            clearTimeout(timer);
            socket.end();
            resolve();
          },
        );
        socket.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        socket.on('timeout', () => {
          clearTimeout(timer);
          socket.destroy();
          reject(new Error(`TLS connection to ${host}:${port} timed out.`));
        });
      } else {
        const socket = net.createConnection({ host, port, timeout: 8000 }, () => {
          clearTimeout(timer);
          socket.end();
          resolve();
        });
        socket.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        socket.on('timeout', () => {
          clearTimeout(timer);
          socket.destroy();
          reject(new Error(`Socket connection to ${host}:${port} timed out.`));
        });
      }
    });

    // B29: re-save a stored legacy-plaintext IMAP password encrypted.
    // This test only proves connectivity, not the password, but the
    // re-encryption only re-encodes the same stored plaintext, so it is
    // safe to do here; the password itself is never used by this test.
    await reEncryptStoredPassword(validated.companyId, 'imapPass', company?.imapPass);

    return {
      success: true as const,
      message: `Incoming ${protocol} server (${host}:${port}) connection tested successfully.`,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { success: false as const, error: `Incoming Mail Error: ${errorMsg}` };
  }
}

