/**
 * Core frontend types. Conventions (aligned with prisma/schema.prisma):
 * - DateTime columns are ISO strings here, never Date objects.
 * - Decimal money columns are plain numbers here; convert with
 *   toMoneyNumber at the server boundary, never arithmetic on Decimal.
 * - JSON text columns (exchangeRates, clientIds, emailIds, permissions)
 *   are parsed forms here, never the raw DB string.
 * - Fields marked "not a schema column" are derived or UI-only values
 *   that the mappers fill in; they are never written to the database.
 */
export interface Company {
  id: string;
  name: string;
  ownerName?: string | null;
  logo?: string | null;
  invoiceLogo?: string | null;
  /** Custom invoice email header HTML; `{{placeholders}}` replaced when sending. */
  invoiceEmailHeaderHtml?: string | null;
  /** Custom invoice email body HTML (middle); `{{itemsTableRows}}`, `{{totalsBlock}}`, text placeholders. */
  invoiceEmailBodyHtml?: string | null;
  /** Custom invoice email footer HTML; `{{placeholders}}` replaced when sending. */
  invoiceEmailFooterHtml?: string | null;
  /** Subscription reminder email sections - Settings → Reminder email template. */
  reminderEmailHeaderHtml?: string | null;
  reminderEmailBodyHtml?: string | null;
  reminderEmailFooterHtml?: string | null;
  /** Custom diPencil invoice header & footer fields */
  dipencilLogo?: string | null;
  dipencilSellerName?: string | null;
  dipencilSellerLines?: string | null;
  dipencilFooterLeft?: string | null;
  dipencilFooterRight?: string | null;
  /** Custom Client invoice footer fields */
  clientSellerName?: string | null;
  clientInvoiceFooterLeft?: string | null;
  clientInvoiceFooterRight?: string | null;
  /** App & Company Branding settings (Sidebar, Login, Favicon, Project Name) */
  projectName?: string | null;
  favicon?: string | null;
  loginLogo?: string | null;
  /** Dynamic Email Configuration (Outgoing SMTP & Incoming IMAP/POP3) */
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpEncryption?: 'SSL' | 'TLS' | 'None' | string | null;
  smtpUser?: string | null;
  smtpPass?: string | null;
  /** True when an SMTP password is stored. The value itself is never sent to the client. */
  smtpConfigured?: boolean;
  smtpFromName?: string | null;
  smtpFromEmail?: string | null;
  smtpTimeout?: number | null;
  smtpAuthEnabled?: boolean | null;
  imapProtocol?: 'IMAP' | 'POP3' | string | null;
  imapHost?: string | null;
  imapPort?: number | null;
  imapEncryption?: 'SSL' | 'TLS' | 'None' | string | null;
  imapUser?: string | null;
  imapPass?: string | null;
  /** True when an incoming mailbox password is stored. The value itself is never sent to the client. */
  imapConfigured?: boolean;
  imapMailbox?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  vatNumber?: string | null;
  currency: string;
  taxRate: number;
  /** Parsed from the JSON text column; null when no rates are stored. */
  exchangeRates?: Record<string, number> | null;
  status: 'active' | 'suspended';
  createdAt: string;
  updatedAt?: string;
  /** Derived count, not a schema column. */
  userCount: number;
}

export type SystemCompany = Company;

export interface Client {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  address?: string | null;
  companyName?: string | null;
  createdAt: string;
  updatedAt?: string;
  companyId: string;
  /** Derived from ClientGroup membership; not a schema column. */
  groupId?: string;
  /** System row for diPencil internal invoices; hide from client pickers / lists. */
  isDipencilInternal?: boolean;
}

export interface ClientGroup {
  id: string;
  name: string;
  description?: string | null;
  color?: string | null;
  /** Parsed from the JSON text column. */
  clientIds: string[];
  createdAt: string;
  updatedAt?: string;
  companyId: string;
}

// Invoice line item
export interface InvoiceItem {
  id: string;
  description: string;
  quantity: number;
  price: number;
  discount: number; // percentage
  vat: number; // percentage
  /** Set on persisted rows; absent on unsaved form items. */
  invoiceId?: string;
}

export type InvoiceKind = 'client' | 'dipencil';

// Invoice data
export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  /** Normal client billing vs diPencil company invoices. */
  invoiceKind: InvoiceKind;
  counterpartyName?: string | null;
  counterpartyAddress?: string | null;
  subscriptionId?: string | null;
  /** Derived from the linked subscription; not a schema column on Invoice. */
  serviceType?: 'website' | 'domain' | 'email' | 'vps' | 'hosting' | 'general' | 'mobile_app';
  /** Derived from the linked subscription; not a schema column on Invoice. */
  serviceId?: string;
  /** Derived from the linked subscription; not a schema column on Invoice. */
  serviceName?: string;
  issueDate: string;
  dueDate: string;
  nextBillingDate?: string | null;
  status: 'paid' | 'pending' | 'overdue';
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  currency: string;
  items: InvoiceItem[];
  notes?: string | null;
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  total: number;
  createdAt: string;
  updatedAt: string;
  companyId: string;
}

