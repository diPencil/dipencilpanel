'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';

import type {
  SystemCompany,
  Client,
  Invoice,
  InvoiceItem,
  Website,
  Domain,
  DomainSubscription,
  DomainTransfer,
  Email,
  VPS,
  Subscription,
  Payment,
  Hosting,
  HostingPlan,
  CloudHostingPlan,
  User,
  Role,
  Company as TenantCompany,
  EmailPlan,
  VPSPlan,
  ClientGroup,
  MobileApp,
  MobileCatalog,
  PlanCatalogKind,
} from '@/lib/core/types';

// ─── Server Actions ────────────────────────────────────────────────────────────
import { getCompanies, createCompany, updateCompany as updateCompanyAction, deleteCompany } from '@/app/actions/auth/company';
import { getAllClients, createClient, updateClient as updateClientAction, deleteClient as deleteClientAction, getAllClientGroups, createClientGroup, updateClientGroup as updateClientGroupAction, deleteClientGroup as deleteClientGroupAction, toggleClientInGroup as toggleClientInGroupAction } from '@/app/actions/clients/clients';
import { getAllDomains, createDomain, updateDomain as updateDomainAction, deleteDomain as deleteDomainAction, renewDomain as renewDomainAction, renewDomainWithSchedule as renewDomainWithScheduleAction } from '@/app/actions/services/domains';
import {
  getAllHosting,
  createHosting,
  updateHosting as updateHostingAction,
  deleteHosting as deleteHostingAction,
  suspendHosting as suspendHostingAction,
  renewHosting as renewHostingAction,
  reactivateHosting as reactivateHostingAction,
  renewHostingWithSchedule as renewHostingWithScheduleAction,
} from '@/app/actions/services/hosting';
import { getAllVPS, createVPS, updateVPS as updateVPSAction, deleteVPS as deleteVPSAction } from '@/app/actions/services/vps';
import { getAllEmails, createEmail, updateEmail as updateEmailAction, deleteEmail as deleteEmailAction } from '@/app/actions/services/emails';
import { getAllWebsites, createWebsite, updateWebsite as updateWebsiteAction, deleteWebsite as deleteWebsiteAction } from '@/app/actions/services/websites';
import {
  getAllSubscriptions,
  createSubscription as createSubscriptionAction,
  updateSubscription as updateSubscriptionAction,
  deleteSubscription as deleteSubscriptionAction,
  cancelSubscription as cancelSubscriptionAction,
  renewSubscription as renewSubscriptionAction,
  renewSubscriptionWithSchedule as renewSubscriptionWithScheduleAction,
} from '@/app/actions/billing/subscriptions';
import {
  getAllInvoices,
  createInvoice,
  updateInvoice as updateInvoiceAction,
  deleteInvoice as deleteInvoiceAction,
  markInvoiceAsPaid,
  duplicateInvoice as duplicateInvoiceAction,
} from '@/app/actions/billing/invoices';
import { getAllPayments, createPayment } from '@/app/actions/billing/payments';
import { getAllTransfers, createTransfer, updateTransfer as updateTransferAction, deleteTransfer as deleteTransferAction } from '@/app/actions/services/transfers';
import { getAllUsers, createUser, updateUser as updateUserAction, deleteUser as deleteUserAction } from '@/app/actions/auth/users';
import { getAllRoles, createRole, updateRole as updateRoleAction, deleteRole as deleteRoleAction } from '@/app/actions/auth/roles';
import { getAllMobileApps, createMobileApp, updateMobileApp as updateMobileAppAction, deleteMobileApp as deleteMobileAppAction, updateMobileAppStatus } from '@/app/actions/services/mobile-apps';
import { getPlanCatalogs, savePlanCatalog } from '@/app/actions/plans/plans';
import { HOSTING_PLANS as HOSTING_PLANS_DEFAULT, CLOUD_HOSTING_PLANS as CLOUD_HOSTING_PLANS_DEFAULT } from '@/lib/core/constants';

import { generateInvoiceNumber } from '@/lib/billing/invoice-utils';
import {
  getCollectedRevenue,
  getMonthlyCollectedRevenue,
  getOutstandingRevenue,
  type ConvertedTotal,
} from '@/lib/billing/money';
import { getStorageSummary } from '@/lib/services/storage-utils';

// ─── Types ────────────────────────────────────────────────────────────────────

/** Awaitable service-create result (batch 3 rollback pattern): the optimistic
 *  row is rolled back on server failure and the server error is surfaced. */
type ServiceCreateResult = { success: boolean; error?: string; subscriptionCreated?: boolean };

interface InvoiceContextType {
  company: SystemCompany;
  currentCompany: TenantCompany;
  allCompanies: TenantCompany[];
  users: User[];
  roles: Role[];
  clients: Client[];
  allClients: Client[];
  allDomains: Domain[];
  allInvoices: Invoice[];
  allHosting: Hosting[];
  allVps: VPS[];
  allEmails: Email[];
  allWebsites: Website[];
  allMobileApps: MobileApp[];
  allSubscriptions: Subscription[];
  refreshAllInvoices: () => Promise<void>;
  refreshAllServices: () => Promise<void>;
  invoices: Invoice[];
  websites: Website[];
  domains: Domain[];
  domainSubscriptions: DomainSubscription[];
  subscriptions: Subscription[];
  payments: Payment[];
  transfers: DomainTransfer[];
  emails: Email[];
  vps: VPS[];
  hosting: Hosting[];
  emailPlans: EmailPlan[];
  vpsPlans: VPSPlan[];
  hostingPlans: HostingPlan[];
  cloudHostingPlans: CloudHostingPlan[];
  clientGroups: ClientGroup[];
  mobileApps: MobileApp[];
  isLoading: boolean;

  // Client Group actions
  addClientGroup: (group: Omit<ClientGroup, 'id' | 'createdAt' | 'companyId'>) => void;
  updateClientGroup: (id: string, group: Partial<ClientGroup>) => void;
  deleteClientGroup: (id: string) => void;
  toggleClientInGroup: (groupId: string, clientId: string) => void;

  // Company actions
  updateCompany: (company: Partial<SystemCompany>) => Promise<{ success: boolean; error?: string }>;
  setActiveCompany: (id: string) => void;
  addTenantCompany: (company: Omit<TenantCompany, 'id' | 'createdAt' | 'userCount'>) => Promise<{ success: boolean; error?: string; bootstrap?: { adminUsername: string; tempPassword: string } }>;
  updateTenantCompany: (id: string, company: Partial<TenantCompany>) => Promise<{ success: boolean; error?: string }>;
  deleteTenantCompany: (id: string) => Promise<{ success: boolean; error?: string }>;

  // User actions
  addUser: (user: Omit<User, 'id'>) => Promise<{ success: boolean; error?: string }>;
  updateUser: (id: string, user: Partial<User>) => Promise<{ success: boolean; error?: string }>;
  deleteUser: (id: string, opts?: { operatorOverride?: boolean }) => Promise<{ success: boolean; error?: string }>;

  // Role actions
  addRole: (role: Omit<Role, 'id' | 'companyId'>) => Promise<{ success: boolean; error?: string }>;
  updateRole: (id: string, role: Partial<Role>) => Promise<{ success: boolean; error?: string }>;
  deleteRole: (id: string) => Promise<{ success: boolean; error?: string }>;

  // Client actions
  addClient: (client: Omit<Client, 'id' | 'createdAt'>) => void;
  updateClient: (id: string, client: Partial<Client>) => void;
  deleteClient: (id: string) => void;
  getClient: (id: string) => Client | undefined;

  // Invoice actions
  addInvoice: (invoice: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>) => Invoice | null;
  /** Creates invoice on server and returns the persisted row (real id). No optimistic temp row. */
  addInvoiceAsync: (
    invoice: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>,
  ) => Promise<Invoice | null>;
  updateInvoice: (
    id: string,
    invoice: Partial<Invoice>,
  ) => Promise<{ success: boolean; error?: string }>;
  deleteInvoice: (id: string) => void;
  getInvoice: (id: string) => Invoice | undefined;
  duplicateInvoice: (id: string) => void;
  markAsPaid: (id: string, method: Payment['method']) => void;

  // Website actions
  addWebsite: (website: Omit<Website, 'id' | 'createdAt' | 'renewalDate' | 'companyId'> & { companyId?: string; linkedDomainId?: string }) => Promise<ServiceCreateResult>;
  updateWebsite: (id: string, website: Partial<Website>) => void;
  deleteWebsite: (id: string) => void;
  getWebsite: (id: string) => Website | undefined;

  // Domain actions
  addDomain: (domain: Omit<Domain, 'id' | 'createdAt' | 'renewalDate' | 'subscriptionId'> & { hostingId?: string | null; hostingType?: 'internal' | 'external' }) => Domain;
  addDomainAsync: (domain: Omit<Domain, 'id' | 'createdAt' | 'renewalDate' | 'subscriptionId'> & { hostingId?: string | null; hostingType?: 'internal' | 'external' }) => Promise<{ success: boolean; error?: string; data?: any }>;
  updateDomain: (id: string, domain: Partial<Domain>) => void;
  deleteDomain: (id: string) => void;
  getDomain: (id: string) => Domain | undefined;
  renewDomain: (id: string) => Domain | undefined;
  renewDomainWithSchedule: (id: string, input: import('@/app/actions/services/domains').DomainRenewalScheduleInput) => Promise<boolean>;

  // Subscription actions
  addSubscription: (subscription: Omit<Subscription, 'id' | 'companyId'>) => Subscription;
  updateSubscription: (id: string, subscription: Partial<Subscription>) => void;
  deleteSubscription: (id: string) => void;
  getSubscription: (id: string) => Subscription | undefined;
  cancelSubscription: (id: string) => void;
  renewSubscription: (id: string) => void;
  renewSubscriptionWithSchedule: (
    id: string,
    input: import('@/app/actions/billing/subscriptions').RenewalScheduleInput,
  ) => Promise<boolean>;

  // Payment actions
  addPayment: (payment: Omit<Payment, 'id' | 'companyId'>) => Payment;

  // Transfer actions
  addTransfer: (transfer: Omit<DomainTransfer, 'id' | 'createdAt'>) => DomainTransfer;
  updateTransfer: (id: string, transfer: Partial<DomainTransfer>) => void;
  deleteTransfer: (id: string) => void;
  getTransfer: (id: string) => DomainTransfer | undefined;

  // Email actions
  addEmail: (email: Omit<Email, 'id' | 'createdAt' | 'renewalDate' | 'companyId'> & { domainId?: string }) => Promise<ServiceCreateResult>;
  updateEmail: (id: string, email: Partial<Email>) => void;
  deleteEmail: (id: string) => void;
  getEmail: (id: string) => Email | undefined;

  // VPS actions
  addVPS: (vps: Omit<VPS, 'id' | 'createdAt' | 'renewalDate'> & { domainId?: string }) => Promise<ServiceCreateResult>;
  updateVPS: (id: string, vps: Partial<VPS>) => void;
  deleteVPS: (id: string) => void;
  getVPS: (id: string) => VPS | undefined;

  // Hosting actions
  addHosting: (hosting: Omit<Hosting, 'id' | 'createdAt' | 'subscriptionId'>) => Promise<ServiceCreateResult>;
  updateHosting: (id: string, hosting: Partial<Hosting>) => void;
  deleteHosting: (id: string) => void;
  getHosting: (id: string) => Hosting | undefined;
  suspendHosting: (id: string) => void;
  reactivateHosting: (id: string) => void;
  renewHosting: (id: string) => void;
  renewHostingWithSchedule: (
    id: string,
    input: import('@/app/actions/billing/subscriptions').RenewalScheduleInput,
  ) => Promise<boolean>;

  // Mobile App actions
  addMobileApp: (app: Omit<MobileApp, 'id' | 'createdAt' | 'updatedAt'> & { companyId?: string }) => Promise<ServiceCreateResult>;
  updateMobileApp: (id: string, app: Partial<MobileApp>) => void;
  deleteMobileApp: (id: string) => void;
  getMobileApp: (id: string) => MobileApp | undefined;
  setMobileAppStatus: (id: string, status: MobileApp['status']) => void;

