'use server';

import { requireTenantAccess } from '@/lib/auth/auth-guard';
import { requirePermission } from '@/lib/auth/api-auth';
import { logActivity } from '@/lib/audit/activity-log.server';
import { sendReminderEmailSchema } from '@/lib/actions/validation';

import { prisma } from '@/lib/db/prisma';
import nodemailer from 'nodemailer';
import { buildReminderEmailHtml } from '@/lib/email/reminder-email-build';
import { resolveSmtpConfig } from '@/lib/email/smtp-resolver.server';

// ─── Types ────────────────────────────────────────────────────────────────────

export type ServiceType = 'domain' | 'hosting' | 'vps' | 'email' | 'website' | 'mobile_app';

export interface ReminderItem {
  /** "sub_<id>" for subscription-based, else raw service id */
  serviceId: string;
  serviceType: ServiceType;
  serviceName: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  expiryDate: string;
  daysLeft: number;
  price: number;
  currency: string;
  /** Subscription id if linked, null if raw service */
  subscriptionId: string | null;
  lastSentAt: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function daysFromNow(date: string | Date | null | undefined): number {
  if (!date) return 9999;
  const d = new Date(date);
  if (isNaN(d.getTime())) return 9999;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

// ─── Get all reminder items ────────────────────────────────────────────────────
// Primary source: Subscription table (covers all service types when a subscription exists)
// Fallback: raw service tables for services with no linked subscription

export async function getReminderItems(
  companyId: string,
): Promise<{ success: true; data: ReminderItem[] } | { success: false; error: string }> {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'view');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }
  try {
    const [subscriptions, domains, hosting, vps, emails, websites, mobileApps, clients, reminderLogs, company] =
      await Promise.all([
        prisma.subscription.findMany({ where: { companyId }, orderBy: { endDate: 'asc' } }),
        prisma.domain.findMany({ where: { companyId } }),
        prisma.hosting.findMany({ where: { companyId } }),
        prisma.vPS.findMany({ where: { companyId } }),
        prisma.email.findMany({ where: { companyId } }),
        prisma.website.findMany({ where: { companyId } }),
        prisma.mobileApp.findMany({ where: { companyId } }),
        prisma.client.findMany({ where: { companyId } }),
        prisma.reminderLog.findMany({ where: { companyId }, orderBy: { sentAt: 'desc' } }),
        prisma.company.findUnique({ where: { id: companyId } }),
      ]);

    const clientMap = new Map(clients.map((c) => [c.id, c]));
    const defaultCurrency = company?.currency ?? 'USD';

    // Build last-sent map: serviceId → last sentAt
    const lastSentMap = new Map<string, string>();
    for (const log of reminderLogs) {
      if (!lastSentMap.has(log.serviceId)) {
        lastSentMap.set(log.serviceId, log.sentAt.toISOString());
      }
    }

    const items: ReminderItem[] = [];

    // ── 1. Subscriptions (primary - covers all linked service types) ─────────
    const subscribedServiceIds = new Set<string>(); // track to avoid duplicates from raw tables

    for (const sub of subscriptions) {
      const days = daysFromNow(sub.endDate);
      if (days > 60) continue;

      const client = clientMap.get(sub.clientId);
      if (!client?.email) continue;

      // Map subscription serviceId to de-dup
      subscribedServiceIds.add(sub.serviceId);

      const serviceId = `sub_${sub.id}`;
      items.push({
        serviceId,
        serviceType: sub.serviceType as ServiceType,
        serviceName: sub.serviceName ?? sub.planName ?? sub.serviceId,
        clientId: sub.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: sub.endDate.toISOString(),
        daysLeft: days,
        // Decimal fix: Subscription.price is a Decimal; convert it to a
        // plain number here, on the server, before it reaches the client.
        price: Number(sub.price ?? 0),
        currency: sub.currency ?? defaultCurrency,
        subscriptionId: sub.id,
        lastSentAt: lastSentMap.get(serviceId) ?? null,
      });
    }

    // ── 2. Raw service tables (fallback for services with no subscription) ───

    // Domains without subscription
    for (const d of domains) {
      if (subscribedServiceIds.has(d.id)) continue;
      const days = daysFromNow(d.expiryDate);
      if (days > 60) continue;
      const client = clientMap.get(d.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: d.id,
        serviceType: 'domain',
        serviceName: `${d.name}${d.tld}`,
        clientId: d.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: d.expiryDate.toISOString(),
        daysLeft: days,
        price: 0,
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(d.id) ?? null,
      });
    }