/** Website / hosting-style billing: recurring or single charge. */
export type WebsiteBillingCycle = 'monthly' | 'yearly' | 'onetime';

// Website data
export interface Website {
  id: string;
  name: string;
  domain: string;
  type: 'wordpress' | 'node' | 'php' | 'html';
  /** Derived from planName / planPrice / billingCycle; not a schema column. */
  plan: {
    name: string;
    price: number;
    billingCycle: WebsiteBillingCycle;
  };
  /** Schema column planName. */
  planName?: string | null;
  /** Schema column planPrice (Decimal in the DB, number here). */
  planPrice?: number;
  /** Schema column billingCycle. */
  billingCycle?: WebsiteBillingCycle;
  storage: number; // in GB
  bandwidth: number; // in GB
  status: 'active' | 'inactive' | 'suspended';
  createdAt: string;
  updatedAt?: string;
  linkedDomain?: string | null;
  /** Optional linked Domain row id. Null when no Domain record is linked. */
  domainId?: string | null;
  /** Schema column renewalDate; null when the website never renews. */
  renewalDate?: string | null;
  clientId: string;
  companyId: string;
  subscriptionId?: string | null;
}

// Domain data
export interface Domain {
  id: string;
  name: string;
  tld: string;
  registrar: string;
  expiryDate: string;
  autoRenew: boolean;
  /** Optional reminder before expiry in days (e.g. 7, 14, 21, 30) */
  reminderDays?: number | null;
  price: number;
  billingCycle: 'monthly' | 'yearly';
  currency?: string;
  status: 'active' | 'expiring' | 'expired' | 'suspended';
  /** Host/service information associated with this domain (optional). Not a schema column; UI-only, never persisted. */
  host?: {
    id?: string;
    type: 'website' | 'email' | 'vps' | 'custom' | 'none';
    name?: string;
    planName?: string;
    price?: number;
  } | null;
  createdAt: string;
  updatedAt?: string;
  /** Derived from expiryDate; not a schema column. */
  renewalDate: string;
  clientId: string;
  subscriptionId?: string | null;
  /** Derived from expiryDate; not a schema column. */
  nextInvoiceDate: string;
  /** Hosting this domain lives on (same client). Null when not hosted by us. */
  hostingId?: string | null;
  /** "internal" = with us / hosted by us; "external" = registered elsewhere. */
  hostingType?: 'internal' | 'external';
  /** Not a schema column; UI-only, never persisted. */
  planName: string;
  /** Derived from the linked subscription's planId column; UI-only. */
  planId?: string | null;
  /** Not a schema column; UI-only, never persisted. */
  dnsRecords?: DomainDNSRecord[];
  /** Parsed from the JSON text column; empty when none are stored. */
  nameservers: string[];
  /** Derived in-session links; not a schema column, never persisted. */
  linkedServices: DomainLinkedServices;
  notes?: string | null;
  companyId: string;
}

export interface EmailPlan {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  maxMailboxes: number;
  storage: number; 
  emailsPerDay: number | string;
  features: string[];
  isPopular?: boolean;
}

// Email account data
export interface Email {
  id: string;
  name: string;
  domain: string;
  storage: number; // in GB
  status: 'active' | 'suspended' | 'expired';
  createdAt: string;
  updatedAt?: string;
  /** Derived from price / billingCycle; not a schema column. */
  plan: {
    price: number;
    billingCycle: 'monthly' | 'yearly';
  };
  /** Schema column price (Decimal in the DB, number here). */
  price?: number;
  /** Schema column currency. */
  currency?: string;
  /** Schema column billingCycle. */
  billingCycle?: 'monthly' | 'yearly';
  /** Schema column expiryDate; null when it never expires. */
  expiryDate?: string | null;
  /** Derived from expiryDate; not a schema column. */
  renewalDate?: string | null;
  /** Linked Domain row id. The domain string is derived from it. */
  domainId?: string | null;
  clientId: string;
  companyId: string;
  subscriptionId?: string | null;
}

export interface DomainDNSRecord {
  id: string;
  type: 'A' | 'CNAME' | 'MX' | 'TXT';
  host: string;
  value: string;
  ttl: string;
}

export interface DomainLinkedServices {
  websiteIds: string[];
  emailIds: string[];
  vpsIds: string[];
}

export interface VPSPlan {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  cpu: number; // cores
  ram: number; // in GB
  storage: number; // in GB
  bandwidth: string;
  features: string[];
  isPopular?: boolean;
}

