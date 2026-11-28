/**
 * Shared zod validation for server actions (audit item B2).
 *
 * One module holds every create/update schema so the rules live in a single
 * place and every action validates the same way: guard first, then validate,
 * then write. A failed validation returns the existing
 * `{ success: false, error }` shape with a field-level message, and nothing
 * is written to the database.
 *
 * Rules enforced here are only what is clearly invalid: required fields
 * present, correct types, valid emails, ports 1-65535, amounts >= 0,
 * currencies within the panel's 7, valid dates, enums limited to their
 * allowed values, and sane string lengths. No business rule the audit does
 * not state is invented here.
 *
 * Money fields are Prisma Decimal at the database layer. These schemas
 * validate the plain numbers the actions receive; Decimal coercion at
 * arithmetic and call sites follows docs/tasks/panel-fix-money/verify-after-run.md
 * and is unchanged by this module.
 */
import { z } from 'zod';
import { CURRENCIES } from '@/lib/core/constants';

/** True when every value is a non-empty id string. */
export function areValidIds(...values: unknown[]): boolean {
  return values.every((value) => idSchema.safeParse(value).success);
}

/** First validation issue, as a plain message. Matches the existing payments.ts style. */
export function firstIssueMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid input';
}

// ─── Shared primitives ────────────────────────────────────────────────────────

// One source of truth: the master list in lib/core/constants (the UI and
// the exchange-rates route read the same list). Kept under this name so
// existing imports across the actions do not change.
export const SUPPORTED_CURRENCIES = CURRENCIES;

export const currencySchema = z.enum(SUPPORTED_CURRENCIES);
export const optionalCurrencySchema = currencySchema.optional();

/** Prisma cuid ids are short strings; 64 leaves room while rejecting garbage. */
export const idSchema = z.string().trim().min(1, 'Invalid reference').max(64);
export const optionalIdSchema = idSchema.optional();
/**
 * Optional foreign-key link that may be cleared: null or an empty string both
 * mean "no link" and are handled by the action, exactly as before.
 */
export const nullableIdSchema = z.string().trim().max(64).nullable().optional();

/** Pair of ids every id-scoped mutation takes. */
export const idPairSchema = z.object({ id: idSchema, companyId: idSchema });

export const moneySchema = z
  .number()
  .finite('Amount must be a valid number')
  .min(0, 'Amount cannot be negative')
  .max(1_000_000_000, 'Amount is too large');
export const optionalMoneySchema = moneySchema.optional();
export const nullableOptionalMoneySchema = moneySchema.nullable().optional();

/** Percent values (tax rate, invoice item discount / VAT). */
export const percentSchema = z
  .number()
  .finite('Value must be a valid number')
  .min(0, 'Value cannot be negative')
  .max(100, 'Value cannot exceed 100');
export const optionalPercentSchema = percentSchema.optional();

export const nonNegativeIntSchema = z
  .number()
  .int('Value must be a whole number')
  .min(0, 'Value cannot be negative')
  .max(1_000_000_000, 'Value is too large');
export const optionalNonNegativeIntSchema = nonNegativeIntSchema.optional();

export const portSchema = z
  .number()
  .int('Port must be a whole number')
  .min(1, 'Port must be between 1 and 65535')
  .max(65535, 'Port must be between 1 and 65535');
export const optionalPortSchema = portSchema.optional();

function isValidDateValue(value: string | Date): boolean {
  const d = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(d.getTime());
}

/** A date supplied as an ISO string or a Date object. Must parse to a real date. */
export const dateInputSchema = z
  .union([z.string().trim().min(1, 'Invalid date'), z.date()])
  .refine(isValidDateValue, { message: 'Invalid date' });
export const optionalDateInputSchema = dateInputSchema.optional();
export const nullableOptionalDateInputSchema = dateInputSchema.nullable().optional();

export const emailSchema = z.string().trim().email('Invalid email address').max(254);
export const optionalEmailSchema = emailSchema.optional();
/**
 * An email field that may be left blank to mean "unset": blank passes,
 * anything else must be a valid email address.
 */
export const blankableEmailSchema = z
  .string()
  .trim()
  .max(254)
  .optional()
  .refine((v) => v === undefined || v === '' || emailSchema.safeParse(v).success, {
    message: 'Invalid email address',
  });
export const nullableBlankableEmailSchema = blankableEmailSchema.nullable();