  // Analytics / calculations
  getTotalRevenue: () => ConvertedTotal;
  getPaidRevenue: () => ConvertedTotal;
  getPendingRevenue: () => ConvertedTotal;
  getTotalInvoices: () => number;
  getRecentInvoices: (limit?: number) => Invoice[];
  getInvoicesByClient: (clientId: string) => Invoice[];
  getMonthlyRevenue: () => { month: string; revenue: number | null }[];
  getTotalStorageUsed: () => number;
  getRecentDomains: (limit?: number) => Domain[];
  getRecentSubscriptions: (limit?: number) => Subscription[];
  getRecentWebsites: (limit?: number) => Website[];
  updateEmailPlans: (plans: EmailPlan[]) => void;
  updateVpsPlans: (plans: VPSPlan[]) => void;
  updateHostingPlans: (plans: HostingPlan[]) => void;
  updateCloudHostingPlans: (plans: CloudHostingPlan[]) => void;
  mobileCatalog: MobileCatalog;
  updateMobileCatalog: (catalog: MobileCatalog) => void;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const DEFAULT_COMPANY: SystemCompany = {
  id: 'default',
  name: 'My Company',
  ownerName: '',
  logo: '',
  invoiceLogo: '',
  invoiceEmailHeaderHtml: null,
  invoiceEmailBodyHtml: null,
  invoiceEmailFooterHtml: null,
  reminderEmailHeaderHtml: null,
  reminderEmailBodyHtml: null,
  reminderEmailFooterHtml: null,
  dipencilSellerName: null,
  dipencilSellerLines: null,
  dipencilFooterLeft: null,
  dipencilFooterRight: null,
  clientInvoiceFooterLeft: null,
  clientInvoiceFooterRight: null,
  clientSellerName: null,
  projectName: 'diPencil Panel',
  favicon: '/favicon.svg',
  loginLogo: '/favicon.png',
  dipencilLogo: '/pencil-logo.png',
  smtpHost: '',
  smtpPort: 465,
  smtpEncryption: 'SSL',
  smtpUser: '',
  smtpPass: '',
  smtpFromName: '',
  smtpFromEmail: '',
  smtpTimeout: 30,
  smtpAuthEnabled: true,
  imapProtocol: 'IMAP',
  imapHost: '',
  imapPort: 993,
  imapEncryption: 'SSL',
  imapUser: '',
  imapPass: '',
  imapMailbox: 'INBOX',
  email: '',
  phone: '',
  address: '',
  vatNumber: '',
  currency: 'USD',
  taxRate: 0,
  exchangeRates: {},
  status: 'active',
  createdAt: new Date().toISOString(),
  userCount: 0,
};

const DEFAULT_EMAIL_PLANS: EmailPlan[] = [
  { id: 'free', name: 'Free Plan', price: 0, maxMailboxes: 1, storage: 1, emailsPerDay: 50, features: ['Basic Spam Filter', 'Webmail Access'] },
  { id: 'starter', name: 'Starter Email', price: 1.99, maxMailboxes: 10, storage: 5, emailsPerDay: 500, features: ['Advanced Spam Filter', 'Webmail Access', 'Support 24/7', 'IMAP/POP3 Support'], isPopular: true },
  { id: 'premium', name: 'Premium Business', price: 4.99, maxMailboxes: 100, storage: 50, emailsPerDay: 'Unlimited', features: ['Enterprise Spam Protection', 'Webmail Access', 'Dedicated Support', 'Priority Delivery', 'Backup & Restore'] },
];

const DEFAULT_VPS_PLANS: VPSPlan[] = [
  { id: 'kvm-1', name: 'KVM 1', price: 6.49, cpu: 1, ram: 4, storage: 50, bandwidth: '4 TB', features: ['1 vCPU core', '4 GB RAM', '50 GB NVMe', '4 TB bandwidth', 'Full Root Access'] },
  { id: 'kvm-2', name: 'KVM 2', price: 8.99, cpu: 2, ram: 8, storage: 100, bandwidth: '8 TB', features: ['2 vCPU cores', '8 GB RAM', '100 GB NVMe', '8 TB bandwidth', 'Full Root Access', 'Daily Backups'], isPopular: true },
  { id: 'kvm-4', name: 'KVM 4', price: 12.99, cpu: 4, ram: 16, storage: 200, bandwidth: '16 TB', features: ['4 vCPU cores', '16 GB RAM', '200 GB NVMe', '16 TB bandwidth', 'Full Root Access', 'DDoS Protection'] },
  { id: 'kvm-8', name: 'KVM 8', price: 25.99, cpu: 8, ram: 32, storage: 400, bandwidth: '32 TB', features: ['8 vCPU cores', '32 GB RAM', '400 GB NVMe', '32 TB bandwidth', 'Full Root Access', 'DDoS Protection', 'Priority Support'] },
];

const DEFAULT_MOBILE_CATALOG: MobileCatalog = {
  tiers: {
    basic: { name: 'Basic', monthly: 29, yearly: 290 },
    pro: { name: 'Pro', monthly: 79, yearly: 790 },
    enterprise: { name: 'Enterprise', monthly: 199, yearly: 1990 },
  },
};

// ─── Context ──────────────────────────────────────────────────────────────────

export const InvoiceContext = createContext<InvoiceContextType | undefined>(undefined);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function tempId() {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Convert various DB date-like values to ISO strings (safe for <input type="date">)
const toIsoString = (value: unknown): string => {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  const s = String(value);
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? s : parsed.toISOString();
};

// Maps a DB Domain row to the frontend Domain type
function mapDbDomain(d: Record<string, unknown>): Domain {
  return {
    id: d.id as string,
    name: d.name as string,
    tld: d.tld as string,
    registrar: d.registrar as string,
    expiryDate: toIsoString(d.expiryDate),
    autoRenew: d.autoRenew as boolean,
    status: (d.status as Domain['status']) ?? 'active',
    nameservers: d.nameservers ? JSON.parse(d.nameservers as string) : [],
    notes: (d.notes as string | undefined) ?? undefined,
    reminderDays: (d.reminderDays as number | undefined) ?? undefined,
    // Prefer domain-level values, fallback to linked subscription when absent
    price: Number(d.price ?? (d.subscription as Record<string, unknown> | undefined)?.price ?? 0),
    billingCycle:
      ((d.billingCycle as Domain['billingCycle']) ?? ((d.subscription as Record<string, unknown> | undefined)?.billingCycle as Domain['billingCycle']) ?? 'yearly'),
    planName:
      ((d.planName as string | undefined) || ((d.subscription as Record<string, unknown> | undefined)?.planName as string | undefined) || ''),
    planId:
      ((d.planId as string | undefined) || ((d.subscription as Record<string, unknown> | undefined)?.planId as string | undefined) || undefined),
    currency: (d.currency as string | undefined) ?? ((d.subscription as Record<string, unknown> | undefined)?.currency as string | undefined) ?? 'USD',
    clientId: d.clientId as string,
    companyId: d.companyId as string,
    subscriptionId: d.subscriptionId as string | undefined,
    hostingId: (d.hostingId as string | undefined) ?? undefined,
    hostingType: ((d.hostingType as Domain['hostingType']) ?? 'internal'),
    createdAt: (d.createdAt as Date | string)?.toString() ?? '',
    renewalDate: toIsoString((d as any).renewalDate ?? d.expiryDate),
    nextInvoiceDate: toIsoString((d as any).nextInvoiceDate ?? d.expiryDate),
    linkedServices: { websiteIds: [], emailIds: [], vpsIds: [] },
  };
}

function mapDbWebsite(w: Record<string, unknown>): Website {
  const rawCycle = (w.billingCycle as string) ?? 'monthly';
  const billingCycle: Website['plan']['billingCycle'] =
    rawCycle === 'yearly' || rawCycle === 'onetime' || rawCycle === 'monthly' ? rawCycle : 'monthly';
  const rd = w.renewalDate;
  return {
    id: w.id as string,
    name: w.name as string,
    domain: w.domain as string,
    type: (w.type as Website['type']) ?? 'wordpress',
    storage: w.storage as number ?? 0,
    bandwidth: w.bandwidth as number ?? 0,
    status: (w.status as Website['status']) ?? 'active',
    linkedDomain: (w.linkedDomain as string) ?? undefined,
    domainId: (w.domainId as string | undefined) ?? undefined,
    plan: {
      name: (w.planName as string) ?? '',
      price: Number(w.planPrice ?? 0),
      billingCycle,
    },
    clientId: w.clientId as string,
    companyId: w.companyId as string,
    createdAt: (w.createdAt as Date | string)?.toString() ?? '',
    renewalDate:
      rd == null ? '' : (rd as Date | string) instanceof Date ? (rd as Date).toISOString() : String(rd),
  };
}

function mapDbEmail(e: Record<string, unknown>): Email {
  return {
    id: e.id as string,
    name: e.name as string,
    domain: e.domain as string,
    domainId: (e.domainId as string | undefined) ?? undefined,
    storage: e.storage as number,
    status: (e.status as 'active' | 'suspended' | 'expired') ?? 'active',
    clientId: e.clientId as string,
    companyId: e.companyId as string,
    plan: {
      price: Number(e.price ?? 0),
      billingCycle: (e.billingCycle as 'monthly' | 'yearly') ?? 'monthly',
    },
    createdAt: (e.createdAt as Date | string)?.toString() ?? '',
    renewalDate: (e.expiryDate as Date | string)?.toString() ?? new Date().toISOString(),
  };
}

function mapDbVPS(v: Record<string, unknown>): VPS {
  return {
    id: v.id as string,
    name: v.name as string,
    planName: v.planName as string,
    ram: v.ram as number,
    storage: v.storage as number,
    cpu: v.cpu as number,
    status: (v.status as VPS['status']) ?? 'active',
    price: Number(v.price ?? 0),
    billingCycle: (v.billingCycle as 'monthly' | 'yearly') ?? 'monthly',
    clientId: v.clientId as string,
    companyId: v.companyId as string,
    subscriptionId: v.subscriptionId as string | undefined,
    domainId: (v.domainId as string | undefined) ?? undefined,
    notes: (v.notes as string) ?? undefined,
    createdAt: (v.createdAt as Date | string)?.toString() ?? '',
    renewalDate: (v.expiryDate as Date | string)?.toString() ?? new Date().toISOString(),
  };
}

function mapDbHosting(h: Record<string, unknown>): Hosting {
  let resources: Hosting['resources'] = { cpu: '', ram: '', storage: '', bandwidth: '' };
  if (h.resources && typeof h.resources === 'string') {
    try {
      resources = JSON.parse(h.resources) as Hosting['resources'];
    } catch {
      resources = { cpu: '', ram: '', storage: '', bandwidth: '' };
    }
  }
  return {
    id: h.id as string,
    name: h.name as string,
    type: (h.type as Hosting['type']) ?? 'web',
    planName: h.planName as string,
    status: (h.status as Hosting['status']) ?? 'active',
    expiryDate: (h.expiryDate as Date | string)?.toString() ?? new Date().toISOString(),
    resources,
    clientId: h.clientId as string,
    companyId: h.companyId as string,
    domainId: h.domainId != null ? (h.domainId as string) : '',
    price: Number(h.price ?? 0),
    currency: (h.currency as string | undefined) ?? undefined,
    billingCycle: (h.billingCycle as 'monthly' | 'yearly') ?? 'monthly',
    subscriptionId: h.subscriptionId as string | undefined,
    createdAt: (h.createdAt as Date | string)?.toString() ?? '',
    linkedServices: { emailIds: [], vpsIds: [] },
    panelUrl: (h.panelUrl as string | null | undefined) ?? undefined,
  };
}

function mapDbSubscription(s: Record<string, unknown>): Subscription {
  return {
    id: s.id as string,
    clientId: s.clientId as string,
    companyId: s.companyId as string,
    serviceType: (s.serviceType as Subscription['serviceType']) ?? 'domain',
    serviceId: s.serviceId as string,
    serviceName: (s.serviceName as string) ?? '',
    planName: (s.planName as string) ?? '',
    planId: (s.planId as string) ?? undefined,
    billingCycle: (s.billingCycle as 'monthly' | 'yearly') ?? 'monthly',
    price: Number(s.price ?? 0),
    providerPrice: (() => {
      const raw = s.providerPrice;
      if (raw == null || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    })(),
    currency: (s.currency as string) ?? 'USD',
    startDate: s.startDate instanceof Date 
      ? s.startDate.toISOString() 
      : (s.startDate as string) ?? '',
    endDate: s.endDate instanceof Date 
      ? s.endDate.toISOString() 
      : (s.endDate as string) ?? '',
    autoRenew: s.autoRenew as boolean,
    status: (s.status as Subscription['status']) ?? 'active',
    notes: (s.notes as string) ?? undefined,
    domainId: (s.domainId as string) ?? undefined,
  };
}

function mapDbInvoice(inv: Record<string, unknown>): Invoice {
  const items = ((inv.items as unknown[]) ?? []).map((item) => {
    const i = item as Record<string, unknown>;
    return {
      id: i.id as string,
      description: i.description as string,
      quantity: i.quantity as number,
      price: Number(i.price ?? 0),
      discount: Number(i.discount ?? 0),
      vat: Number(i.vat ?? 0),
    } satisfies InvoiceItem;
  });

  const sub = inv.subscription as { id?: string; serviceType?: string; serviceName?: string } | null | undefined;

  const rawKind = (inv.invoiceKind as string) ?? 'client';
  const invoiceKind: Invoice['invoiceKind'] =
    rawKind === 'dipencil' ? 'dipencil' : 'client';

  return {
    id: inv.id as string,
    number: inv.number as string,
    clientId: inv.clientId as string,
    companyId: inv.companyId as string,
    invoiceKind,
    counterpartyName: (inv.counterpartyName as string | null | undefined) ?? null,
    counterpartyAddress: (inv.counterpartyAddress as string | null | undefined) ?? null,
    subscriptionId:
      (inv.subscriptionId as string | null | undefined) ?? sub?.id ?? undefined,
    serviceType: sub?.serviceType as Invoice['serviceType'] | undefined,
    serviceName: sub?.serviceName as string | undefined,
    issueDate: inv.issueDate instanceof Date
      ? inv.issueDate.toISOString()
      : (inv.issueDate as string) ?? '',
    dueDate: inv.dueDate instanceof Date
      ? inv.dueDate.toISOString()
      : (inv.dueDate as string) ?? '',
    nextBillingDate: inv.nextBillingDate
      ? (inv.nextBillingDate instanceof Date ? inv.nextBillingDate.toISOString() : (inv.nextBillingDate as string))
      : null,
    status: (inv.status as Invoice['status']) ?? 'pending',
    paymentStatus: (inv.paymentStatus as Invoice['paymentStatus']) ?? 'unpaid',
    currency: (inv.currency as string) ?? 'USD',
    items,
    notes: (inv.notes as string) ?? '',
    subtotal: Number(inv.subtotal ?? 0),
    discountAmount: Number(inv.discountAmount ?? 0),
    vatAmount: Number(inv.vatAmount ?? 0),
    total: Number(inv.total ?? 0),
    createdAt: inv.createdAt instanceof Date
      ? inv.createdAt.toISOString()
      : (inv.createdAt as string) ?? '',
    updatedAt: inv.updatedAt instanceof Date
      ? inv.updatedAt.toISOString()
      : (inv.updatedAt as string) ?? '',
  };
}

function mapDbPayment(p: Record<string, unknown>): Payment {
  const inv = p.invoice as Record<string, unknown> | null;
  const client = p.client as Record<string, unknown> | null;
  return {
    id: p.id as string,
    clientId: p.clientId as string,
    clientName: (client?.name as string) ?? '',
    invoiceId: p.invoiceId as string,
    invoiceNumber: (inv?.number as string) ?? '',
    amount: Number(p.amount ?? 0),
    currency: (p.currency as string) ?? 'USD',
    method: (p.method as Payment['method']) ?? 'cash',
    date: (p.date as Date | string)?.toString() ?? '',
    status: (p.status as Payment['status']) ?? 'completed',
    notes: (p.notes as string | undefined) ?? undefined,
    companyId: p.companyId as string,
  };
}

function mapDbTransfer(t: Record<string, unknown>): DomainTransfer {
  return {
    id: t.id as string,
    domainName: t.domainName as string,
    tld: t.tld as string,
    clientId: t.clientId as string,
    previousProvider: t.previousProvider as string,
    transferDate: (t.transferDate as Date | string)?.toString() ?? '',
    expiryDate: (t.expiryDate as Date | string)?.toString() ?? '',
    subscriptionDuration: 12,
    price: Number(t.price ?? 0),
    status: (t.status as DomainTransfer['status']) ?? 'pending',
    autoRenew: t.autoRenew as boolean,
    notes: (t.notes as string) ?? undefined,
    createdAt: (t.createdAt as Date | string)?.toString() ?? '',
    // B33: persisted by completeDomainTransfer; the mapper used to drop it,
    // so the "View domain" button vanished on reload.
    domainId: (t.domainId as string | undefined) ?? undefined,
  };
}

function mapDbUser(u: Record<string, unknown>): User {
  return {
    id: u.id as string,
    name: u.name as string,
    username: (u.username as string) ?? '',
    email: u.email as string,
    roleId: u.roleId as string,
    companyId: u.companyId as string,
    status: (u.status as User['status']) ?? 'active',
    lastLogin: (u.lastLogin as Date | string | undefined)?.toString() ?? undefined,
    lastLogoutAt: (u.lastLogoutAt as Date | string | undefined)?.toString() ?? undefined,
    avatar: (u.avatar as string) ?? undefined,
  };
}

function mapDbRole(r: Record<string, unknown>): Role {
  let permissions: Role['permissions'];
  try {
    permissions = JSON.parse(r.permissions as string);
  } catch {
    permissions = {} as Role['permissions'];
  }
  return {
    id: r.id as string,
    name: r.name as string,
    description: (r.description as string) ?? '',
    permissions,
    companyId: r.companyId as string,
    userCount: (r._count as { users?: number } | undefined)?.users,
  };
}

type CompanyServerPatch = Parameters<typeof updateCompanyAction>[1];

const COMPANY_DB_PATCH_KEYS = [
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
  'dipencilLogo',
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
  'status',
] as const satisfies ReadonlyArray<keyof CompanyServerPatch>;

function toCompanyDbPatch(updates: Partial<SystemCompany>): CompanyServerPatch {
  const out: CompanyServerPatch = {};
  for (const key of COMPANY_DB_PATCH_KEYS) {
    const v = updates[key];
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  if (typeof updates.exchangeRates === 'object' && updates.exchangeRates !== null) {
    out.exchangeRates = JSON.stringify(updates.exchangeRates);
  }
  return out;
}

function mapDbCompany(c: Record<string, unknown>): TenantCompany {
  let exchangeRates: Record<string, number> = {};
  try {
    if (c.exchangeRates) exchangeRates = JSON.parse(c.exchangeRates as string);
  } catch {
    exchangeRates = {};
  }
  return {
    id: c.id as string,
    name: c.name as string,
    ownerName: (c.ownerName as string) ?? undefined,
    logo: (c.logo as string) ?? '',
    invoiceLogo: (c.invoiceLogo as string) ?? '',
    invoiceEmailHeaderHtml: (c.invoiceEmailHeaderHtml as string | null | undefined) ?? null,
    invoiceEmailBodyHtml: (c.invoiceEmailBodyHtml as string | null | undefined) ?? null,
    invoiceEmailFooterHtml: (c.invoiceEmailFooterHtml as string | null | undefined) ?? null,
    reminderEmailHeaderHtml: (c.reminderEmailHeaderHtml as string | null | undefined) ?? null,
    reminderEmailBodyHtml: (c.reminderEmailBodyHtml as string | null | undefined) ?? null,
    reminderEmailFooterHtml: (c.reminderEmailFooterHtml as string | null | undefined) ?? null,
    dipencilSellerName: (c.dipencilSellerName as string | null | undefined) ?? null,
    dipencilSellerLines: (c.dipencilSellerLines as string | null | undefined) ?? null,
    dipencilFooterLeft: (c.dipencilFooterLeft as string | null | undefined) ?? null,
    dipencilFooterRight: (c.dipencilFooterRight as string | null | undefined) ?? null,
    clientInvoiceFooterLeft: (c.clientInvoiceFooterLeft as string | null | undefined) ?? null,
    clientInvoiceFooterRight: (c.clientInvoiceFooterRight as string | null | undefined) ?? null,
    clientSellerName: (c.clientSellerName as string | null | undefined) ?? null,
    projectName: (c.projectName as string | null | undefined) ?? 'diPencil Panel',
    favicon: (c.favicon as string | null | undefined) ?? '/favicon.svg',
    loginLogo: (c.loginLogo as string | null | undefined) ?? '/favicon.png',
    dipencilLogo: (c.dipencilLogo as string | null | undefined) ?? '/pencil-logo.png',
    smtpHost: (c.smtpHost as string | null | undefined) ?? '',
    smtpPort: (c.smtpPort as number | null | undefined) ?? 465,
    smtpEncryption: (c.smtpEncryption as string | null | undefined) ?? 'SSL',
    smtpUser: (c.smtpUser as string | null | undefined) ?? '',
    smtpPass: (c.smtpPass as string | null | undefined) ?? '',
    smtpConfigured: c.smtpConfigured === true,
    smtpFromName: (c.smtpFromName as string | null | undefined) ?? '',
    smtpFromEmail: (c.smtpFromEmail as string | null | undefined) ?? '',
    smtpTimeout: (c.smtpTimeout as number | null | undefined) ?? 30,
    smtpAuthEnabled: (c.smtpAuthEnabled as boolean | null | undefined) ?? true,
    imapProtocol: (c.imapProtocol as string | null | undefined) ?? 'IMAP',
    imapHost: (c.imapHost as string | null | undefined) ?? '',
    imapPort: (c.imapPort as number | null | undefined) ?? 993,
    imapEncryption: (c.imapEncryption as string | null | undefined) ?? 'SSL',
    imapUser: (c.imapUser as string | null | undefined) ?? '',
    imapPass: (c.imapPass as string | null | undefined) ?? '',
    imapConfigured: c.imapConfigured === true,
    imapMailbox: (c.imapMailbox as string | null | undefined) ?? 'INBOX',
    email: (c.email as string) ?? '',
    phone: (c.phone as string) ?? '',
    address: (c.address as string) ?? '',
    vatNumber: (c.vatNumber as string) ?? '',
    currency: (c.currency as string) ?? 'USD',
    taxRate: Number(c.taxRate ?? 0),
    exchangeRates,
    status: (c.status as TenantCompany['status']) ?? 'active',
    userCount: (c._count as Record<string, number> | undefined)?.users ?? 0,
    createdAt: (c.createdAt as Date | string)?.toString() ?? '',
  };
}

function mapDbMobileApp(a: Record<string, unknown>): MobileApp {
  let emailIds: string[] = [];
  try { emailIds = JSON.parse(a.emailIds as string); } catch { emailIds = []; }
  return {
    id: a.id as string,
    name: a.name as string,
    appType: ((a.appType === 'cross_platform' ? 'windows' : a.appType) as MobileApp['appType']) ?? 'android',
    framework: (a.framework as MobileApp['framework']) ?? 'native',
    description: (a.description as string) ?? undefined,
    status: (a.status as MobileApp['status']) ?? 'development',
    plan: (a.plan as MobileApp['plan']) ?? 'basic',
    planName: (a.planName as string) ?? undefined,
    price: Number(a.price ?? 0),
    billingCycle: (a.billingCycle as 'monthly' | 'yearly') ?? 'monthly',
    autoRenew: (a.autoRenew as boolean) ?? true,
    expiryDate: (a.expiryDate as Date | string | undefined)?.toString() ?? undefined,
    domainId: (a.domainId as string) ?? undefined,
    hostingId: (a.hostingId as string) ?? undefined,
    vpsId: (a.vpsId as string) ?? undefined,
    emailIds,
    clientId: a.clientId as string,
    companyId: a.companyId as string,
    subscriptionId: (a.subscriptionId as string) ?? undefined,
    createdAt: (a.createdAt as Date | string)?.toString() ?? '',
    updatedAt: (a.updatedAt as Date | string)?.toString() ?? '',
  };
}

function mapDbClientGroup(g: Record<string, unknown>): ClientGroup {
  let clientIds: string[] = [];
  try {
    clientIds = JSON.parse(g.clientIds as string);
  } catch {
    clientIds = [];
  }
  return {
    id: g.id as string,
    name: g.name as string,
    description: (g.description as string) ?? undefined,
    color: (g.color as string) ?? undefined,
    clientIds,
    createdAt: (g.createdAt as Date | string)?.toString() ?? '',
    companyId: g.companyId as string,
  };
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function InvoiceProvider({ children }: { children: ReactNode }) {
  const [company, setCompany] = useState<SystemCompany>(DEFAULT_COMPANY);
  const [allCompanies, setAllCompanies] = useState<TenantCompany[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('');
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [allClients, setAllClients] = useState<Client[]>([]);
  const [allDomains, setAllDomains] = useState<Domain[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [allInvoices, setAllInvoices] = useState<Invoice[]>([]);
  const [allHosting, setAllHosting] = useState<Hosting[]>([]);
  const [allVps, setAllVps] = useState<VPS[]>([]);
  const [allEmails, setAllEmails] = useState<Email[]>([]);
  const [allWebsites, setAllWebsites] = useState<Website[]>([]);
  const [allMobileApps, setAllMobileApps] = useState<MobileApp[]>([]);
  const [allSubscriptions, setAllSubscriptions] = useState<Subscription[]>([]);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [domainSubscriptions] = useState<DomainSubscription[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [transfers, setTransfers] = useState<DomainTransfer[]>([]);
  const [emails, setEmails] = useState<Email[]>([]);
  const [vps, setVPS] = useState<VPS[]>([]);
  const [hosting, setHosting] = useState<Hosting[]>([]);
  const [mobileCatalog, setMobileCatalog] = useState<MobileCatalog>(DEFAULT_MOBILE_CATALOG);
  const [emailPlans, setEmailPlans] = useState<EmailPlan[]>(DEFAULT_EMAIL_PLANS);
  const [vpsPlans, setVpsPlans] = useState<VPSPlan[]>(DEFAULT_VPS_PLANS);
  const [hostingPlans, setHostingPlans] = useState<HostingPlan[]>(HOSTING_PLANS_DEFAULT);
  const [cloudHostingPlans, setCloudHostingPlans] = useState<CloudHostingPlan[]>(CLOUD_HOSTING_PLANS_DEFAULT);
  const [clientGroups, setClientGroups] = useState<ClientGroup[]>([]);
  const [mobileApps, setMobileApps] = useState<MobileApp[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // ─── Data Loading ──────────────────────────────────────────────────────────

  // Loads invoices across ALL companies for the Client Invoices page,
  // which must list every client invoice no matter which company it
  // belongs to. Companies the caller cannot access contribute nothing.
  const refreshAllInvoices = useCallback(async () => {
    if (allCompanies.length === 0) return;
    const results = await Promise.allSettled(allCompanies.map((c) => getAllInvoices(c.id)));
    const merged: Invoice[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.success && r.value.data) {
        merged.push(
          ...r.value.data.map((inv) => mapDbInvoice(inv as unknown as Record<string, unknown>)),
        );
      }
    }
    setAllInvoices(merged);
  }, [allCompanies]);
  // Loads every service list across ALL companies for the service
  // pages (Hosting, VPS, Emails, Websites, Mobile Apps,
  // Subscriptions), which must list every record no matter which
  // company it belongs to - the same rule the Clients and Client
  // Invoices pages already follow. Companies the caller cannot
  // access contribute nothing.
  const refreshAllServices = useCallback(async () => {
    if (allCompanies.length === 0) return;
    const mergedHosting: Hosting[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllHosting(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedHosting.push(
            ...r.value.data.map((row) => mapDbHosting(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllHosting(mergedHosting);
    const mergedVps: VPS[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllVPS(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedVps.push(
            ...r.value.data.map((row) => mapDbVPS(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllVps(mergedVps);
    const mergedEmails: Email[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllEmails(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedEmails.push(
            ...r.value.data.map((row) => mapDbEmail(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllEmails(mergedEmails);
    const mergedWebsites: Website[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllWebsites(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedWebsites.push(
            ...r.value.data.map((row) => mapDbWebsite(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllWebsites(mergedWebsites);
    const mergedMobileApps: MobileApp[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllMobileApps(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedMobileApps.push(
            ...r.value.data.map((row) => mapDbMobileApp(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllMobileApps(mergedMobileApps);
    const mergedSubscriptions: Subscription[] = [];
    { const results = await Promise.allSettled(allCompanies.map((c) => getAllSubscriptions(c.id)));
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.success && r.value.data) {
          mergedSubscriptions.push(
            ...r.value.data.map((row) => mapDbSubscription(row as unknown as Record<string, unknown>)),
          );
        }
      } }
    setAllSubscriptions(mergedSubscriptions);
  }, [allCompanies]);

  // Service rows can belong to any company now that the list pages
  // span all companies: a row action is scoped by the ROW's own
  // company, never by the console's active company (the rule the
  // clients actions already follow, generalized to every service).
  const companyOf = (rows: { id: string; companyId: string }[], id: string): string =>
    rows.find((r) => r.id === id)?.companyId ?? tenantId;

  const loadCompanies = useCallback(async () => {
    const res = await getCompanies();
    if (res.success && res.data) {
      const mapped = res.data.map((c) => mapDbCompany(c as unknown as Record<string, unknown>));
      
      if (mapped.length > 0) {
        setAllCompanies(mapped);
        // The Clients page lists clients across ALL companies (staff
        // manage every company's clients from one list). The
        // tenant-scoped `clients` state is unchanged for wizards and
        // other per-company consumers. Companies the caller cannot
        // access simply contribute nothing.
        void Promise.allSettled(mapped.map((c) => getAllClients(c.id))).then((results) => {
          const merged: Client[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              merged.push(
                ...r.value.data.map((c) => ({
                  id: c.id,
                  name: c.name,
                  email: c.email,
                  phone: c.phone ?? '',
                  address: c.address ?? '',
                  companyName: c.companyName ?? '',
                  companyId: c.companyId,
                  createdAt: c.createdAt.toString(),
                  isDipencilInternal: Boolean(
                    (c as { isDipencilInternal?: boolean }).isDipencilInternal,
                  ),
                })),
              );
            }
          }
          setAllClients(merged);
        });
        // Same all-companies treatment for domains: the Emails page
        // offers domains from every company in its create dialog, and
        // picking one switches the console to that domain's company.
        void Promise.allSettled(mapped.map((c) => getAllDomains(c.id))).then((results) => {
          const mergedDomains: Domain[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedDomains.push(
                ...r.value.data.map((d) => mapDbDomain(d as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllDomains(mergedDomains);
        });
        // Same all-companies treatment for invoices: the Client
        // Invoices page lists client invoices across ALL companies -
        // an invoice must be findable there no matter which company
        // it belongs to. The tenant-scoped `invoices` state is
        // unchanged for the dashboard, the wizards and the Pencil
        // Invoices page.
        void Promise.allSettled(mapped.map((c) => getAllInvoices(c.id))).then((results) => {
          const mergedInvoices: Invoice[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedInvoices.push(
                ...r.value.data.map((inv) => mapDbInvoice(inv as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllInvoices(mergedInvoices);
        });
        // Same all-companies treatment for hosting records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllHosting(c.id))).then((results) => {
          const mergedHosting: Hosting[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedHosting.push(
                ...r.value.data.map((row) => mapDbHosting(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllHosting(mergedHosting);
        });
        // Same all-companies treatment for vps records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllVPS(c.id))).then((results) => {
          const mergedVps: VPS[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedVps.push(
                ...r.value.data.map((row) => mapDbVPS(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllVps(mergedVps);
        });
        // Same all-companies treatment for email records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllEmails(c.id))).then((results) => {
          const mergedEmails: Email[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedEmails.push(
                ...r.value.data.map((row) => mapDbEmail(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllEmails(mergedEmails);
        });
        // Same all-companies treatment for website records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllWebsites(c.id))).then((results) => {
          const mergedWebsites: Website[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedWebsites.push(
                ...r.value.data.map((row) => mapDbWebsite(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllWebsites(mergedWebsites);
        });
        // Same all-companies treatment for mobileapp records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllMobileApps(c.id))).then((results) => {
          const mergedMobileApps: MobileApp[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedMobileApps.push(
                ...r.value.data.map((row) => mapDbMobileApp(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllMobileApps(mergedMobileApps);
        });
        // Same all-companies treatment for subscription records:
        // the service list pages show every company's records.
        void Promise.allSettled(mapped.map((c) => getAllSubscriptions(c.id))).then((results) => {
          const mergedSubscriptions: Subscription[] = [];
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value.success && r.value.data) {
              mergedSubscriptions.push(
                ...r.value.data.map((row) => mapDbSubscription(row as unknown as Record<string, unknown>)),
              );
            }
          }
          setAllSubscriptions(mergedSubscriptions);
        });
        let targetId = activeCompanyId;
        if (!targetId || !mapped.some((c) => c.id === targetId)) {
          targetId = mapped[0].id;
          setActiveCompanyId(targetId);
        }
        const comp = mapped.find((c) => c.id === targetId) ?? mapped[0];
        setCompany({
          ...DEFAULT_COMPANY,
          ...comp,
          userCount: comp.userCount,
        });
      } else {
        // Database is completely empty, initialize default company
        const createRes = await createCompany({
          name: DEFAULT_COMPANY.name,
          ownerName: DEFAULT_COMPANY.ownerName,
          email: DEFAULT_COMPANY.email,
          phone: DEFAULT_COMPANY.phone,
          address: DEFAULT_COMPANY.address,
          vatNumber: DEFAULT_COMPANY.vatNumber,
          logo: DEFAULT_COMPANY.logo,
          invoiceLogo: DEFAULT_COMPANY.invoiceLogo,
          currency: DEFAULT_COMPANY.currency,
          taxRate: DEFAULT_COMPANY.taxRate,
          exchangeRates: JSON.stringify(DEFAULT_COMPANY.exchangeRates),
          status: 'active'
        });
        
        if (createRes.success && createRes.data) {
          const newMapped = mapDbCompany(createRes.data as unknown as Record<string, unknown>);
          setAllCompanies([newMapped]);
          setActiveCompanyId(newMapped.id);
          setCompany({
            ...DEFAULT_COMPANY,
            ...newMapped,
            userCount: 0
          });
        } else if (!createRes.success) {
          toast.error(createRes.error || 'Could not create default company');
        }
      }
    } else {
      const msg = 'error' in res && res.error ? String(res.error) : 'Unknown error';
      console.error('[InvoiceContext] getCompanies failed:', msg);
      toast.error(`Could not load workspace: ${msg}`);
    }
  }, [activeCompanyId]);

  const loadAll = useCallback(async (cid: string) => {
    if (!cid) return;
    setIsLoading(true);
    try {
      const [
        clientsRes, domainsRes, hostingRes, vpsRes, emailsRes, websitesRes,
        subsRes, invoicesRes, paymentsRes, transfersRes, usersRes, rolesRes,
        groupsRes, mobileAppsRes, catalogsRes,
      ] = await Promise.all([
        getAllClients(cid),
        getAllDomains(cid),
        getAllHosting(cid),
        getAllVPS(cid),
        getAllEmails(cid),
        getAllWebsites(cid),
        getAllSubscriptions(cid),
        getAllInvoices(cid),
        getAllPayments(cid),
        getAllTransfers(cid),
        getAllUsers(cid),
        getAllRoles(cid),
        getAllClientGroups(cid),
        getAllMobileApps(cid),
        getPlanCatalogs(cid),
      ]);

      if (catalogsRes.success && catalogsRes.data) {
        const catalogs = catalogsRes.data;
        if (catalogs.hosting) setHostingPlans(catalogs.hosting);
        if (catalogs.cloud) setCloudHostingPlans(catalogs.cloud);
        if (catalogs.vps) setVpsPlans(catalogs.vps);
        if (catalogs.email) setEmailPlans(catalogs.email);
        if (catalogs.mobile) {
          setMobileCatalog({ tiers: { ...DEFAULT_MOBILE_CATALOG.tiers, ...catalogs.mobile.tiers } });
        }
      }
      if (clientsRes.success && clientsRes.data) {
        setClients(clientsRes.data.map((c) => ({
          id: c.id, name: c.name, email: c.email,
          phone: c.phone ?? '', address: c.address ?? '',
          companyName: c.companyName ?? '', companyId: c.companyId,
          createdAt: c.createdAt.toString(),
          isDipencilInternal: Boolean((c as { isDipencilInternal?: boolean }).isDipencilInternal),
        })));
      }
      if (domainsRes.success && domainsRes.data) {
        setDomains(domainsRes.data.map((d) => mapDbDomain(d as unknown as Record<string, unknown>)));
      }
      if (hostingRes.success && hostingRes.data) {
        setHosting(hostingRes.data.map((h) => mapDbHosting(h as unknown as Record<string, unknown>)));
      }
      if (vpsRes.success && vpsRes.data) {
        setVPS(vpsRes.data.map((v) => mapDbVPS(v as unknown as Record<string, unknown>)));
      }
      if (emailsRes.success && emailsRes.data) {
        setEmails(emailsRes.data.map((e) => mapDbEmail(e as unknown as Record<string, unknown>)));
      }
      if (websitesRes.success && websitesRes.data) {
        setWebsites(websitesRes.data.map((w) => mapDbWebsite(w as unknown as Record<string, unknown>)));
      }
      if (subsRes.success && subsRes.data) {
        setSubscriptions(subsRes.data.map((s) => mapDbSubscription(s as unknown as Record<string, unknown>)));
      }
      if (invoicesRes.success && invoicesRes.data) {
        setInvoices(invoicesRes.data.map((inv) => mapDbInvoice(inv as unknown as Record<string, unknown>)));
      }
      if (paymentsRes.success && paymentsRes.data) {
        setPayments(paymentsRes.data.map((p) => mapDbPayment(p as unknown as Record<string, unknown>)));
      }
      if (transfersRes.success && transfersRes.data) {
        setTransfers(transfersRes.data.map((t) => mapDbTransfer(t as unknown as Record<string, unknown>)));
      }
      if (usersRes.success && usersRes.data) {
        setUsers(usersRes.data.map((u) => mapDbUser(u as unknown as Record<string, unknown>)));
      }
      if (rolesRes.success && rolesRes.data) {
        setRoles(rolesRes.data.map((r) => mapDbRole(r as unknown as Record<string, unknown>)));
      }
      if (groupsRes.success && groupsRes.data) {
        setClientGroups(groupsRes.data.map((g) => mapDbClientGroup(g as unknown as Record<string, unknown>)));
      }
      if (mobileAppsRes.success && mobileAppsRes.data) {
        setMobileApps(mobileAppsRes.data.map((a) => mapDbMobileApp(a as unknown as Record<string, unknown>)));
      }

      // Auto-renewal has been removed from dashboard load to prevent write-on-read.
      // Run it via runScheduledBillingNow (super-admin button on the subscriptions page)
      // or the scheduled GET /api/cron/renewals route (Bearer CRON_SECRET).
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initial load: companies first, then data
  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  const currentCompany = allCompanies.find((c) => c.id === activeCompanyId) ?? allCompanies[0] ?? {} as TenantCompany;

  /** Resolved tenant for API calls: state id or synced company id (avoids empty companyId on save). */
  const tenantId = useMemo(
    () => activeCompanyId || (company.id !== 'default' ? company.id : ''),
    [activeCompanyId, company.id],
  );

  useEffect(() => {
    if (tenantId) loadAll(tenantId);
  }, [tenantId, loadAll]);

  const requireTenantId = useCallback((): boolean => {
    if (!tenantId) {
      toast.error('Workspace not ready - wait a moment or refresh the page.');
      return false;
    }
    return true;
  }, [tenantId]);

  // ─── Company Actions ───────────────────────────────────────────────────────

  const updateCompany = useCallback(
    async (updates: Partial<SystemCompany>): Promise<{ success: boolean; error?: string }> => {
      const tid = tenantId;
      if (!tid) {
        toast.error('Workspace not ready - wait a moment or refresh the page.');
        return { success: false, error: 'Workspace not ready' };
      }

      setCompany((prev) => ({ ...prev, ...updates }));
      setAllCompanies((prev) =>
        prev.map((c) => (c.id === tid ? { ...c, ...updates } : c)),
      );

      const dbPatch = toCompanyDbPatch(updates);
      if (Object.keys(dbPatch).length === 0) {
        return { success: true };
      }

      try {
        const res = await updateCompanyAction(tid, dbPatch);
        if (!res.success) {
          console.error(res.error);
          toast.error(res.error || 'Could not save company settings');
          await loadCompanies();
          return { success: false, error: res.error };
        }
        if (res.data) {
          const fresh = mapDbCompany(res.data as unknown as Record<string, unknown>);
          setCompany({ ...DEFAULT_COMPANY, ...fresh, userCount: fresh.userCount });
          setAllCompanies((prev) => prev.map((c) => (c.id === tid ? fresh : c)));
        }
        return { success: true };
      } catch (err) {
        console.error(err);
        const errMsg = err instanceof Error ? err.message : String(err);
        toast.error(errMsg || 'Could not save company settings');
        await loadCompanies();
        return { success: false, error: errMsg };
      }
    },
    [tenantId, loadCompanies],
  );

  const setActiveCompany = (id: string) => {
    setActiveCompanyId(id);
    const comp = allCompanies.find((c) => c.id === id);
    if (comp) setCompany({ ...DEFAULT_COMPANY, ...comp });
  };

  const addTenantCompany = async (data: Omit<TenantCompany, 'id' | 'createdAt' | 'userCount'>) => {
    const temp: TenantCompany = { ...data, id: tempId(), createdAt: new Date().toISOString(), userCount: 0 };
    setAllCompanies((prev) => [...prev, temp]);
    const dbData: Parameters<typeof createCompany>[0] = {
      ...data,
      exchangeRates: typeof data.exchangeRates === 'object'
        ? JSON.stringify(data.exchangeRates)
        : (data.exchangeRates as string | undefined),
    };
    const res = await createCompany(dbData);
    if (res.success && res.data) {
      const real = mapDbCompany(res.data as unknown as Record<string, unknown>);
      const bootstrap = (res.data as unknown as { bootstrap?: { adminUsername: string; tempPassword: string } }).bootstrap;
      // createCompany's payload carries no _count; the bootstrap created
      // exactly one user, so the fresh row can show it before a reload.
      if (bootstrap) real.userCount = 1;
      setAllCompanies((prev) => prev.map((c) => (c.id === temp.id ? real : c)));
      return { success: true, ...(bootstrap ? { bootstrap } : {}) };
    }
    setAllCompanies((prev) => prev.filter((c) => c.id !== temp.id));
    return { success: false, error: res.error };
  };

  const updateTenantCompany = async (id: string, updates: Partial<TenantCompany>) => {
    const previous = allCompanies.find((c) => c.id === id);
    setAllCompanies((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
    if (id === activeCompanyId) {
      setCompany((prev) => ({ ...prev, ...updates }));
    }
    const dbUpdates: Record<string, unknown> = { ...updates };
    if (typeof updates.exchangeRates === 'object') {
      dbUpdates.exchangeRates = JSON.stringify(updates.exchangeRates);
    }
    const res = await updateCompanyAction(id, dbUpdates as Parameters<typeof updateCompanyAction>[1]);
    if (res.success && res.data) {
      const real = mapDbCompany(res.data as unknown as Record<string, unknown>);
      setAllCompanies((prev) => prev.map((c) => (c.id === id ? real : c)));
      if (id === activeCompanyId) {
        setCompany({ ...DEFAULT_COMPANY, ...real, userCount: real.userCount });
      }
      return { success: true };
    }
    if (previous) {
      setAllCompanies((prev) => prev.map((c) => (c.id === id ? previous : c)));
      if (id === activeCompanyId) {
        setCompany({ ...DEFAULT_COMPANY, ...previous, userCount: previous.userCount });
      }
    }
    return { success: false, error: res.error };
  };

  const deleteTenantCompany = async (id: string) => {
    const previous = allCompanies.find((c) => c.id === id);
    setAllCompanies((prev) => prev.filter((c) => c.id !== id));
    const res = await deleteCompany(id);
    if (res.success) return { success: true };
    if (previous) {
      // The mapped createdAt strings start with the weekday name
      // (Date.toString), so they must be parsed before comparing -
      // a raw string sort is not chronological.
      setAllCompanies((prev) =>
        [...prev, previous].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        ),
      );
    }
    return { success: false, error: res.error };
  };

  // ─── User Actions ──────────────────────────────────────────────────────────

  const addUser = async (data: Omit<User, 'id'>) => {
    if (!data.password) {
      return { success: false, error: 'Password is required.' };
    }
    const temp: User = { ...data, id: tempId() };
    setUsers((prev) => [...prev, temp]);
    const res = await createUser({ ...data, password: data.password, companyId: tenantId });
    if (res.success && res.data) {
      const real = mapDbUser(res.data as unknown as Record<string, unknown>);
      setUsers((prev) => prev.map((u) => (u.id === temp.id ? real : u)));
      return { success: true };
    }
    setUsers((prev) => prev.filter((u) => u.id !== temp.id));
    return { success: false, error: res.error };
  };

  const updateUser = async (id: string, updates: Partial<User>) => {
    const previous = users.find((u) => u.id === id);
    setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...updates } : u)));
    const dbUpdates = {
      ...updates,
      lastLogin: updates.lastLogin ? new Date(updates.lastLogin) : undefined,
    };
    const res = await updateUserAction(id, tenantId, dbUpdates);
    if (res.success && res.data) {
      const real = mapDbUser(res.data as unknown as Record<string, unknown>);
      setUsers((prev) => prev.map((u) => (u.id === id ? real : u)));
      return { success: true };
    }
    if (previous) {
      setUsers((prev) => prev.map((u) => (u.id === id ? previous : u)));
    }
    return { success: false, error: res.error };
  };

  const deleteUser = async (id: string, opts?: { operatorOverride?: boolean }) => {
    const previous = users.find((u) => u.id === id);
    setUsers((prev) => prev.filter((u) => u.id !== id));
    const res = await deleteUserAction(id, tenantId, opts);
    if (res.success) return { success: true };
    if (previous) {
      setUsers((prev) => [...prev, previous].sort((a, b) => a.name.localeCompare(b.name)));
    }
    return { success: false, error: res.error };
  };

  // ─── Role Actions ──────────────────────────────────────────────────────────

  const addRole = async (data: Omit<Role, 'id' | 'companyId'>) => {
    const temp: Role = { ...data, id: tempId(), companyId: tenantId };
    setRoles((prev) => [...prev, temp]);
    const res = await createRole({ ...data, permissions: JSON.stringify(data.permissions), companyId: tenantId });
    if (res.success && res.data) {
      const real = mapDbRole(res.data as unknown as Record<string, unknown>);
      setRoles((prev) => prev.map((r) => (r.id === temp.id ? real : r)));
      return { success: true };
    }
    setRoles((prev) => prev.filter((r) => r.id !== temp.id));
    return { success: false, error: res.error };
  };

  const updateRole = async (id: string, updates: Partial<Role>) => {
    const previous = roles.find((r) => r.id === id);
    setRoles((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
    const dbUpdates: Record<string, unknown> = { ...updates };
    if (updates.permissions) dbUpdates.permissions = JSON.stringify(updates.permissions);
    const res = await updateRoleAction(id, tenantId, dbUpdates as Parameters<typeof updateRoleAction>[2]);
    if (res.success && res.data) {
      const real = mapDbRole(res.data as unknown as Record<string, unknown>);
      setRoles((prev) => prev.map((r) => (r.id === id ? real : r)));
      return { success: true };
    }
    if (previous) {
      setRoles((prev) => prev.map((r) => (r.id === id ? previous : r)));
    }
    return { success: false, error: res.error };
  };

  const deleteRole = async (id: string) => {
    const previous = roles.find((r) => r.id === id);
    setRoles((prev) => prev.filter((r) => r.id !== id));
    const res = await deleteRoleAction(id, tenantId);
    if (res.success) return { success: true };
    if (previous) {
      setRoles((prev) => [...prev, previous].sort((a, b) => a.name.localeCompare(b.name)));
    }
    return { success: false, error: res.error };
  };

  // ─── Client Actions ────────────────────────────────────────────────────────

  const addClient = (data: Omit<Client, 'id' | 'createdAt'> & { groupId?: string }) => {
    if (!requireTenantId()) return;
    const { groupId, ...clientData } = data as Client & { groupId?: string };
    // The company must be the form's explicit selection. There is
    // deliberately no fallback to the active tenant: a silent default is
    // what filed clients under the wrong company.
    const effectiveCompanyId = clientData.companyId;
    if (!effectiveCompanyId) {
      toast.error('Select a company for the client');
      return;
    }
    const shouldAppearInCurrentList = effectiveCompanyId === tenantId;
    const temp: Client = { ...clientData, id: tempId(), createdAt: new Date().toISOString(), companyId: effectiveCompanyId };
    if (shouldAppearInCurrentList) {
      setClients((prev) => [...prev, temp]);
    }
    setAllClients((prev) => [...prev, temp]);
    createClient({ ...clientData, companyId: effectiveCompanyId }).then((res) => {
      if (res.success && res.data) {
        const d = res.data;
        const real: Client = {
          id: d.id,
          name: d.name,
          email: d.email,
          phone: d.phone ?? '',
          address: d.address ?? '',
          companyName: d.companyName ?? '',
          companyId: d.companyId,
          createdAt: d.createdAt.toString(),
          isDipencilInternal: Boolean((d as { isDipencilInternal?: boolean }).isDipencilInternal),
        };
        if (shouldAppearInCurrentList) {
          setClients((prev) => prev.map((c) => (c.id === temp.id ? real : c)));
        }
        setAllClients((prev) => prev.map((c) => (c.id === temp.id ? real : c)));
        toast.success(shouldAppearInCurrentList ? 'Client added successfully' : 'Client added to the selected company');
        // Assign to group if selected
        if (shouldAppearInCurrentList && groupId && groupId !== 'none') {
          setClientGroups((prev) =>
            prev.map((g) =>
              g.id === groupId && !g.clientIds.includes(real.id)
                ? { ...g, clientIds: [...g.clientIds, real.id] }
                : g,
            ),
          );
          toggleClientInGroupAction(groupId, real.id, tenantId).catch(console.error);
        }
      } else {
        if (shouldAppearInCurrentList) {
          setClients((prev) => prev.filter((c) => c.id !== temp.id));
        }
        setAllClients((prev) => prev.filter((c) => c.id !== temp.id));
        toast.error(res.error || 'Could not save client');
      }
    }).catch(() => {
      if (shouldAppearInCurrentList) {
        setClients((prev) => prev.filter((c) => c.id !== temp.id));
      }
      setAllClients((prev) => prev.filter((c) => c.id !== temp.id));
      toast.error('Network error: client could not be saved');
    });
  };

  const updateClient = (id: string, updates: Partial<Client> & { groupId?: string }) => {
    const { groupId, ...clientUpdates } = updates as Partial<Client> & { groupId?: string };
    // The server scopes the update by the client's OWN company, not the
    // active one: from the all-companies Clients list, a client of any
    // company can be edited - including moving it to another company.
    const ownerCompanyId =
      clients.find((c) => c.id === id)?.companyId ??
      allClients.find((c) => c.id === id)?.companyId ??
      tenantId;
    setClients((prev) => {
      const nextCompanyId = clientUpdates.companyId ?? ownerCompanyId;
      if (nextCompanyId !== tenantId) return prev.filter((c) => c.id !== id);
      if (!prev.some((c) => c.id === id)) {
        const known = allClients.find((c) => c.id === id);
        return known ? [...prev, { ...known, ...clientUpdates }] : prev;
      }
      return prev.map((c) => (c.id === id ? { ...c, ...clientUpdates } : c));
    });
    setAllClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...clientUpdates } : c)));
    updateClientAction(id, ownerCompanyId, clientUpdates).catch(console.error);
    // Handle group change
    if (groupId !== undefined) {
      const oldGroup = clientGroups.find((g) => g.clientIds.includes(id));
      const newGroupId = groupId === 'none' ? null : groupId;
      if (oldGroup?.id !== newGroupId) {
        // Remove from old group
        if (oldGroup) {
          setClientGroups((prev) =>
            prev.map((g) =>
              g.id === oldGroup.id ? { ...g, clientIds: g.clientIds.filter((cid) => cid !== id) } : g,
            ),
          );
          toggleClientInGroupAction(oldGroup.id, id, tenantId).catch(console.error);
        }
        // Add to new group
        if (newGroupId) {
          setClientGroups((prev) =>
            prev.map((g) =>
              g.id === newGroupId && !g.clientIds.includes(id)
                ? { ...g, clientIds: [...g.clientIds, id] }
                : g,
            ),
          );
          toggleClientInGroupAction(newGroupId, id, tenantId).catch(console.error);
        }
      }
    }
  };

  const deleteClient = (id: string) => {
    const ownerCompanyId =
      clients.find((c) => c.id === id)?.companyId ??
      allClients.find((c) => c.id === id)?.companyId ??
      tenantId;
    deleteClientAction(id, ownerCompanyId)
      .then((res) => {
        if (res.success) {
          setClients((prev) => prev.filter((c) => c.id !== id));
          setAllClients((prev) => prev.filter((c) => c.id !== id));
          setInvoices((prev) => prev.filter((inv) => inv.clientId !== id));
          setDomains((prev) => prev.filter((d) => d.clientId !== id));
          setSubscriptions((prev) => prev.filter((s) => s.clientId !== id));
          setAllSubscriptions((prev) => prev.filter((s) => s.clientId !== id));
          toast.success('Client deleted.');
        } else {
          toast.error(res.error || 'Could not delete client');
        }
      })
      .catch(() => {
        toast.error('Network error: client could not be deleted');
      });
  };

  const getClient = (id: string) =>
    clients.find((c) => c.id === id) ?? allClients.find((c) => c.id === id);

  // ─── Client Group Actions ──────────────────────────────────────────────────

  const addClientGroup = (data: Omit<ClientGroup, 'id' | 'createdAt' | 'companyId'>) => {
    if (!requireTenantId()) return;
    const temp: ClientGroup = { ...data, id: tempId(), createdAt: new Date().toISOString(), companyId: tenantId };
    setClientGroups((prev) => [...prev, temp]);
    createClientGroup({ ...data, companyId: tenantId }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbClientGroup(res.data as unknown as Record<string, unknown>);
        setClientGroups((prev) => prev.map((g) => (g.id === temp.id ? real : g)));
      } else {
        setClientGroups((prev) => prev.filter((g) => g.id !== temp.id));
        toast.error(res.error || 'Could not save client group');
      }
    });
  };

  const updateClientGroup = (id: string, updates: Partial<ClientGroup>) => {
    setClientGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...updates } : g)));
    const dbUpdates: Record<string, unknown> = { ...updates };
    if (updates.clientIds) dbUpdates.clientIds = JSON.stringify(updates.clientIds);
    updateClientGroupAction(id, tenantId, dbUpdates as Parameters<typeof updateClientGroupAction>[2]).catch(console.error);
  };

  const deleteClientGroup = (id: string) => {
    setClientGroups((prev) => prev.filter((g) => g.id !== id));
    deleteClientGroupAction(id, tenantId).catch(console.error);
  };

  const toggleClientInGroup = (groupId: string, clientId: string) => {
    setClientGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        const ids = g.clientIds ?? [];
        return { ...g, clientIds: ids.includes(clientId) ? ids.filter((i) => i !== clientId) : [...ids, clientId] };
      }),
    );
    toggleClientInGroupAction(groupId, clientId, tenantId).catch(console.error);
  };

  // ─── Invoice Actions ───────────────────────────────────────────────────────

  const addInvoice = (data: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>) => {
    if (!requireTenantId()) return null;
    const now = new Date().toISOString();
    const number = generateInvoiceNumber(invoices, data.invoiceKind ?? 'client');
    const temp: Invoice = { ...data, id: tempId(), number, createdAt: now, updatedAt: now, companyId: tenantId };
    setInvoices((prev) => [...prev, temp]);
    setAllInvoices((prev) => [...prev, temp]);

    createInvoice({
      clientId: data.clientId,
      companyId: tenantId,
      subscriptionId: data.subscriptionId,
      issueDate: data.issueDate,
      dueDate: new Date(data.dueDate),
      nextBillingDate: data.nextBillingDate ? new Date(data.nextBillingDate) : null,
      currency: data.currency,
      notes: data.notes,
      items: data.items,
      invoiceKind: data.invoiceKind ?? 'client',
      counterpartyName: data.counterpartyName ?? undefined,
      counterpartyAddress: data.counterpartyAddress ?? undefined,
    }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbInvoice(res.data as unknown as Record<string, unknown>);
        setInvoices((prev) => prev.map((inv) => (inv.id === temp.id ? real : inv)));
        setAllInvoices((prev) => prev.map((inv) => (inv.id === temp.id ? real : inv)));
      } else {
        setInvoices((prev) => prev.filter((inv) => inv.id !== temp.id));
        setAllInvoices((prev) => prev.filter((inv) => inv.id !== temp.id));
        toast.error(res.error || 'Could not save invoice');
      }
    });

    return temp;
  };

  const addInvoiceAsync = async (
    data: Omit<Invoice, 'id' | 'number' | 'createdAt' | 'updatedAt'>,
  ): Promise<Invoice | null> => {
    if (!requireTenantId()) return null;
    const res = await createInvoice({
      clientId: data.clientId,
      companyId: tenantId,
      subscriptionId: data.subscriptionId,
      issueDate: data.issueDate,
      dueDate: new Date(data.dueDate),
      nextBillingDate: data.nextBillingDate ? new Date(data.nextBillingDate) : null,
      currency: data.currency,
      notes: data.notes,
      items: data.items,
      invoiceKind: data.invoiceKind ?? 'client',
      counterpartyName: data.counterpartyName ?? undefined,
      counterpartyAddress: data.counterpartyAddress ?? undefined,
    });
    if (res.success && res.data) {
      const real = mapDbInvoice(res.data as unknown as Record<string, unknown>);
      setInvoices((prev) => [...prev, real]);
      setAllInvoices((prev) => [...prev, real]);
      return real;
    }
    toast.error(res.success === false ? res.error : 'Could not save invoice');
    return null;
  };

  const updateInvoice = async (
    id: string,
    updates: Partial<Invoice>,
  ): Promise<{ success: boolean; error?: string }> => {
    const target =
      invoices.find((inv) => inv.id === id) ?? allInvoices.find((inv) => inv.id === id);
    const res = await updateInvoiceAction(
      id,
      target?.companyId ?? tenantId,
      updates as unknown as Record<string, unknown>,
    );
    if (res.success && res.data) {
      const real = mapDbInvoice(res.data as unknown as Record<string, unknown>);
      setInvoices((prev) => prev.map((inv) => (inv.id === id ? real : inv)));
      setAllInvoices((prev) => prev.map((inv) => (inv.id === id ? real : inv)));
      return { success: true };
    }
    return {
      success: false,
      error: res.success === false ? res.error : 'Failed to update invoice',
    };
  };

  const deleteInvoice = (id: string) => {
    // Scope the server call by the invoice's OWN company: the Client
    // Invoices page lists invoices from every company, and deleting
    // one must act on the company it belongs to.
    const target =
      invoices.find((inv) => inv.id === id) ?? allInvoices.find((inv) => inv.id === id);
    setInvoices((prev) => prev.filter((inv) => inv.id !== id));
    setAllInvoices((prev) => prev.filter((inv) => inv.id !== id));
    deleteInvoiceAction(id, target?.companyId ?? tenantId).catch(console.error);
  };

  const getInvoice = (id: string) =>
    invoices.find((inv) => inv.id === id) ?? allInvoices.find((inv) => inv.id === id);

  const duplicateInvoice = (id: string) => {
    const original = getInvoice(id);
    if (!original) return;
    duplicateInvoiceAction(id, original.companyId ?? tenantId)
      .then((res) => {
        if (res.success && res.data) {
          const real = mapDbInvoice(res.data as unknown as Record<string, unknown>);
          setInvoices((prev) => [real, ...prev]);
          toast.success('Invoice duplicated');
        } else {
          toast.error(res.success === false ? res.error : 'Failed to duplicate invoice');
        }
      })
      .catch((err) => {
        console.error(err);
        toast.error('Failed to duplicate invoice');
      });
  };

  const markAsPaid = (id: string, method: Payment['method']) => {
    const invoice = getInvoice(id);
    if (!invoice) return;
    const prevStatus = invoice.status;
    const prevPaymentStatus = invoice.paymentStatus;

    // Use setInvoices directly instead of updateInvoice to avoid double server actions
    setInvoices((prev) =>
      prev.map((inv) => (inv.id === id ? { ...inv, paymentStatus: 'paid', status: 'paid' } : inv))
    );
    setAllInvoices((prev) =>
      prev.map((inv) => (inv.id === id ? { ...inv, paymentStatus: 'paid', status: 'paid' } : inv))
    );

    markInvoiceAsPaid(id, invoice.companyId, method).then((res) => {
      if (res.success && res.data) {
        const payment = mapDbPayment(res.data.payment as unknown as Record<string, unknown>);
        setPayments((prev) => [...prev, payment]);
        toast.success('Invoice marked as paid');
      } else {
        // Only rollback if it's NOT "already paid" (which might have been a race condition)
        if (res.error === 'Invoice is already paid') {
          return;
        }
        setInvoices((prev) =>
          prev.map((inv) => (inv.id === id ? { ...inv, paymentStatus: prevPaymentStatus, status: prevStatus } : inv))
        );
        setAllInvoices((prev) =>
          prev.map((inv) => (inv.id === id ? { ...inv, paymentStatus: prevPaymentStatus, status: prevStatus } : inv))
        );
        toast.error(res.success === false ? res.error : 'Failed to mark as paid');
      }
    });
  };

  // ─── Website Actions ───────────────────────────────────────────────────────

  const addWebsite = async (data: Omit<Website, 'id' | 'createdAt' | 'renewalDate' | 'companyId'> & { companyId?: string; linkedDomainId?: string }): Promise<ServiceCreateResult> => {
    const owningClient = clients.find((c) => c.id === data.clientId);
    const fromClient = owningClient?.companyId?.trim();
    const fromForm = typeof data.companyId === 'string' ? data.companyId.trim() : '';
    // Always prefer the client's tenant - matches getAllWebsites(tenantId) on reload (dropdown could pick wrong org)
    const cid = fromClient || fromForm || tenantId;

    if (!data.clientId) {
      toast.error('Please select a client for this website.');
      return { success: false, error: 'Missing clientId' };
    }
    if (!cid) {
      toast.error('Workspace not ready - refresh the page and try again.');
      return { success: false, error: 'Missing companyId' };
    }

    const id = tempId();
    const now = new Date().toISOString();
    const renewalDate =
      data.plan.billingCycle === 'onetime'
        ? ''
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const temp: Website = { ...data, id, createdAt: now, renewalDate, companyId: cid, domainId: data.linkedDomainId };
    setWebsites((prev) => [...prev, temp]);
    setAllWebsites((prev) => [...prev, temp]);

    try {
      const res = await createWebsite({
        name: data.name,
        domain: data.domain,
        type: data.type,
        storage: data.storage,
        bandwidth: data.bandwidth,
        linkedDomain: data.linkedDomain,
        domainId: data.linkedDomainId || undefined,
        clientId: data.clientId,
        companyId: cid,
        planName: data.plan.name,
        planPrice: data.plan.price,
        billingCycle: data.plan.billingCycle,
      });

      if (res.success && res.data) {
        const real = mapDbWebsite(res.data.website as unknown as Record<string, unknown>);
        setWebsites((prev) => prev.map((w) => (w.id === id ? real : w)));
        setAllWebsites((prev) => prev.map((w) => (w.id === id ? real : w)));
        const created = res.data as unknown as Record<string, unknown>;
        const subscriptionCreated = Boolean(created.subscription);
        if (created.subscription) {
          const sub = mapDbSubscription(created.subscription as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (created.invoice) {
          const inv = mapDbInvoice(created.invoice as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
        // Auto-link domain bidirectionally after real website ID is known
        if (data.linkedDomainId) {
          setDomains((prev) => prev.map((d) => {
            if (d.id !== data.linkedDomainId) return d;
            const existing = d.linkedServices?.websiteIds ?? [];
            if (existing.includes(real.id)) return d;
            return { ...d, linkedServices: { ...d.linkedServices, websiteIds: [...existing, real.id], emailIds: d.linkedServices?.emailIds ?? [], vpsIds: d.linkedServices?.vpsIds ?? [] } };
          }));
          updateDomainAction(data.linkedDomainId, tenantId, {
            linkedServices: {
              websiteIds: (() => {
                const d = domains.find(x => x.id === data.linkedDomainId);
                const existing = d?.linkedServices?.websiteIds ?? [];
                return existing.includes(real.id) ? existing : [...existing, real.id];
              })(),
              emailIds: domains.find(x => x.id === data.linkedDomainId)?.linkedServices?.emailIds ?? [],
              vpsIds: domains.find(x => x.id === data.linkedDomainId)?.linkedServices?.vpsIds ?? [],
            },
          } as Parameters<typeof updateDomainAction>[2]).catch(console.error);
        }
        return { success: true, subscriptionCreated };
      } else {
        setWebsites((prev) => prev.filter((w) => w.id !== id));
        setAllWebsites((prev) => prev.filter((w) => w.id !== id));
        const errMsg = res.error ?? 'Failed to create website';
        console.error('[addWebsite] Server error:', errMsg);
        toast.error(`Failed to create website: ${errMsg}`);
        return { success: false, error: errMsg };
      }
    } catch (err) {
      setWebsites((prev) => prev.filter((w) => w.id !== id));
      setAllWebsites((prev) => prev.filter((w) => w.id !== id));
      const errMsg = String(err);
      console.error('[addWebsite] Unexpected error:', errMsg);
      toast.error(`Failed to create website: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  };

  const updateWebsite = (id: string, updates: Partial<Website>) => {
    setWebsites((prev) => prev.map((w) => (w.id === id ? { ...w, ...updates } : w)));
    setAllWebsites((prev) => prev.map((w) => (w.id === id ? { ...w, ...updates } : w)));
    const {
      plan,
      ...rest
    } = updates;
    const payload: Record<string, unknown> = { ...rest };
    if (plan) {
      payload.planName = plan.name;
      payload.planPrice = plan.price;
      payload.billingCycle = plan.billingCycle;
    }
    if (plan?.billingCycle === 'onetime') {
      payload.renewalDate = null;
    }
    delete payload.id;
    delete payload.clientId;
    delete payload.companyId;
    delete payload.createdAt;
    updateWebsiteAction(id, companyOf([...websites, ...allWebsites], id), payload as Parameters<typeof updateWebsiteAction>[2]).catch(console.error);
  };

  const deleteWebsite = (id: string) => {
    setWebsites((prev) => prev.filter((w) => w.id !== id));
    setAllWebsites((prev) => prev.filter((w) => w.id !== id));
    deleteWebsiteAction(id, companyOf([...websites, ...allWebsites], id)).catch(console.error);
  };

  const getWebsite = (id: string) =>
    websites.find((w) => w.id === id) ?? allWebsites.find((w) => w.id === id);

  // ─── Domain Actions ────────────────────────────────────────────────────────

  // Optimistic addDomain (keeps existing behaviour) - and add addDomainAsync for awaitable server result
  const addDomain = (data: Omit<Domain, 'id' | 'createdAt' | 'renewalDate' | 'subscriptionId'> & { hostingId?: string | null; hostingType?: 'internal' | 'external' }) => {
    const id = tempId();
    const now = new Date().toISOString();
    const temp: Domain = { ...data, id, createdAt: now, renewalDate: data.expiryDate, companyId: tenantId };
    setDomains((prev) => [...prev, temp]);
    setAllDomains((prev) => [...prev, temp]);

    // Fire-and-forget (keeps backward compatibility)
    createDomain({
      name: data.name,
      tld: data.tld,
      registrar: data.registrar,
      expiryDate: new Date(data.expiryDate),
      autoRenew: data.autoRenew,
      nameservers: (data.nameservers as unknown) as string | undefined,
      notes: data.notes,
      reminderDays: data.reminderDays ?? undefined,
      clientId: data.clientId,
      companyId: tenantId,
      price: data.price,
      currency: data.currency,
      planName: data.planName,
      hostingId: data.hostingId || undefined,
      hostingType: data.hostingType || undefined,
    }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbDomain(res.data.domain as unknown as Record<string, unknown>);
        setDomains((prev) => prev.map((d) => (d.id === id ? real : d)));
        setAllDomains((prev) => prev.map((d) => (d.id === id ? real : d)));

        // Handle the created subscription if any
        if (res.data.subscription) {
          const sub = mapDbSubscription(res.data.subscription as unknown as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }

        // Handle the created invoice if any
        if (res.data.invoice) {
          const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
      } else {
        setDomains((prev) => prev.filter((d) => d.id !== id));
        setAllDomains((prev) => prev.filter((d) => d.id !== id));
        toast.error(res.success === false ? res.error : 'Failed to create domain');
      }
    }).catch((err) => {
      setDomains((prev) => prev.filter((d) => d.id !== id));
      setAllDomains((prev) => prev.filter((d) => d.id !== id));
      toast.error(err instanceof Error ? err.message : 'Failed to create domain');
    });

    return temp;
  };

  // Awaitable domain creation: returns the server result and rolls back optimistic domain on failure
  const addDomainAsync = async (data: Omit<Domain, 'id' | 'createdAt' | 'renewalDate' | 'subscriptionId'> & { hostingId?: string | null; hostingType?: 'internal' | 'external' }) => {
    if (!requireTenantId()) return { success: false, error: 'Workspace not ready' } as const;
    const id = tempId();
    const now = new Date().toISOString();
    const temp: Domain = { ...data, id, createdAt: now, renewalDate: data.expiryDate, companyId: tenantId };
    setDomains((prev) => [...prev, temp]);
    setAllDomains((prev) => [...prev, temp]);

    try {
      const res = await createDomain({
        name: data.name,
        tld: data.tld,
        registrar: data.registrar,
        expiryDate: new Date(data.expiryDate),
        autoRenew: data.autoRenew,
        nameservers: (data.nameservers as unknown) as string | undefined,
        notes: data.notes,
        reminderDays: data.reminderDays ?? undefined,
        clientId: data.clientId,
        companyId: tenantId,
        price: data.price,
        currency: data.currency,
        planName: data.planName,
        hostingId: data.hostingId || undefined,
        hostingType: data.hostingType || undefined,
      });

      if (res.success && res.data) {
        const real = mapDbDomain(res.data.domain as unknown as Record<string, unknown>);
        setDomains((prev) => prev.map((d) => (d.id === id ? real : d)));
        setAllDomains((prev) => prev.map((d) => (d.id === id ? real : d)));
        if (res.data.subscription) {
          const sub = mapDbSubscription(res.data.subscription as unknown as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (res.data.invoice) {
          const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
      } else {
        // roll back optimistic
        setDomains((prev) => prev.filter((d) => d.id !== id));
        setAllDomains((prev) => prev.filter((d) => d.id !== id));
        toast.error(res.success === false ? res.error : 'Failed to create domain');
      }

      return res;
    } catch (err) {
      setDomains((prev) => prev.filter((d) => d.id !== id));
      setAllDomains((prev) => prev.filter((d) => d.id !== id));
      toast.error(err instanceof Error ? err.message : 'Failed to create domain');
      return { success: false as const, error: String(err) };
    }
  };

  const updateDomain = (id: string, updates: Partial<Domain>) => {
    setDomains((prev) => prev.map((d) => (d.id === id ? { ...d, ...updates } : d)));
    updateDomainAction(id, companyOf([...domains, ...allDomains], id), updates as Parameters<typeof updateDomainAction>[2]).catch(console.error);
  };

  const deleteDomain = (id: string) => {
    setDomains((prev) => prev.filter((d) => d.id !== id));
    setAllDomains((prev) => prev.filter((d) => d.id !== id));
    deleteDomainAction(id, companyOf([...domains, ...allDomains], id)).catch(console.error);
  };

  const getDomain = (id: string) =>
    domains.find((d) => d.id === id) ?? allDomains.find((d) => d.id === id);

  const renewDomain = (id: string) => {
    const domain = getDomain(id);
    if (!domain) return undefined;
    const newExpiry = new Date(domain.expiryDate);
    newExpiry.setFullYear(newExpiry.getFullYear() + 1);
    const optimistic: Domain = { ...domain, expiryDate: newExpiry.toISOString(), status: 'active' };
    updateDomain(id, { expiryDate: newExpiry.toISOString(), status: 'active' });
    renewDomainAction(id, companyOf([...domains, ...allDomains], id)).then((res) => {
      if (res.success && res.data) {
        const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
        setInvoices((prev) => [...prev, inv]);
      }
    });
    return optimistic;
  };

  const renewDomainWithSchedule = async (
    id: string,
    input: import('@/app/actions/services/domains').DomainRenewalScheduleInput,
  ): Promise<boolean> => {
    if (!requireTenantId()) return false;
    const res = await renewDomainWithScheduleAction(id, companyOf([...domains, ...allDomains], id), input);
    if (res.success && res.data) {
      const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
      setInvoices((prev) => [...prev, inv]);
      updateDomain(id, { expiryDate: new Date(input.expiryDate).toISOString(), status: 'active' });
      toast.success('Renewal invoice created and domain updated.');
      return true;
    }
    toast.error(res.success === false ? res.error : 'Failed to renew domain');
    return false;
  };

  // ─── Subscription Actions ──────────────────────────────────────────────────

  const addSubscription = (data: Omit<Subscription, 'id' | 'companyId'>) => {
    const temp: Subscription = { ...data, id: tempId(), companyId: tenantId };
    setSubscriptions((prev) => [...prev, temp]);
    setAllSubscriptions((prev) => [...prev, temp]);
    createSubscriptionAction({
      clientId: data.clientId,
      serviceType: data.serviceType,
      serviceId: data.serviceId,
      serviceName: data.serviceName,
      planName: data.planName,
      price: data.price,
      providerPrice: data.providerPrice ?? null,
      currency: data.currency,
      billingCycle: data.billingCycle,
      startDate: data.startDate,
      endDate: data.endDate,
      autoRenew: data.autoRenew,
      notes: data.notes,
      domainId: data.domainId,
      companyId: tenantId,
    }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbSubscription(res.data as unknown as Record<string, unknown>);
        setSubscriptions((prev) => prev.map((s) => (s.id === temp.id ? real : s)));
        setAllSubscriptions((prev) => prev.map((s) => (s.id === temp.id ? real : s)));
      } else {
        setSubscriptions((prev) => prev.filter((s) => s.id !== temp.id));
        setAllSubscriptions((prev) => prev.filter((s) => s.id !== temp.id));
      }
    });
    return temp;
  };

  const updateSubscription = (id: string, updates: Partial<Subscription>) => {
    setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
    setAllSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
    const actionInput: any = { ...updates };
    updateSubscriptionAction(id, companyOf([...subscriptions, ...allSubscriptions], id), actionInput).catch(console.error);
  };

  const deleteSubscription = (id: string) => {
    setSubscriptions((prev) => prev.filter((s) => s.id !== id));
    setAllSubscriptions((prev) => prev.filter((s) => s.id !== id));
    deleteSubscriptionAction(id, companyOf([...subscriptions, ...allSubscriptions], id)).catch(console.error);
  };

  const getSubscription = (id: string) =>
    subscriptions.find((s) => s.id === id) ?? allSubscriptions.find((s) => s.id === id);

  const cancelSubscription = (id: string) => {
    updateSubscription(id, { status: 'cancelled', autoRenew: false });
    cancelSubscriptionAction(id, companyOf([...subscriptions, ...allSubscriptions], id)).catch(console.error);
  };

  const renewSubscription = (id: string) => {
    if (!requireTenantId()) return;
    renewSubscriptionAction(id, companyOf([...subscriptions, ...allSubscriptions], id)).then((res) => {
      if (res.success && res.data) {
        const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
        const sub = mapDbSubscription(res.data.subscription as unknown as Record<string, unknown>);
        setInvoices((prev) => [...prev, inv]);
        setSubscriptions((prev) => prev.map((s) => (s.id === id ? sub : s)));
        setAllSubscriptions((prev) => prev.map((s) => (s.id === id ? sub : s)));
        toast.success('Renewal invoice generated and subscription reactivated.');
      } else {
        toast.error(res.success === false ? res.error : 'Failed to renew subscription');
      }
    });
  };

  const renewSubscriptionWithSchedule = async (
    id: string,
    input: import('@/app/actions/billing/subscriptions').RenewalScheduleInput,
  ): Promise<boolean> => {
    if (!requireTenantId()) return false;
    const res = await renewSubscriptionWithScheduleAction(id, companyOf([...subscriptions, ...allSubscriptions], id), input);
    if (res.success && res.data) {
      const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
      const sub = mapDbSubscription(res.data.subscription as unknown as Record<string, unknown>);
      setInvoices((prev) => [...prev, inv]);
      setSubscriptions((prev) => prev.map((s) => (s.id === id ? sub : s)));
      setAllSubscriptions((prev) => prev.map((s) => (s.id === id ? sub : s)));
      toast.success('Renewal invoice created and subscription updated.');
      return true;
    }
    toast.error(res.success === false ? res.error : 'Failed to renew subscription');
    return false;
  };

  // ─── Payment Actions ───────────────────────────────────────────────────────

  const addPayment = (data: Omit<Payment, 'id' | 'companyId'>) => {
    const temp: Payment = { ...data, id: tempId(), companyId: tenantId };
    setPayments((prev) => [...prev, temp]);

    // The server returns only the created payment row, so the invoice's
    // paymentStatus/status is recomputed locally from the paid total, using
    // the same rule as the server (paid within 0.005 of the total is paid).
    const invoice = invoices.find((inv) => inv.id === data.invoiceId);
    const prevPaymentStatus = invoice?.paymentStatus;
    const prevStatus = invoice?.status;
    const completedPaid = payments
      .filter((p) => p.invoiceId === data.invoiceId && p.status === 'completed')
      .reduce((sum, p) => sum + p.amount, 0);
    const applyInvoicePaymentStatus = (paidTotal: number) => {
      if (!invoice) return;
      const paymentStatus: Invoice['paymentStatus'] =
        paidTotal <= 0 ? 'unpaid' : paidTotal + 0.005 >= invoice.total ? 'paid' : 'partial';
      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === data.invoiceId
            ? { ...inv, paymentStatus, ...(paymentStatus === 'paid' ? { status: 'paid' as const } : {}) }
            : inv,
        ),
      );
    };
    const rollbackInvoiceStatus = () => {
      if (!invoice || prevPaymentStatus === undefined || prevStatus === undefined) return;
      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === data.invoiceId ? { ...inv, paymentStatus: prevPaymentStatus, status: prevStatus } : inv,
        ),
      );
    };
    applyInvoicePaymentStatus(completedPaid + data.amount);

    createPayment({
      amount: data.amount,
      method: data.method,
      currency: data.currency,
      date: new Date(data.date),
      notes: data.notes,
      invoiceId: data.invoiceId,
      clientId: data.clientId,
      companyId: tenantId,
    }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbPayment(res.data as unknown as Record<string, unknown>);
        setPayments((prev) => prev.map((p) => (p.id === temp.id ? real : p)));
        applyInvoicePaymentStatus(completedPaid + real.amount);
      } else {
        setPayments((prev) => prev.filter((p) => p.id !== temp.id));
        rollbackInvoiceStatus();
        toast.error(res.success === false ? res.error : 'Failed to record payment');
      }
    }).catch((err) => {
      setPayments((prev) => prev.filter((p) => p.id !== temp.id));
      rollbackInvoiceStatus();
      toast.error(err instanceof Error ? err.message : 'Failed to record payment');
    });
    return temp;
  };

  // ─── Transfer Actions ──────────────────────────────────────────────────────

  const addTransfer = (data: Omit<DomainTransfer, 'id' | 'createdAt'>) => {
    const temp: DomainTransfer = { ...data, id: tempId(), createdAt: new Date().toISOString() };
    setTransfers((prev) => [...prev, temp]);
    createTransfer({
      domainName: data.domainName,
      tld: data.tld,
      previousProvider: data.previousProvider,
      transferDate: new Date(data.transferDate),
      expiryDate: data.expiryDate ? new Date(data.expiryDate) : undefined,
      autoRenew: data.autoRenew,
      notes: data.notes,
      price: data.price,
      clientId: data.clientId,
      companyId: tenantId,
    }).then((res) => {
      if (res.success && res.data) {
        const real = mapDbTransfer(res.data as unknown as Record<string, unknown>);
        setTransfers((prev) => prev.map((t) => (t.id === temp.id ? real : t)));
      } else {
        setTransfers((prev) => prev.filter((t) => t.id !== temp.id));
      }
    });
    return temp;
  };

  const updateTransfer = (id: string, updates: Partial<DomainTransfer>) => {
    setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));
    updateTransferAction(id, companyOf(transfers, id), updates as Parameters<typeof updateTransferAction>[2]).catch(console.error);
  };

  const deleteTransfer = (id: string) => {
    setTransfers((prev) => prev.filter((t) => t.id !== id));
    deleteTransferAction(id, companyOf(transfers, id)).catch(console.error);
  };

  const getTransfer = (id: string) => transfers.find((t) => t.id === id);

  // ─── Email Actions ─────────────────────────────────────────────────────────

  const addEmail = async (data: Omit<Email, 'id' | 'createdAt' | 'renewalDate' | 'companyId'> & { domainId?: string }): Promise<ServiceCreateResult> => {
    if (!requireTenantId()) return { success: false, error: 'Workspace not ready' };
    if (!data.domainId) {
      toast.error('Please select a domain for this mailbox.');
      return { success: false, error: 'Missing domainId' };
    }
    const domainId = data.domainId;
    const id = tempId();
    const now = new Date().toISOString();
    const renewalDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const temp: Email = { ...data, id, createdAt: now, renewalDate, companyId: tenantId };
    setEmails((prev) => [...prev, temp]);
    setAllEmails((prev) => [...prev, temp]);

    try {
      const res = await createEmail({
        name: data.name,
        domain: data.domain,
        domainId,
        storage: data.storage,
        clientId: data.clientId,
        companyId: tenantId,
        price: data.plan.price,
        billingCycle: data.plan.billingCycle,
      });

      if (res.success && res.data) {
        const real = mapDbEmail(res.data.email as unknown as Record<string, unknown>);
        setEmails((prev) => prev.map((e) => (e.id === id ? real : e)));
        setAllEmails((prev) => prev.map((e) => (e.id === id ? real : e)));
        const created = res.data as unknown as Record<string, unknown>;
        const subscriptionCreated = Boolean(created.subscription);
        if (created.subscription) {
          const sub = mapDbSubscription(created.subscription as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (created.invoice) {
          const inv = mapDbInvoice(created.invoice as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
        return { success: true, subscriptionCreated };
      }
      setEmails((prev) => prev.filter((e) => e.id !== id));
      setAllEmails((prev) => prev.filter((e) => e.id !== id));
      const errMsg = res.error ?? 'Failed to create mailbox';
      console.error('[addEmail] Server error:', errMsg);
      toast.error(`Failed to create mailbox: ${errMsg}`);
      return { success: false, error: errMsg };
    } catch (err) {
      setEmails((prev) => prev.filter((e) => e.id !== id));
      setAllEmails((prev) => prev.filter((e) => e.id !== id));
      const errMsg = String(err);
      console.error('[addEmail] Unexpected error:', errMsg);
      toast.error(`Failed to create mailbox: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  };

  const updateEmail = (id: string, updates: Partial<Email>) => {
    setEmails((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)));
    setAllEmails((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)));
    updateEmailAction(id, companyOf([...emails, ...allEmails], id), updates as Parameters<typeof updateEmailAction>[2]).catch(console.error);
  };

  const deleteEmail = (id: string) => {
    setEmails((prev) => prev.filter((e) => e.id !== id));
    setAllEmails((prev) => prev.filter((e) => e.id !== id));
    deleteEmailAction(id, companyOf([...emails, ...allEmails], id)).catch(console.error);
  };

  const getEmail = (id: string) =>
    emails.find((e) => e.id === id) ?? allEmails.find((e) => e.id === id);

  // ─── VPS Actions ───────────────────────────────────────────────────────────

  const addVPS = async (data: Omit<VPS, 'id' | 'createdAt' | 'renewalDate'> & { domainId?: string }): Promise<ServiceCreateResult> => {
    if (!requireTenantId()) return { success: false, error: 'Workspace not ready' };
    const id = tempId();
    const now = new Date().toISOString();
    const renewalDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const temp: VPS = { ...data, id, createdAt: now, renewalDate, companyId: tenantId };
    setVPS((prev) => [...prev, temp]);
    setAllVps((prev) => [...prev, temp]);

    try {
      const res = await createVPS({
        name: data.name,
        planName: data.planName,
        ram: data.ram,
        storage: data.storage,
        cpu: data.cpu,
        notes: data.notes,
        domainId: data.domainId || undefined,
        clientId: data.clientId,
        companyId: tenantId,
        price: data.price,
        billingCycle: data.billingCycle,
      });

      if (res.success && res.data) {
        const real = mapDbVPS(res.data.vps as unknown as Record<string, unknown>);
        setVPS((prev) => prev.map((v) => (v.id === id ? real : v)));
        setAllVps((prev) => prev.map((v) => (v.id === id ? real : v)));
        const created = res.data as unknown as Record<string, unknown>;
        const subscriptionCreated = Boolean(created.subscription);
        if (created.subscription) {
          const sub = mapDbSubscription(created.subscription as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (created.invoice) {
          const inv = mapDbInvoice(created.invoice as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
        return { success: true, subscriptionCreated };
      }
      setVPS((prev) => prev.filter((v) => v.id !== id));
      setAllVps((prev) => prev.filter((v) => v.id !== id));
      const errMsg = res.error ?? 'Failed to create VPS';
      console.error('[addVPS] Server error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    } catch (err) {
      setVPS((prev) => prev.filter((v) => v.id !== id));
      setAllVps((prev) => prev.filter((v) => v.id !== id));
      const errMsg = String(err);
      console.error('[addVPS] Unexpected error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    }
  };

  const updateVPS = (id: string, updates: Partial<VPS>) => {
    setVPS((prev) => prev.map((v) => (v.id === id ? { ...v, ...updates } : v)));
    setAllVps((prev) => prev.map((v) => (v.id === id ? { ...v, ...updates } : v)));
    updateVPSAction(id, companyOf([...vps, ...allVps], id), updates as Parameters<typeof updateVPSAction>[2]).catch(console.error);
  };

  const deleteVPS = (id: string) => {
    setVPS((prev) => prev.filter((v) => v.id !== id));
    setAllVps((prev) => prev.filter((v) => v.id !== id));
    deleteVPSAction(id, companyOf([...vps, ...allVps], id)).catch(console.error);
  };

  const getVPS = (id: string) =>
    vps.find((v) => v.id === id) ?? allVps.find((v) => v.id === id);

  // ─── Hosting Actions ───────────────────────────────────────────────────────

  const addHosting = async (data: Omit<Hosting, 'id' | 'createdAt' | 'subscriptionId'>): Promise<ServiceCreateResult> => {
    if (!requireTenantId()) return { success: false, error: 'Workspace not ready' };
    const id = tempId();
    const now = new Date().toISOString();
    const temp: Hosting = { ...data, id, createdAt: now, companyId: tenantId };
    setHosting((prev) => [...prev, temp]);
    setAllHosting((prev) => [...prev, temp]);

    try {
      const res = await createHosting({
        name: data.name,
        type: data.type,
        planName: data.planName,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : undefined,
        resources: JSON.stringify(data.resources),
        clientId: data.clientId,
        companyId: tenantId,
        price: data.price,
        billingCycle: data.billingCycle,
        domainId: data.domainId && data.domainId.trim() !== '' ? data.domainId : null,
        panelUrl: data.panelUrl && String(data.panelUrl).trim() !== '' ? String(data.panelUrl) : null,
      });

      if (res.success && res.data) {
        const real = mapDbHosting(res.data.hosting as unknown as Record<string, unknown>);
        setHosting((prev) => prev.map((h) => (h.id === id ? real : h)));
        setAllHosting((prev) => prev.map((h) => (h.id === id ? real : h)));
        const created = res.data as unknown as Record<string, unknown>;
        if (created.subscription) {
          const sub = mapDbSubscription(created.subscription as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (created.invoice) {
          const inv = mapDbInvoice(created.invoice as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
        // createHosting creates the subscription and first invoice in the same
        // transaction but returns only the hosting row, so the flag follows the
        // create contract. The server should return subscription and invoice
        // here like the other service creates do.
        return { success: true, subscriptionCreated: true };
      }
      setHosting((prev) => prev.filter((h) => h.id !== id));
      setAllHosting((prev) => prev.filter((h) => h.id !== id));
      const errMsg = res.error ?? 'Could not create hosting';
      console.error('[addHosting] Server error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    } catch (err) {
      setHosting((prev) => prev.filter((h) => h.id !== id));
      setAllHosting((prev) => prev.filter((h) => h.id !== id));
      const errMsg = String(err);
      console.error('[addHosting] Unexpected error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    }
  };

  const updateHosting = (id: string, updates: Partial<Hosting>) => {
    setHosting((prev) => prev.map((h) => (h.id === id ? { ...h, ...updates } : h)));
    setAllHosting((prev) => prev.map((h) => (h.id === id ? { ...h, ...updates } : h)));
    updateHostingAction(id, companyOf([...hosting, ...allHosting], id), updates as Parameters<typeof updateHostingAction>[2]).catch(console.error);
  };

  const deleteHosting = (id: string) => {
    setHosting((prev) => prev.filter((h) => h.id !== id));
    setAllHosting((prev) => prev.filter((h) => h.id !== id));
    deleteHostingAction(id, companyOf([...hosting, ...allHosting], id)).then((res) => {
      if (res.success) toast.success('Hosting removed');
      else {
        toast.error(res.success === false ? res.error : 'Could not delete hosting');
      }
    });
  };

  const getHosting = (id: string) =>
    hosting.find((h) => h.id === id) ?? allHosting.find((h) => h.id === id);

  const suspendHosting = (id: string) => {
    const h = getHosting(id);
    updateHosting(id, { status: 'suspended' });
    if (h?.subscriptionId) {
      updateSubscription(h.subscriptionId, { status: 'suspended', autoRenew: false });
    }
    suspendHostingAction(id, companyOf([...hosting, ...allHosting], id)).then((res) => {
      if (res.success) toast.success('Hosting suspended');
      else toast.error(res.success === false ? res.error : 'Could not suspend hosting');
    });
  };

  const reactivateHosting = (id: string) => {
    const h = getHosting(id);
    updateHosting(id, { status: 'active' });
    if (h?.subscriptionId) {
      updateSubscription(h.subscriptionId, { status: 'active', autoRenew: true });
    }
    reactivateHostingAction(id, companyOf([...hosting, ...allHosting], id)).then((res) => {
      if (res.success) toast.success('Hosting reactivated');
      else toast.error(res.success === false ? res.error : 'Could not reactivate hosting');
    });
  };

  const renewHosting = (id: string) => {
    const h = getHosting(id);
    if (!h) return;
    const newExpiry = new Date(h.expiryDate);
    if (h.billingCycle === 'monthly') newExpiry.setMonth(newExpiry.getMonth() + 1);
    else newExpiry.setFullYear(newExpiry.getFullYear() + 1);
    updateHosting(id, { expiryDate: newExpiry.toISOString(), status: 'active' });
    renewHostingAction(id, companyOf([...hosting, ...allHosting], id)).then((res) => {
      if (res.success && res.data) {
        const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
        setInvoices((prev) => [...prev, inv]);
        toast.success('Renewal invoice created');
      } else {
        toast.error(res.success === false ? res.error : 'Could not renew hosting');
      }
    });
  };

  const renewHostingWithSchedule = async (
    id: string,
    input: import('@/app/actions/billing/subscriptions').RenewalScheduleInput,
  ): Promise<boolean> => {
    if (!requireTenantId()) return false;
    const res = await renewHostingWithScheduleAction(id, companyOf([...hosting, ...allHosting], id), input);
    if (res.success && res.data) {
      const inv = mapDbInvoice(res.data.invoice as unknown as Record<string, unknown>);
      const host = mapDbHosting(res.data.hosting as unknown as Record<string, unknown>);
      setInvoices((prev) => [...prev, inv]);
      setHosting((prev) => prev.map((x) => (x.id === id ? host : x)));
      setAllHosting((prev) => prev.map((x) => (x.id === id ? host : x)));
      if (host.subscriptionId) {
        setSubscriptions((prev) =>
          prev.map((s) =>
            s.id === host.subscriptionId
              ? {
                  ...s,
                  expiryDate: host.expiryDate,
                  billingCycle: host.billingCycle,
                  status: 'active',
                }
              : s,
          ),
        );
        setAllSubscriptions((prev) =>
          prev.map((s) =>
            s.id === host.subscriptionId
              ? {
                  ...s,
                  expiryDate: host.expiryDate,
                  billingCycle: host.billingCycle,
                  status: 'active',
                }
              : s,
          ),
        );
      }
      toast.success('Renewal invoice created and hosting updated.');
      return true;
    }
    toast.error(res.success === false ? res.error : 'Failed to renew hosting');
    return false;
  };

  // ─── Mobile App Actions ────────────────────────────────────────────────────

  const addMobileApp = async (data: Omit<MobileApp, 'id' | 'createdAt' | 'updatedAt'> & { companyId?: string }): Promise<ServiceCreateResult> => {
    if (!requireTenantId()) return { success: false, error: 'Workspace not ready' };
    const id = tempId();
    const now = new Date().toISOString();
    const cid = data.companyId || tenantId;
    const temp: MobileApp = { ...data, id, createdAt: now, updatedAt: now, companyId: cid };
    setMobileApps((prev) => [...prev, temp]);
    setAllMobileApps((prev) => [...prev, temp]);

    try {
      const res = await createMobileApp({
        name: data.name,
        appType: data.appType,
        framework: data.framework,
        description: data.description,
        plan: data.plan,
        planName: data.planName,
        price: data.price,
        billingCycle: data.billingCycle,
        autoRenew: data.autoRenew,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : undefined,
        domainId: data.domainId,
        hostingId: data.hostingId,
        vpsId: data.vpsId,
        emailIds: data.emailIds,
        clientId: data.clientId,
        companyId: cid,
      });

      if (res.success && res.data) {
        const real = mapDbMobileApp(res.data.app as unknown as Record<string, unknown>);
        setMobileApps((prev) => prev.map((a) => (a.id === id ? real : a)));
        setAllMobileApps((prev) => prev.map((a) => (a.id === id ? real : a)));
        const created = res.data as unknown as Record<string, unknown>;
        const subscriptionCreated = Boolean(created.subscription);
        if (created.subscription) {
          const sub = mapDbSubscription(created.subscription as Record<string, unknown>);
          setSubscriptions((prev) => [...prev, sub]);
          setAllSubscriptions((prev) => [...prev, sub]);
        }
        if (created.invoice) {
          const inv = mapDbInvoice(created.invoice as Record<string, unknown>);
          setInvoices((prev) => [...prev, inv]);
        }
        return { success: true, subscriptionCreated };
      }
      setMobileApps((prev) => prev.filter((a) => a.id !== id));
      setAllMobileApps((prev) => prev.filter((a) => a.id !== id));
      const errMsg = res.error || 'Could not save mobile app';
      console.error('[addMobileApp] Server error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    } catch (err) {
      setMobileApps((prev) => prev.filter((a) => a.id !== id));
      setAllMobileApps((prev) => prev.filter((a) => a.id !== id));
      const errMsg = String(err);
      console.error('[addMobileApp] Unexpected error:', errMsg);
      toast.error(errMsg);
      return { success: false, error: errMsg };
    }
  };

  const updateMobileApp = (id: string, updates: Partial<MobileApp>) => {
    setMobileApps((prev) => prev.map((a) => (a.id === id ? { ...a, ...updates, updatedAt: new Date().toISOString() } : a)));
    setAllMobileApps((prev) => prev.map((a) => (a.id === id ? { ...a, ...updates, updatedAt: new Date().toISOString() } : a)));
    const { emailIds, expiryDate, ...rest } = updates;
    updateMobileAppAction(id, companyOf([...mobileApps, ...allMobileApps], id), {
      ...rest,
      emailIds,
      expiryDate: expiryDate ? new Date(expiryDate) : undefined,
    }).catch(console.error);
  };

  const deleteMobileApp = (id: string) => {
    setMobileApps((prev) => prev.filter((a) => a.id !== id));
    setAllMobileApps((prev) => prev.filter((a) => a.id !== id));
    deleteMobileAppAction(id, companyOf([...mobileApps, ...allMobileApps], id)).catch(console.error);
  };

  const getMobileApp = (id: string) =>
    mobileApps.find((a) => a.id === id) ?? allMobileApps.find((a) => a.id === id);

  const setMobileAppStatus = (id: string, status: MobileApp['status']) => {
    setMobileApps((prev) => prev.map((a) => (a.id === id ? { ...a, status } : a)));
    setAllMobileApps((prev) => prev.map((a) => (a.id === id ? { ...a, status } : a)));
    updateMobileAppStatus(id, companyOf([...mobileApps, ...allMobileApps], id), status).catch(console.error);
  };

  // ─── Analytics ────────────────────────────────────────────────────────────

  // Canonical revenue (audit B26): collected is completed payments only and
  // outstanding is the unpaid remainder per invoice, both converted to the
  // company base currency. getTotalRevenue is kept as an alias of collected
  // for existing callers. A total is null when a needed exchange rate is
  // missing, so callers show "rate missing" instead of a wrong total.
  const getTotalRevenue = () => getCollectedRevenue(payments, company);
  const getPaidRevenue = () => getCollectedRevenue(payments, company);
  const getPendingRevenue = () => getOutstandingRevenue(invoices, payments, company);
  const getTotalInvoices = () => invoices.length;

  const getRecentInvoices = (limit = 5) =>
    [...invoices].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, limit);

  const getInvoicesByClient = (clientId: string) => invoices.filter((inv) => inv.clientId === clientId);

  const getMonthlyRevenue = () => getMonthlyCollectedRevenue(payments, company);

  const getTotalStorageUsed = () => getStorageSummary(hosting, vps).totalStorage;

  const getRecentDomains = (limit = 5) =>
    [...domains].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, limit);

  const getRecentSubscriptions = (limit = 5) =>
    [...subscriptions].sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime()).slice(0, limit);

  const getRecentWebsites = (limit = 5) =>
    [...websites].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, limit);

  // ─── Plan catalogues: optimistic local update + persisted save ────────────
  const persistPlanCatalog = <T,>(
    kind: PlanCatalogKind,
    next: T,
    apply: (value: T) => void,
    prev: T,
  ) => {
    apply(next);
    if (!tenantId) return;
    savePlanCatalog(tenantId, kind, next).then((res) => {
      if (!res.success) {
        apply(prev);
        toast.error(`Failed to save plans: ${res.error ?? 'unknown error'}`);
      }
    }).catch(() => {
      apply(prev);
      toast.error('Failed to save plans');
    });
  };

  const updateHostingPlansPersist = (plans: HostingPlan[]) =>
    persistPlanCatalog('hosting', plans, setHostingPlans, hostingPlans);
  const updateCloudHostingPlansPersist = (plans: CloudHostingPlan[]) =>
    persistPlanCatalog('cloud', plans, setCloudHostingPlans, cloudHostingPlans);
  const updateVpsPlansPersist = (plans: VPSPlan[]) =>
    persistPlanCatalog('vps', plans, setVpsPlans, vpsPlans);
  const updateEmailPlansPersist = (plans: EmailPlan[]) =>
    persistPlanCatalog('email', plans, setEmailPlans, emailPlans);
  const updateMobileCatalogPersist = (catalog: MobileCatalog) =>
    persistPlanCatalog('mobile', catalog, setMobileCatalog, mobileCatalog);

  // ─── Context Value ─────────────────────────────────────────────────────────

  const value: InvoiceContextType = {
    company, currentCompany, allCompanies,
    users, roles, clients, allClients, invoices, allInvoices, refreshAllInvoices, websites, domains, allDomains, allHosting, allVps, allEmails, allWebsites, allMobileApps, allSubscriptions, refreshAllServices,
    domainSubscriptions, subscriptions, payments, transfers,
    emails, vps, hosting, emailPlans, vpsPlans, hostingPlans, cloudHostingPlans, clientGroups,
    mobileApps, isLoading,
    updateCompany, setActiveCompany, addTenantCompany, updateTenantCompany, deleteTenantCompany,
    addUser, updateUser, deleteUser,
    addRole, updateRole, deleteRole,
    addClient, updateClient, deleteClient, getClient,
    addClientGroup, updateClientGroup, deleteClientGroup, toggleClientInGroup,
    addInvoice, addInvoiceAsync, updateInvoice, deleteInvoice, getInvoice, duplicateInvoice, markAsPaid,
    addWebsite, updateWebsite, deleteWebsite, getWebsite,
    addDomain, addDomainAsync, updateDomain, deleteDomain, getDomain, renewDomain, renewDomainWithSchedule,
    addSubscription, updateSubscription, deleteSubscription, getSubscription, cancelSubscription, renewSubscription,
    renewSubscriptionWithSchedule,
    addPayment,
    addTransfer, updateTransfer, deleteTransfer, getTransfer,
    addEmail, updateEmail, deleteEmail, getEmail,
    addVPS, updateVPS, deleteVPS, getVPS,
    addHosting,
    updateHosting,
    deleteHosting,
    getHosting,
    suspendHosting,
    reactivateHosting,
    renewHosting,
    renewHostingWithSchedule,
    addMobileApp, updateMobileApp, deleteMobileApp, getMobileApp, setMobileAppStatus,
    getTotalRevenue, getPaidRevenue, getPendingRevenue, getTotalInvoices,
    getRecentInvoices, getInvoicesByClient, getMonthlyRevenue, getTotalStorageUsed,
    getRecentDomains, getRecentSubscriptions, getRecentWebsites,
    updateEmailPlans: updateEmailPlansPersist,
    updateVpsPlans: updateVpsPlansPersist,
    updateHostingPlans: updateHostingPlansPersist,
    updateCloudHostingPlans: updateCloudHostingPlansPersist,
    mobileCatalog,
    updateMobileCatalog: updateMobileCatalogPersist,
  };

  return <InvoiceContext.Provider value={value}>{children}</InvoiceContext.Provider>;
}

export function useInvoiceData(): InvoiceContextType {
  const context = useContext(InvoiceContext);
  if (context === undefined) {
    throw new Error('useInvoiceData must be used within an InvoiceProvider');
  }
  return context;
}