    // Hosting without subscription
    for (const h of hosting) {
      if (subscribedServiceIds.has(h.id) || !h.expiryDate) continue;
      const days = daysFromNow(h.expiryDate);
      if (days > 60) continue;
      const client = clientMap.get(h.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: h.id,
        serviceType: 'hosting',
        serviceName: h.name,
        clientId: h.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: h.expiryDate.toISOString(),
        daysLeft: days,
        price: 0,
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(h.id) ?? null,
      });
    }

    // VPS without subscription
    for (const v of vps) {
      if (subscribedServiceIds.has(v.id) || !v.expiryDate) continue;
      const days = daysFromNow(v.expiryDate);
      if (days > 60) continue;
      const client = clientMap.get(v.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: v.id,
        serviceType: 'vps',
        serviceName: v.name,
        clientId: v.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: v.expiryDate.toISOString(),
        daysLeft: days,
        price: 0,
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(v.id) ?? null,
      });
    }

    // Emails without subscription
    for (const e of emails) {
      if (subscribedServiceIds.has(e.id) || !e.expiryDate) continue;
      const days = daysFromNow(e.expiryDate);
      if (days > 60) continue;
      const client = clientMap.get(e.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: e.id,
        serviceType: 'email',
        serviceName: `${e.name}@${e.domain}`,
        clientId: e.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: e.expiryDate.toISOString(),
        daysLeft: days,
        price: 0,
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(e.id) ?? null,
      });
    }

    // Websites without subscription
    for (const w of websites) {
      if (subscribedServiceIds.has(w.id) || !w.renewalDate) continue;
      const days = daysFromNow(w.renewalDate);
      if (days > 60) continue;
      const client = clientMap.get(w.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: w.id,
        serviceType: 'website',
        serviceName: w.name,
        clientId: w.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: w.renewalDate.toISOString(),
        daysLeft: days,
        // Decimal fix: Website.planPrice is a Decimal; `?? 0` alone does
        // not convert it, so wrap it in Number() here, on the server.
        price: Number(w.planPrice ?? 0),
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(w.id) ?? null,
      });
    }

    // Mobile Apps without subscription
    for (const m of mobileApps) {
      if (subscribedServiceIds.has(m.id) || !m.expiryDate) continue;
      const days = daysFromNow(m.expiryDate);
      if (days > 60) continue;
      const client = clientMap.get(m.clientId);
      if (!client?.email) continue;
      items.push({
        serviceId: m.id,
        serviceType: 'mobile_app',
        serviceName: m.name,
        clientId: m.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: m.expiryDate.toISOString(),
        daysLeft: days,
        // Decimal fix: MobileApp.price is a Decimal; `?? 0` alone does not
        // convert it, so wrap it in Number() here, on the server.
        price: Number(m.price ?? 0),
        currency: defaultCurrency,
        subscriptionId: null,
        lastSentAt: lastSentMap.get(m.id) ?? null,
      });
    }

    // Sort: most urgent first
    items.sort((a, b) => a.daysLeft - b.daysLeft);

    return { success: true, data: items };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

// ─── Send reminder email ───────────────────────────────────────────────────────

// B30: the client only ever sends identifiers. Every value that goes into
// the email (recipient, service name, price, expiry) is re-derived from the
// database here and checked against the caller's company. No client-supplied
// email, name, price or expiry is ever trusted at send time.

export interface ReminderRef {
  serviceType: ServiceType;
  /** "sub_<subscriptionId>" for subscription-based items, else the raw service id. */
  serviceId: string;
  /** Subscription id when the item is subscription-based, else null. */
  subscriptionId?: string | null;
  /** Client id from the list item, when known: cross-checked against the DB row. */
  clientId?: string | null;
}

type RawServiceRow = {
  id: string;
  clientId: string;
  serviceName: string;
  expiryDate: Date | null;
  price: number;
  currency: string;
};