/** CC lists: at most 10 valid addresses. */
export const emailListSchema = z.array(emailSchema).max(10, 'Too many CC addresses');

export const nonEmptyString = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);
export const optionalTextSchema = (max = 10000) => z.string().max(max).optional();

/** A password value must be present and not blank. Strength rules are audit item B3, not B2. */
export const nonBlankPasswordSchema = (label: string) =>
  z
    .string()
    .min(1, `${label} is required`)
    .max(128, `${label} is too long`)
    .refine((v) => v.trim() !== '', { message: `${label} is required` });

/** A password being set (create, admin reset, or self-service change) must be at least 8 characters. */
export const strongPasswordSchema = (label: string) =>
  z
    .string()
    .min(8, `${label} must be at least 8 characters`)
    .max(128, `${label} is too long`)
    .refine((v) => v.trim() !== '', { message: `${label} is required` });

// ─── Enums (values taken from prisma/schema.prisma comments and lib/core/types.ts) ──

export const billingCycleSchema = z.enum(['monthly', 'yearly']);
/** Websites also bill once ('onetime'); subscriptions created for them carry it through. */
export const websiteBillingCycleSchema = z.enum(['monthly', 'yearly', 'onetime']);
export const serviceTypeSchema = z.enum(['domain', 'hosting', 'vps', 'email', 'website', 'mobile_app']);
export const invoiceStatusSchema = z.enum(['pending', 'paid', 'overdue']);
export const invoicePaymentStatusSchema = z.enum(['unpaid', 'partial', 'paid']);
export const subscriptionStatusSchema = z.enum(['active', 'cancelled', 'expired', 'suspended']);
export const domainStatusSchema = z.enum(['active', 'expiring', 'expired', 'suspended']);
export const hostingStatusSchema = z.enum(['active', 'suspended', 'expired']);
export const vpsStatusSchema = z.enum(['active', 'expiring', 'expired', 'suspended']);
export const emailStatusSchema = z.enum(['active', 'suspended', 'expired']);
export const websiteStatusSchema = z.enum(['active', 'inactive', 'suspended']);
export const mobileAppStatusSchema = z.enum(['development', 'live', 'suspended', 'expired', 'active']);
export const transferStatusSchema = z.enum(['pending', 'completed', 'failed']);
export const hostingTypeSchema = z.enum(['web', 'wordpress', 'cloud', 'node']);
export const websiteTypeSchema = z.enum(['wordpress', 'node', 'php', 'html']);
export const mobileAppTypeSchema = z.enum(['android', 'ios', 'windows']);
export const mobileAppFrameworkSchema = z.enum([
  'flutter',
  'react_native',
  'kotlin',
  'swift',
  'java',
  'dart',
  'python',
  'nodejs',
  'native',
]);
export const mobileAppPlanSchema = z.enum(['basic', 'pro', 'enterprise']);
export const businessEmailTypeSchema = z.enum(['quotation', 'contract', 'project_start', 'custom']);
export const userStatusSchema = z.enum(['active', 'disabled']);
export const companyStatusSchema = z.enum(['active', 'suspended']);
export const mailEncryptionSchema = z.enum(['SSL', 'TLS', 'None']);
export const imapProtocolSchema = z.enum(['IMAP', 'POP3']);
/**
 * Payment methods, settled to one canonical set: card, cash,
 * bank_transfer, paypal. This matches lib/core/types.ts Payment.method
 * and the Record Payment dialog. The old dialog value 'bank' is a legacy
 * spelling of bank_transfer: the payment actions normalize it before
 * validation, so it never reaches the database again.
 */
export const paymentMethodSchema = z.enum(['card', 'cash', 'bank_transfer', 'paypal']);

// ─── Renewal schedules (shared by subscriptions, domains and hosting) ────────

const scheduleDateSchema = z
  .string()
  .trim()
  .min(1, 'Invalid date(s)')
  .refine((v) => !Number.isNaN(new Date(v).getTime()), { message: 'Invalid date(s)' });

export const renewalScheduleSchema = z
  .object({
    billingCycle: billingCycleSchema,
    issueDate: scheduleDateSchema,
    dueDate: scheduleDateSchema,
    expiryDate: scheduleDateSchema,
  })
  .refine((v) => new Date(v.expiryDate).getTime() > new Date(v.issueDate).getTime(), {
    message: 'Expiry date must be after issue date',
  });