// VPS data
export interface VPS {
  id: string;
  name: string;
  status: 'active' | 'expiring' | 'expired' | 'suspended';
  ram: number; // in GB
  storage: number; // in GB
  cpu: number; // cores
  planName: string;
  price: number;
  /** Schema column currency. */
  currency?: string;
  billingCycle: 'monthly' | 'yearly';
  createdAt: string;
  updatedAt?: string;
  /** Derived from expiryDate; not a schema column. */
  renewalDate?: string | null;
  /** Schema column expiryDate; null when it never expires. */
  expiryDate?: string | null;
  clientId: string;
  companyId: string;
  subscriptionId?: string | null;
  /** Optional linked Domain row id. */
  domainId?: string | null;
  notes?: string | null;
}

export interface Hosting {
  id: string;
  name: string;
  clientId: string;
  /** Linked Domain row id; null when no Domain record is linked. */
  domainId?: string | null;
  type: 'web' | 'node' | 'wordpress' | 'cloud';
  planName: string;
  price: number;
  currency?: string;
  billingCycle: 'monthly' | 'yearly';
  status: 'active' | 'suspended' | 'expired';
  /** Schema column expiryDate; null when it never expires. */
  expiryDate?: string | null;
  createdAt: string;
  updatedAt?: string;
  subscriptionId?: string | null;
  /** Parsed from the JSON text column; empty resources when none are stored. */
  resources: {
    cpu: string;
    ram: string;
    storage: string;
    bandwidth: string;
  };
  /** Derived in-session links; not a schema column, never persisted. */
  linkedServices: {
    emailIds: string[];
    vpsIds: string[];
  };
  companyId: string;
  /** Provider control panel URL (cPanel, Plesk, etc.), if set. */
  panelUrl?: string | null;
}

export interface HostingPlan {
  id: string;
  name: string;
  type: Hosting['type'];
  originalPrice?: { monthly: number; yearly: number };
  price: {
    monthly: number;
    yearly: number;
  };
  discount?: number;
  freeMonths?: number;
  resources: Hosting['resources'];
  features: string[];
  isPopular?: boolean;
}

export interface CloudHostingPlan {
  id: string;
  name: string;
  subtitle?: string;
  type: 'cloud';
  originalPrice?: { monthly: number; yearly: number };
  price: { monthly: number; yearly: number };
  discount?: number;
  freeMonths?: number;
  resources: {
    cpu: string;
    ram: string;
    storage: string;
    bandwidth: string;
    inodes?: string;
    phpWorkers?: string;
    websites?: string;
    nodeApps?: string;
    accessSharing?: boolean;
  };
  features: string[];
  isPopular?: boolean;
}

// Mobile Application data
export type MobileAppType = 'android' | 'ios' | 'windows';
export type MobileAppFramework =
  | 'flutter'
  | 'react_native'
  | 'kotlin'
  | 'swift'
  | 'java'
  | 'dart'
  | 'python'
  | 'nodejs'
  | 'native';
export type MobileAppStatus = 'development' | 'live' | 'suspended' | 'expired' | 'active';
export type MobileAppPlan = 'basic' | 'pro' | 'enterprise';

export interface MobileApp {
  id: string;
  name: string;
  appType: MobileAppType;
  framework: MobileAppFramework;
  description?: string | null;
  status: MobileAppStatus;
  plan: MobileAppPlan;
  /** Option B: custom plan name; display falls back to the tier when unset. */
  planName?: string | null;
  price: number;
  billingCycle: 'monthly' | 'yearly';
  autoRenew: boolean;
  expiryDate?: string | null;
  // Linked service IDs
  /** Real FK to Domain (batch: services unification). */
  domainId?: string | null;
  hostingId?: string | null;
  vpsId?: string | null;
  /** Parsed from the JSON text column. */
  emailIds: string[];
  clientId: string;
  companyId: string;
  subscriptionId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Subscription {
  id: string;
  clientId: string;
  serviceType: 'website' | 'vps' | 'email' | 'domain' | 'hosting' | 'mobile_app';
  serviceName?: string | null; // e.g. dipencil.com / VPS-01
  serviceId: string;
  planName?: string | null;
  /** Schema column planId: stable catalogue plan id, when the plan came from a catalogue. */
  planId?: string | null;
  billingCycle: 'monthly' | 'yearly';
  price: number;
  /** Your cost from the vendor - internal / Financial Summary only; never invoiced */
  providerPrice?: number | null;
  currency: string;
  startDate: string;
  /** Schema column endDate. Renamed from expiryDate in B13; the schema has no expiryDate column. */
  endDate: string;
  /** Not a schema column; UI-only, never persisted. */
  nextInvoiceDate?: string;
  autoRenew: boolean;
  status: 'active' | 'expired' | 'suspended' | 'cancelled';
  /** Not a schema column; last generated invoice id, UI-only. */
  invoiceId?: string; // Last generated invoice
  notes?: string | null;
  companyId: string;
  /** Optional domain linked to this subscription (for manual subscriptions) */
  domainId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}





export type PermissionAction = 'view' | 'create' | 'edit' | 'delete';
export type PermissionModule = 'dashboard' | 'clients' | 'domains' | 'hosting' | 'emails' | 'vps' | 'websites' | 'mobile_apps' | 'billing' | 'pencil_invoices' | 'users' | 'companies' | 'roles';

export interface ModulePermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
}