/** Load a raw (subscription-less) service row for this company, or null. */
async function loadRawService(
  companyId: string,
  serviceType: ServiceType,
  serviceId: string,
  defaultCurrency: string,
): Promise<RawServiceRow | null> {
  switch (serviceType) {
    case 'domain': {
      const d = await prisma.domain.findFirst({ where: { id: serviceId, companyId } });
      if (!d) return null;
      return { id: d.id, clientId: d.clientId, serviceName: `${d.name}${d.tld}`, expiryDate: d.expiryDate, price: Number(d.price), currency: d.currency };
    }
    case 'hosting': {
      const h = await prisma.hosting.findFirst({ where: { id: serviceId, companyId } });
      if (!h) return null;
      return { id: h.id, clientId: h.clientId, serviceName: h.name, expiryDate: h.expiryDate, price: Number(h.price), currency: h.currency };
    }
    case 'vps': {
      const v = await prisma.vPS.findFirst({ where: { id: serviceId, companyId } });
      if (!v) return null;
      return { id: v.id, clientId: v.clientId, serviceName: v.name, expiryDate: v.expiryDate, price: Number(v.price), currency: v.currency };
    }
    case 'email': {
      const e = await prisma.email.findFirst({ where: { id: serviceId, companyId } });
      if (!e) return null;
      return { id: e.id, clientId: e.clientId, serviceName: `${e.name}@${e.domain}`, expiryDate: e.expiryDate, price: Number(e.price), currency: e.currency };
    }
    case 'website': {
      const w = await prisma.website.findFirst({ where: { id: serviceId, companyId } });
      if (!w) return null;
      return { id: w.id, clientId: w.clientId, serviceName: w.name, expiryDate: w.renewalDate, price: Number(w.planPrice), currency: defaultCurrency };
    }
    case 'mobile_app': {
      const m = await prisma.mobileApp.findFirst({ where: { id: serviceId, companyId } });
      if (!m) return null;
      return { id: m.id, clientId: m.clientId, serviceName: m.name, expiryDate: m.expiryDate, price: Number(m.price), currency: defaultCurrency };
    }
  }
}