// ─── Auth ─────────────────────────────────────────────────────────────────────

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Please enter your username/email and password.').max(254),
  password: z
    .string()
    .min(1, 'Please enter your username/email and password.')
    .max(128)
    .refine((v) => v.trim() !== '', { message: 'Please enter your username/email and password.' }),
  remember: z.boolean(),
});

export const updateAccountSchema = z.object({
  name: nonEmptyString('Name').optional(),
  username: z.string().trim().min(1, 'Username is required').max(100).optional(),
  email: emailSchema.optional(),
  avatar: z.string().max(5000000).optional(),
  currentPassword: nonBlankPasswordSchema('Current password').optional(),
  newPassword: strongPasswordSchema('New password').optional(),
});

// ─── Users and roles ──────────────────────────────────────────────────────────

export const createUserSchema = z.object({
  name: nonEmptyString('Name'),
  username: z.string().trim().min(1, 'Username is required').max(100),
  email: emailSchema,
  password: strongPasswordSchema('Password'),
  avatar: z.string().max(5000000).optional(),
  roleId: idSchema,
  companyId: idSchema,
  status: userStatusSchema.optional(),
});

export const updateUserSchema = z.object({
  name: nonEmptyString('Name').optional(),
  username: z.string().trim().min(1, 'Username is required').max(100).optional(),
  email: emailSchema.optional(),
  password: strongPasswordSchema('Password').optional(),
  avatar: z.string().max(5000000).optional(),
  roleId: optionalIdSchema,
  status: userStatusSchema.optional(),
  lastLogin: optionalDateInputSchema,
});

function isPermissionsJson(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.every((entry) => typeof entry === 'string' && entry.trim() !== '');
    }
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

export const permissionsSchema = z
  .string()
  .max(100000, 'Permissions are too long')
  .refine(isPermissionsJson, { message: 'Permissions must be valid JSON' });

export const createRoleSchema = z.object({
  name: nonEmptyString('Role name'),
  description: z.string().trim().max(5000).optional(),
  permissions: permissionsSchema,
  companyId: idSchema,
});

export const updateRoleSchema = z.object({
  name: nonEmptyString('Role name').optional(),
  description: z.string().trim().max(5000).optional(),
  permissions: permissionsSchema.optional(),
});

// ─── Company ──────────────────────────────────────────────────────────────────

function isValidExchangeRatesJson(value: string): boolean {
  if (value.trim() === '') return true;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    return Object.entries(parsed as Record<string, unknown>).every(
      ([key, val]) =>
        (SUPPORTED_CURRENCIES as readonly string[]).includes(key) &&
        typeof val === 'number' &&
        Number.isFinite(val) &&
        val >= 0,
    );
  } catch {
    return false;
  }
}

export const exchangeRatesSchema = z
  .string()
  .max(10000, 'Exchange rates are too long')
  .refine(isValidExchangeRatesJson, {
    message: 'Exchange rates must be JSON mapping currencies to non-negative numbers',
  });