export interface Role {
  id: string;
  name: string;
  description?: string | null;
  /** Parsed from the JSON text column. */
  permissions: Record<PermissionModule, ModulePermissions>;
  companyId: string;
  /** Derived count, not a schema column. */
  userCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface User {
  id: string;
  name: string;
  username: string;
  email: string;
  password?: string;
  roleId: string;
  companyId: string;
  status: 'active' | 'disabled';
  /** True while the account still uses a published/bootstrap password. */
  mustChangePassword?: boolean;
  lastLogin?: string | null;
  lastLogoutAt?: string | null;
  lastNotificationCheck?: string | null;
  lastNotificationClearCheck?: string | null;
  avatar?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface Payment {
  id: string;
  clientId: string;
  /** Joined from the client row; not a schema column on Payment. */
  clientName: string;
  invoiceId: string;
  /** Joined from the invoice row; not a schema column on Payment. */
  invoiceNumber: string;
  amount: number;
  currency: string;
  method: 'card' | 'bank_transfer' | 'paypal' | 'cash';
  date: string;
  status: 'completed' | 'failed' | 'refunded';
  notes?: string | null;
  companyId: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Reminder send log. clientId is a plain id with no relation in the schema. */
export interface ReminderLog {
  id: string;
  companyId: string;
  clientId: string;
  serviceType: 'domain' | 'hosting' | 'vps' | 'email' | 'website' | 'mobile_app';
  serviceId: string;
  serviceName: string;
  daysLeft: number;
  sentAt: string;
}

/** Business email draft / sent record (quotations, contracts, project mail). */
export interface BusinessEmail {
  id: string;
  companyId: string;
  clientId?: string | null;
  type: 'quotation' | 'contract' | 'project_start' | 'custom';
  subject: string;
  body: string;
  status: 'draft' | 'sent';
  sentAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Website migration job. password is AES-256-CBC encrypted in the DB. */
export interface WebsiteMigration {
  id: string;
  sourceIp: string;
  port: number;
  username: string;
  password: string;
  type: string;
  status: string;
  /** JSON array of { time, message, level } stored as text. */
  logs: string;
  /** Data size; Decimal in the DB, number here. */
  dataSize: number;
  notes?: string | null;
  errorMessage?: string | null;
  companyId: string;
  createdAt: string;
  updatedAt: string;
}

export interface DomainSubscription {
  id: string;
  domainId: string;
  clientId: string;
  type: 'domain';
  planName: string;
  billingCycle: 'yearly';
  price: number;
  startDate: string;
  expiryDate: string;
  nextInvoiceDate: string;
  autoRenew: boolean;
  status: 'active' | 'expired' | 'suspended';
  source: 'registration' | 'transfer' | 'renewal';
  invoiceId?: string;
}

export interface DomainTransfer {
  id: string;
  domainName: string;
  tld: string;
  clientId: string;
  companyId?: string;
  previousProvider: string;
  transferDate: string;
  expiryDate?: string | null;
  /** Not a schema column; UI-only, never persisted (mapper defaults to 12). */
  subscriptionDuration: 12 | 24;
  price: number;
  status: 'pending' | 'completed' | 'failed';
  autoRenew: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt?: string;
  /** Domain created when the transfer completed; set server-side by
   * completeDomainTransfer and persisted in the schema. Undefined until then. */
  domainId?: string;
}

// Generic Service interface for linking to invoices
export interface Service {
  id: string;
  type: 'website' | 'domain' | 'email' | 'vps' | 'hosting' | 'mobile_app';
  serviceId: string; // References the actual ID of website/domain/email/vps
  name: string;
  price: number;
  billingCycle: 'monthly' | 'yearly';
  status: string;
}

// API Response types
export interface APIResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// ─── Editable plan catalogues (Company.planCatalogs JSON) ────────────────────

export type PlanCatalogKind = 'hosting' | 'cloud' | 'vps' | 'email' | 'mobile';

export interface MobileTierCatalogEntry {
  name: string;
  monthly: number;
  yearly: number;
}

export interface MobileCatalog {
  tiers: Record<string, MobileTierCatalogEntry>;
}

export interface PlanCatalogs {
  hosting?: HostingPlan[];
  cloud?: CloudHostingPlan[];
  vps?: VPSPlan[];
  email?: EmailPlan[];
  mobile?: MobileCatalog;
}