export async function sendReminderEmail(
  companyId: string,
  ref: ReminderRef,
  paymentLink?: string,
  cc: string[] = [],
) {
  const session = await requireTenantAccess(companyId);
  const permission = await requirePermission(session, 'billing', 'edit');
  if (!permission.ok) {
    return { success: false as const, error: 'Forbidden' };
  }

  // Generic on purpose: a forged id, a deleted service and a service from
  // another company all look the same from the outside.
  const genericError = { success: false as const, error: 'Reminder is no longer available for this service.' };

  // B2: validate the identifiers (serviceType enum, non-empty serviceId,
  // CC addresses) before anything is re-derived. A validation failure
  // returns the same generic error as a forged id, on purpose.
  const parsed = sendReminderEmailSchema.safeParse({ companyId, ref, paymentLink, cc });
  if (!parsed.success) {
    return genericError;
  }
  const validated = parsed.data;
  const validRef = validated.ref;
  const validPaymentLink = validated.paymentLink;
  const validCcInput = validated.cc ?? [];

  try {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return genericError;
    const defaultCurrency = company.currency ?? 'USD';

    // ── Re-derive the reminder item from the DB ──────────────────────────
    let derived: ReminderItem | null = null;

    const subId = validRef.subscriptionId?.trim()
      ? validRef.subscriptionId
      : validRef.serviceId.startsWith('sub_')
        ? validRef.serviceId.slice(4)
        : null;

    if (subId) {
      const sub = await prisma.subscription.findUnique({ where: { id: subId } });
      if (!sub || sub.companyId !== companyId || sub.serviceType !== validRef.serviceType) {
        return genericError;
      }
      if (validRef.serviceId !== `sub_${sub.id}` && validRef.serviceId !== sub.serviceId) {
        return genericError;
      }
      const client = await prisma.client.findUnique({ where: { id: sub.clientId } });
      if (!client || client.companyId !== companyId || !client.email?.trim()) {
        return genericError;
      }
      derived = {
        serviceId: `sub_${sub.id}`,
        serviceType: sub.serviceType as ServiceType,
        serviceName: sub.serviceName ?? sub.planName ?? sub.serviceId,
        clientId: sub.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: sub.endDate.toISOString(),
        daysLeft: daysFromNow(sub.endDate),
        price: Number(sub.price),
        currency: sub.currency ?? defaultCurrency,
        subscriptionId: sub.id,
        lastSentAt: null,
      };
    } else {
      const raw = await loadRawService(companyId, validRef.serviceType, validRef.serviceId.trim(), defaultCurrency);
      if (!raw || !raw.expiryDate) return genericError;
      const client = await prisma.client.findUnique({ where: { id: raw.clientId } });
      if (!client || client.companyId !== companyId || !client.email?.trim()) {
        return genericError;
      }
      derived = {
        serviceId: raw.id,
        serviceType: validRef.serviceType,
        serviceName: raw.serviceName,
        clientId: raw.clientId,
        clientName: client.name,
        clientEmail: client.email,
        expiryDate: raw.expiryDate.toISOString(),
        daysLeft: daysFromNow(raw.expiryDate),
        price: raw.price,
        currency: raw.currency,
        subscriptionId: null,
        lastSentAt: null,
      };
    }

    if (!derived) return genericError;
    // Cross-check the client the caller claims against the DB row.
    if (validRef.clientId && validRef.clientId !== derived.clientId) {
      return genericError;
    }
    const item = derived;

    // Shared SMTP resolver (batch 4, B21): one rule for the whole panel
    // (DB-first, env only as fallback, never mixed field by field).
    // Reminder mail used to rebuild the same settings inline, which had
    // already drifted from the resolver. Resolve once here instead.
    const smtpConfig = await resolveSmtpConfig(companyId);
    if (!smtpConfig) {
      return { success: false as const, error: 'SMTP is not configured in Settings -> Email Configuration.' };
    }
    const fromName = smtpConfig.fromName;
    const fromEmail = smtpConfig.from;

    const serviceLabels: Record<ServiceType, string> = {
      domain: 'Domain',
      hosting: 'Hosting',
      vps: 'VPS Server',
      email: 'Email Service',
      website: 'Website',
      mobile_app: 'Mobile Application',
    };
    const serviceLabel = serviceLabels[item.serviceType];

    const expDate = new Date(item.expiryDate).toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric',
    });

    const urgencyLabel =
      item.daysLeft < 0 ? `Expired ${Math.abs(item.daysLeft)} day(s) ago`
      : item.daysLeft === 0 ? 'Expires TODAY'
      : `Expires in ${item.daysLeft} day(s)`;

    const html = buildReminderEmailHtml(
      {
        name: company?.name,
        email: company?.email,
        phone: company?.phone,
        reminderEmailHeaderHtml: company?.reminderEmailHeaderHtml ?? null,
        reminderEmailBodyHtml: company?.reminderEmailBodyHtml ?? null,
        reminderEmailFooterHtml: company?.reminderEmailFooterHtml ?? null,
      },
      item,
      validPaymentLink,
    );

    const text = [
      `Hello ${item.clientName},`,
      '',
      `Reminder: Your ${serviceLabel} "${item.serviceName}" ${urgencyLabel.toLowerCase()}.`,
      `Expiry date: ${expDate}`,
      item.price > 0 ? `Renewal price: ${item.currency} ${item.price.toFixed(2)}` : '',
      validPaymentLink ? `\nRenew here: ${validPaymentLink}` : '',
      '',
      '- Pencil for E-Marketing LLC · Hosting & Digital System Provider',
      'Mahmoud El-Sabbagh Technical Support Provider in the Middle East',
      'Phone: +20 100 377 8273 | Email: elsabbagh@dipencil.com',
    ].filter((l) => l !== undefined).join('\n');

    const transporter = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.secure,
      auth: smtpConfig.user ? { user: smtpConfig.user, pass: smtpConfig.pass } : undefined,
    });

    const to = item.clientEmail.trim();
    const validCc = validCcInput
      .map((e) => e.trim())
      .filter((e) => e && e.toLowerCase() !== to.toLowerCase());

    await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to,
      ...(validCc.length > 0 && { cc: validCc.join(', ') }),
      subject: `Reminder: ${item.serviceName} ${item.daysLeft < 0 ? 'has expired' : `expires in ${item.daysLeft} day(s)`}`,
      text,
      html,
    });

    // Log the reminder (use raw serviceId from the item)
    const logServiceId = item.serviceId; // e.g. "sub_xyz" or raw id
    await prisma.reminderLog.create({
      data: {
        companyId,
        clientId: item.clientId,
        serviceType: item.serviceType,
        serviceId: logServiceId,
        serviceName: item.serviceName,
        daysLeft: item.daysLeft,
      },
    });

    await logActivity(session, {
      action: 'reminder.send_email',
      entityType: 'reminder',
      entityId: item.serviceId,
      entityLabel: item.serviceName,
      details: { to: item.clientEmail, serviceType: item.serviceType, daysLeft: item.daysLeft },
    });
    return { success: true as const };
  } catch (e) {
    return { success: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}