const companyFields = {
  name: nonEmptyString('Company name'),
  ownerName: z.string().trim().max(200).optional(),
  email: blankableEmailSchema,
  phone: z.string().trim().max(50).optional(),
  address: z.string().trim().max(5000).optional(),
  vatNumber: z.string().trim().max(100).optional(),
  logo: z.string().max(5000000).optional(),
  invoiceLogo: z.string().max(5000000).optional(),
  invoiceEmailHeaderHtml: z.string().max(1000000).nullable().optional(),
  invoiceEmailBodyHtml: z.string().max(1000000).nullable().optional(),
  invoiceEmailFooterHtml: z.string().max(1000000).nullable().optional(),
  reminderEmailHeaderHtml: z.string().max(1000000).nullable().optional(),
  reminderEmailBodyHtml: z.string().max(1000000).nullable().optional(),
  reminderEmailFooterHtml: z.string().max(1000000).nullable().optional(),
  dipencilLogo: z.string().max(5000000).nullable().optional(),
  dipencilSellerName: z.string().trim().max(500).nullable().optional(),
  dipencilSellerLines: z.string().trim().max(5000).nullable().optional(),
  dipencilFooterLeft: z.string().trim().max(5000).nullable().optional(),
  dipencilFooterRight: z.string().trim().max(5000).nullable().optional(),
  clientInvoiceFooterLeft: z.string().trim().max(5000).nullable().optional(),
  clientInvoiceFooterRight: z.string().trim().max(5000).nullable().optional(),
  clientSellerName: z.string().trim().max(500).nullable().optional(),
  projectName: z.string().trim().max(200).nullable().optional(),
  favicon: z.string().max(5000000).nullable().optional(),
  loginLogo: z.string().max(5000000).nullable().optional(),
  smtpHost: z.string().trim().max(500).nullable().optional(),
  smtpPort: optionalPortSchema.nullable(),
  smtpEncryption: mailEncryptionSchema.nullable().optional(),
  smtpUser: z.string().trim().max(500).nullable().optional(),
  smtpPass: z.string().max(1000).nullable().optional(),
  smtpFromName: z.string().trim().max(500).nullable().optional(),
  smtpFromEmail: nullableBlankableEmailSchema,
  smtpTimeout: z
    .number()
    .int('Timeout must be a whole number')
    .min(1, 'Timeout must be at least 1 second')
    .max(300, 'Timeout cannot exceed 300 seconds')
    .nullable()
    .optional(),
  smtpAuthEnabled: z.boolean().nullable().optional(),
  imapProtocol: imapProtocolSchema.nullable().optional(),
  imapHost: z.string().trim().max(500).nullable().optional(),
  imapPort: optionalPortSchema.nullable(),
  imapEncryption: mailEncryptionSchema.nullable().optional(),
  imapUser: z.string().trim().max(500).nullable().optional(),
  imapPass: z.string().max(1000).nullable().optional(),
  imapMailbox: z.string().trim().max(200).nullable().optional(),
  currency: currencySchema.optional(),
  taxRate: percentSchema.optional(),
  exchangeRates: exchangeRatesSchema.optional(),
  status: companyStatusSchema.optional(),
};

export const createCompanySchema = z.object(companyFields);
export const updateCompanySchema = z.object(companyFields).partial();

// ─── Clients ──────────────────────────────────────────────────────────────────

export const createClientSchema = z.object({
  name: nonEmptyString('Client name'),
  email: emailSchema,
  phone: z.string().trim().max(50).optional(),
  address: z.string().trim().max(5000).optional(),
  companyName: z.string().trim().max(500).optional(),
  companyId: idSchema,
});

export const updateClientSchema = z.object({
  name: nonEmptyString('Client name').optional(),
  email: emailSchema.optional(),
  phone: z.string().trim().max(50).optional(),
  address: z.string().trim().max(5000).optional(),
  companyName: z.string().trim().max(500).optional(),
  companyId: idSchema.optional(),
});

export const createClientGroupSchema = z.object({
  name: nonEmptyString('Group name'),
  description: z.string().trim().max(5000).optional(),
  color: z.string().trim().max(32).optional(),
  companyId: idSchema,
});

function isClientIdsJson(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'string');
  } catch {
    return false;
  }
}

export const updateClientGroupSchema = z.object({
  name: nonEmptyString('Group name').optional(),
  description: z.string().trim().max(5000).optional(),
  color: z.string().trim().max(32).optional(),
  clientIds: z
    .string()
    .max(100000, 'Client list is too long')
    .refine(isClientIdsJson, { message: 'Client list must be a JSON array of ids' })
    .optional(),
});

// ─── Invoices and payments ─────────────────────────────────────────────────────

export const invoiceItemSchema = z.object({
  description: nonEmptyString('Item description', 1000),
  quantity: z
    .number()
    .int('Quantity must be a whole number')
    .min(1, 'Quantity must be at least 1')
    .max(1000000, 'Quantity is too large'),
  price: moneySchema,
  discount: optionalPercentSchema,
  vat: optionalPercentSchema,
});

export const createInvoiceSchema = z.object({
  clientId: idSchema,
  companyId: idSchema,
  subscriptionId: optionalIdSchema,
  issueDate: optionalDateInputSchema,
  dueDate: dateInputSchema,
  nextBillingDate: nullableOptionalDateInputSchema,
  currency: optionalCurrencySchema,
  notes: optionalTextSchema(10000),
  items: z.array(invoiceItemSchema).min(1, 'At least one invoice item is required').max(200),
  invoiceKind: z.enum(['client', 'dipencil']).optional(),
  counterpartyName: z.string().trim().max(2000).nullable().optional(),
  counterpartyAddress: z.string().trim().max(5000).nullable().optional(),
});

export const updateInvoiceSchema = z.object({
  clientId: optionalIdSchema,
  subscriptionId: z.string().trim().max(64).nullable().optional(),
  currency: optionalCurrencySchema,
  status: invoiceStatusSchema.optional(),
  paymentStatus: invoicePaymentStatusSchema.optional(),
  notes: z.string().trim().max(10000).nullable().optional(),
  issueDate: optionalDateInputSchema,
  dueDate: optionalDateInputSchema,
  nextBillingDate: nullableOptionalDateInputSchema,
  counterpartyName: z.string().trim().max(2000).nullable().optional(),
  counterpartyAddress: z.string().trim().max(5000).nullable().optional(),
  items: z.array(invoiceItemSchema).max(200).optional(),
});

export const markInvoiceAsPaidSchema = z.object({
  id: idSchema,
  companyId: idSchema,
  method: paymentMethodSchema,
  notes: z.string().trim().max(2000).optional(),
});

export const sendInvoiceEmailSchema = z.object({
  invoiceId: idSchema,
  companyId: idSchema,
  cc: emailListSchema.optional(),
});

// ─── Subscriptions ────────────────────────────────────────────────────────────

export const createSubscriptionSchema = z.object({
  serviceType: serviceTypeSchema,
  serviceId: z.string().trim().max(64).optional(),
  serviceName: z.string().trim().max(200).optional(),
  planName: z.string().trim().max(200).optional(),
  planId: z.string().trim().max(64).nullable().optional(),
  price: moneySchema,
  providerPrice: nullableOptionalMoneySchema,
  currency: optionalCurrencySchema,
  billingCycle: websiteBillingCycleSchema,
  startDate: optionalDateInputSchema,
  endDate: dateInputSchema,
  autoRenew: z.boolean().optional(),
  notes: optionalTextSchema(10000),
  domainId: optionalIdSchema,
  clientId: idSchema,
  companyId: idSchema,
});

export const updateSubscriptionSchema = z.object({
  clientId: optionalIdSchema,
  serviceType: serviceTypeSchema.optional(),
  serviceId: z.string().trim().max(64).optional(),
  serviceName: z.string().trim().max(200).optional(),
  planName: z.string().trim().max(200).optional(),
  planId: z.string().trim().max(64).nullable().optional(),
  price: optionalMoneySchema,
  providerPrice: nullableOptionalMoneySchema,
  currency: optionalCurrencySchema,
  billingCycle: websiteBillingCycleSchema.optional(),
  startDate: optionalDateInputSchema,
  endDate: optionalDateInputSchema,
  autoRenew: z.boolean().optional(),
  status: subscriptionStatusSchema.optional(),
  notes: optionalTextSchema(10000),
});

// ─── Domains ──────────────────────────────────────────────────────────────────

export const createDomainSchema = z.object({
  name: nonEmptyString('Domain name'),
  tld: nonEmptyString('Domain extension', 64),
  registrar: nonEmptyString('Registrar'),
  expiryDate: dateInputSchema,
  autoRenew: z.boolean().optional(),
  // Same shape as updateDomainSchema: callers pass either a JSON string
  // or a string array (see createDomain, which normalises both).
  nameservers: z.union([z.string().max(10000), z.array(z.string().max(500)).max(100)]).optional(),
  notes: optionalTextSchema(10000),
  reminderDays: z
    .number()
    .int('Reminder days must be a whole number')
    .min(0, 'Reminder days cannot be negative')
    .max(3650, 'Reminder days are too large')
    .optional(),
  clientId: idSchema,
  companyId: idSchema,
  price: moneySchema,
  currency: optionalCurrencySchema,
  planName: z.string().trim().max(200).optional(),
  hostingId: nullableIdSchema,
  hostingType: z.enum(['internal', 'external']).optional(),
});

export const updateDomainSchema = z
  .object({
    name: nonEmptyString('Domain name'),
    tld: nonEmptyString('Domain extension', 64),
    registrar: nonEmptyString('Registrar'),
    expiryDate: dateInputSchema,
    autoRenew: z.boolean(),
    status: domainStatusSchema,
    nameservers: z.union([z.string().max(10000), z.array(z.string().max(500)).max(100)]),
    notes: optionalTextSchema(10000),
    reminderDays: z
      .number()
      .int('Reminder days must be a whole number')
      .min(0, 'Reminder days cannot be negative')
      .max(3650, 'Reminder days are too large'),
    clientId: idSchema,
    price: moneySchema,
    currency: currencySchema,
    billingCycle: billingCycleSchema,
    hostingId: nullableIdSchema,
    hostingType: z.enum(['internal', 'external']),
  })
  .partial();

// ─── Hosting ──────────────────────────────────────────────────────────────────

export const createHostingSchema = z.object({
  name: nonEmptyString('Hosting name'),
  type: hostingTypeSchema,
  planName: nonEmptyString('Plan name'),
  expiryDate: optionalDateInputSchema,
  resources: z.string().max(100000).optional(),
  clientId: idSchema,
  companyId: idSchema,
  price: moneySchema,
  currency: optionalCurrencySchema,
  billingCycle: billingCycleSchema,
  taxRate: optionalPercentSchema,
  domainId: nullableIdSchema,
  panelUrl: z.string().trim().max(2048).nullable().optional(),
});

export const updateHostingSchema = z
  .object({
    name: nonEmptyString('Hosting name'),
    type: hostingTypeSchema,
    planName: nonEmptyString('Plan name'),
    status: hostingStatusSchema,
    expiryDate: dateInputSchema,
    resources: z.union([z.string().max(100000), z.record(z.string(), z.unknown())]),
    price: moneySchema,
    billingCycle: billingCycleSchema,
    currency: currencySchema,
    domainId: nullableIdSchema,
    panelUrl: z.string().trim().max(2048).nullable(),
  })
  .partial();

// ─── VPS ──────────────────────────────────────────────────────────────────────

const resourceIntSchema = (label: string, max: number) =>
  z
    .number()
    .int(`${label} must be a whole number`)
    .min(0, `${label} cannot be negative`)
    .max(max, `${label} is too large`);

export const createVpsSchema = z.object({
  name: nonEmptyString('VPS name'),
  planName: nonEmptyString('Plan name'),
  ram: resourceIntSchema('RAM', 1000000),
  storage: resourceIntSchema('Storage', 1000000),
  cpu: resourceIntSchema('CPU', 1024),
  expiryDate: optionalDateInputSchema,
  notes: optionalTextSchema(10000),
  clientId: idSchema,
  companyId: idSchema,
  price: moneySchema,
  currency: optionalCurrencySchema,
  billingCycle: billingCycleSchema,
  taxRate: optionalPercentSchema,
  domainId: nullableIdSchema,
});

export const updateVpsSchema = z
  .object({
    name: nonEmptyString('VPS name'),
    planName: nonEmptyString('Plan name'),
    ram: resourceIntSchema('RAM', 1000000),
    storage: resourceIntSchema('Storage', 1000000),
    cpu: resourceIntSchema('CPU', 1024),
    status: vpsStatusSchema,
    expiryDate: dateInputSchema,
    notes: optionalTextSchema(10000),
    domainId: nullableIdSchema,
  })
  .partial();

// ─── Email service ────────────────────────────────────────────────────────────

export const createEmailServiceSchema = z.object({
  name: nonEmptyString('Email name'),
  domain: z.string().trim().max(500).optional(),
  storage: resourceIntSchema('Storage', 1000000),
  expiryDate: optionalDateInputSchema,
  clientId: idSchema,
  companyId: idSchema,
  price: moneySchema,
  planId: z.string().trim().max(64).nullable().optional(),
  currency: optionalCurrencySchema,
  billingCycle: billingCycleSchema,
  planName: z.string().trim().max(200).optional(),
  taxRate: optionalPercentSchema,
  domainId: idSchema,
});

export const updateEmailServiceSchema = z
  .object({
    name: nonEmptyString('Email name'),
    domain: z.string().trim().max(500),
    domainId: nullableIdSchema,
    storage: resourceIntSchema('Storage', 1000000),
    status: emailStatusSchema,
    expiryDate: dateInputSchema,
  })
  .partial();

// ─── Websites ─────────────────────────────────────────────────────────────────

export const createWebsiteSchema = z
  .object({
    name: nonEmptyString('Website name'),
    domain: z.string().trim().max(500).optional(),
    type: websiteTypeSchema,
    storage: optionalNonNegativeIntSchema,
    bandwidth: optionalNonNegativeIntSchema,
    linkedDomain: z.string().trim().max(500).optional(),
    domainId: nullableIdSchema,
    clientId: idSchema,
    companyId: idSchema,
    planName: nonEmptyString('Plan name'),
    planPrice: moneySchema,
    billingCycle: websiteBillingCycleSchema,
    currency: optionalCurrencySchema,
    taxRate: optionalPercentSchema,
  })
  .refine(
    (v) =>
      (v.domainId != null && v.domainId.trim() !== '') ||
      (v.domain != null && v.domain.trim() !== ''),
    { message: 'Domain is required when no linked domain is selected' },
  );

export const updateWebsiteSchema = z
  .object({
    name: nonEmptyString('Website name'),
    domain: z.string().trim().max(500),
    type: websiteTypeSchema,
    storage: nonNegativeIntSchema,
    bandwidth: nonNegativeIntSchema,
    status: websiteStatusSchema,
    linkedDomain: z.string().trim().max(500),
    planName: nonEmptyString('Plan name'),
    planPrice: moneySchema,
    billingCycle: websiteBillingCycleSchema,
    renewalDate: nullableOptionalDateInputSchema,
    domainId: nullableIdSchema,
  })
  .partial();

// ─── Mobile apps ──────────────────────────────────────────────────────────────

export const createMobileAppSchema = z.object({
  name: nonEmptyString('App name'),
  appType: mobileAppTypeSchema,
  framework: mobileAppFrameworkSchema.optional(),
  description: optionalTextSchema(10000),
  plan: mobileAppPlanSchema,
  planName: optionalTextSchema(120),
  price: moneySchema,
  billingCycle: billingCycleSchema,
  autoRenew: z.boolean().optional(),
  expiryDate: optionalDateInputSchema,
  domainId: z.string().trim().max(64).optional(),
  hostingId: z.string().trim().max(64).optional(),
  vpsId: z.string().trim().max(64).optional(),
  emailIds: z.array(z.string().trim().max(64)).max(100).optional(),
  clientId: idSchema,
  companyId: idSchema,
  currency: optionalCurrencySchema,
  taxRate: optionalPercentSchema,
});

export const updateMobileAppSchema = z
  .object({
    name: nonEmptyString('App name'),
    appType: mobileAppTypeSchema,
    framework: mobileAppFrameworkSchema,
    description: optionalTextSchema(10000),
    status: mobileAppStatusSchema,
    plan: mobileAppPlanSchema,
    planName: optionalTextSchema(120),
    price: moneySchema,
    billingCycle: billingCycleSchema,
    autoRenew: z.boolean(),
    expiryDate: dateInputSchema,
    domainId: nullableIdSchema,
    hostingId: z.string().trim().max(64),
    vpsId: z.string().trim().max(64),
    emailIds: z.array(z.string().trim().max(64)).max(100),
  })
  .partial();

export const updateMobileAppStatusSchema = z.object({
  id: idSchema,
  companyId: idSchema,
  status: mobileAppStatusSchema,
});

// ─── Domain transfers ─────────────────────────────────────────────────────────

export const createTransferSchema = z.object({
  domainName: nonEmptyString('Domain name'),
  tld: nonEmptyString('Domain extension', 64),
  previousProvider: nonEmptyString('Previous provider'),
  transferDate: dateInputSchema,
  expiryDate: optionalDateInputSchema,
  autoRenew: z.boolean().optional(),
  notes: optionalTextSchema(10000),
  price: optionalMoneySchema,
  // B33: transfers are always created pending; completion is a separate
  // per-row action (completeDomainTransfer). The field stays optional so
  // the schema accepts a caller-supplied status if one is ever sent.
  status: transferStatusSchema.optional(),
  clientId: idSchema,
  companyId: idSchema,
});

export const updateTransferSchema = z
  .object({
    status: transferStatusSchema,
    notes: optionalTextSchema(10000),
    expiryDate: dateInputSchema,
    autoRenew: z.boolean(),
  })
  .partial();

export const completeTransferSchema = z.object({
  transferId: idSchema,
  companyId: idSchema,
  registrar: nonEmptyString('Registrar'),
  nameservers: z.string().max(10000).optional(),
});

// ─── Business emails and mail config ──────────────────────────────────────────

export const createBusinessEmailSchema = z.object({
  companyId: idSchema,
  clientId: nullableIdSchema,
  type: businessEmailTypeSchema,
  subject: nonEmptyString('Subject', 500),
  body: z.string().max(200000),
});

export const updateBusinessEmailSchema = z
  .object({
    clientId: nullableIdSchema,
    type: businessEmailTypeSchema,
    subject: nonEmptyString('Subject', 500),
    body: z.string().max(200000),
  })
  .partial();

export const sendBusinessEmailSchema = z.object({
  id: idSchema,
  companyId: idSchema,
  toEmail: emailSchema,
  cc: emailListSchema.optional(),
});

export const smtpTestSchema = z.object({
  companyId: idSchema,
  testRecipient: blankableEmailSchema,
  host: z.string().trim().max(500).optional(),
  port: optionalPortSchema,
  encryption: mailEncryptionSchema.optional(),
  user: z.string().trim().max(500).optional(),
  pass: z.string().max(1000).optional(),
  fromName: z.string().trim().max(500).optional(),
  fromEmail: blankableEmailSchema,
  timeout: z
    .number()
    .int('Timeout must be a whole number')
    .min(1, 'Timeout must be at least 1 second')
    .max(300, 'Timeout cannot exceed 300 seconds')
    .optional(),
  authEnabled: z.boolean().optional(),
});

export const imapTestSchema = z.object({
  companyId: idSchema,
  protocol: imapProtocolSchema.optional(),
  host: z.string().trim().max(500).optional(),
  port: optionalPortSchema,
  encryption: mailEncryptionSchema.optional(),
  user: z.string().trim().max(500).optional(),
  pass: z.string().max(1000).optional(),
  mailbox: z.string().trim().max(200).optional(),
});

// ─── Reminder emails ──────────────────────────────────────────────────────────

export const reminderRefSchema = z.object({
  serviceType: serviceTypeSchema,
  serviceId: z.string().trim().min(1, 'Invalid reminder reference').max(64),
  subscriptionId: nullableIdSchema,
  clientId: nullableIdSchema,
});

export const sendReminderEmailSchema = z.object({
  companyId: idSchema,
  ref: reminderRefSchema,
  paymentLink: z.string().trim().max(2048).optional(),
  cc: emailListSchema.optional(),
});

// ─── Editable plan catalogues (Company.planCatalogs) ─────────────────────────

const planFeaturesSchema = z.array(z.string().trim().max(300)).max(50);
const planResourcesSchema = z.record(z.string().max(64), z.union([z.string().max(200), z.boolean()]));
const planDualPriceSchema = z.object({ monthly: moneySchema, yearly: moneySchema });

export const hostingPlanSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  type: z.enum(['web', 'node', 'wordpress', 'cloud']),
  price: planDualPriceSchema,
  originalPrice: planDualPriceSchema.optional(),
  discount: z.number().finite().min(0).max(100).optional(),
  freeMonths: z.number().finite().min(0).max(24).optional(),
  resources: planResourcesSchema,
  features: planFeaturesSchema,
  isPopular: z.boolean().optional(),
});

export const cloudHostingPlanSchema = hostingPlanSchema.extend({
  type: z.literal('cloud'),
  subtitle: z.string().trim().max(300).optional(),
});

export const vpsPlanSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  price: moneySchema,
  originalPrice: optionalMoneySchema,
  cpu: z.number().finite().min(0).max(1024),
  ram: z.number().finite().min(0).max(4096),
  storage: z.number().finite().min(0).max(1048576),
  bandwidth: z.string().trim().max(64),
  features: planFeaturesSchema,
  isPopular: z.boolean().optional(),
});

export const emailPlanSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  price: moneySchema,
  originalPrice: optionalMoneySchema,
  maxMailboxes: z.number().finite().min(0).max(100000),
  storage: z.number().finite().min(0).max(1048576),
  emailsPerDay: z.union([z.number().finite().min(0), z.string().trim().max(64)]),
  features: planFeaturesSchema,
  isPopular: z.boolean().optional(),
});

export const mobileCatalogSchema = z.object({
  tiers: z.record(
    z.string().max(64),
    z.object({
      name: z.string().trim().min(1).max(120),
      monthly: moneySchema,
      yearly: moneySchema,
    }),
  ),
});

export const planCatalogsSchema = z.object({
  hosting: z.array(hostingPlanSchema).max(50).optional(),
  cloud: z.array(cloudHostingPlanSchema).max(50).optional(),
  vps: z.array(vpsPlanSchema).max(50).optional(),
  email: z.array(emailPlanSchema).max(50).optional(),
  mobile: mobileCatalogSchema.optional(),
});
