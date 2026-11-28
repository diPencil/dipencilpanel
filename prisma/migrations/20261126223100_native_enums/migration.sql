-- B8: replace String status/type columns with native MySQL enums (audit item B8).
--
-- PREPARED ONLY, never run. Before applying, the owner MUST run the
-- pre-check queries in the batch 5 coordinator handoff (one SELECT DISTINCT
-- per converted column). The migration normalizes out-of-set values only
-- where a safe fallback exists (see below); five columns have NO catch-all
-- normalization on purpose and the ALTER will fail closed in strict mode if
-- a stray value is present. Fix strays manually, then apply.
--
-- Normalization rule used here: a column is normalized to its schema
-- @default when one exists (the codebase already treats that value as the
-- default). Two documented exceptions:
--   - Subscription.billingCycle has no @default; unknown values map to
--     'monthly' because computeEndDate treats anything non-yearly as monthly.
--   - Payment.status has @default 'completed', but mapping an unknown value
--     to 'completed' would count it as paid money. Unknown values map to
--     'failed' instead, so money math (paid sums count 'completed' only)
--     stays safe.
-- Columns with NO catch-all UPDATE (pre-check mandatory, ALTER fails closed):
--   - Hosting.type (no schema default, no neutral value)
--   - MobileApp.appType (no schema default, no neutral value)
--   - Subscription.serviceType (a wrong value would corrupt billing)
--   - ReminderLog.serviceType (same reason)
--   - BusinessEmail.type (no schema default, no neutral value)
--
-- Follow-up required before `npx tsc --noEmit` can pass: the generated
-- Prisma Client now types these fields as enums, so every server action
-- that passes a plain `string` into one of them must narrow its input type
-- to the matching Prisma enum (see the coordinator handoff list). The
-- migration itself does not touch any .ts file.

-- Normalize out-of-set values to the safe fallback (see header).
UPDATE `Company` SET `status` = 'active' WHERE `status` NOT IN ('active', 'suspended');
UPDATE `User` SET `status` = 'active' WHERE `status` NOT IN ('active', 'disabled');
UPDATE `Domain` SET `status` = 'active' WHERE `status` NOT IN ('active', 'expiring', 'expired', 'suspended');
UPDATE `Domain` SET `hostingType` = 'internal' WHERE `hostingType` NOT IN ('internal', 'external');
UPDATE `Domain` SET `billingCycle` = 'yearly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `DomainTransfer` SET `status` = 'pending' WHERE `status` NOT IN ('pending', 'completed', 'failed');
UPDATE `Hosting` SET `status` = 'active' WHERE `status` NOT IN ('active', 'suspended', 'expired');
UPDATE `Hosting` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `VPS` SET `status` = 'active' WHERE `status` NOT IN ('active', 'expiring', 'expired', 'suspended');
UPDATE `VPS` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `Email` SET `status` = 'active' WHERE `status` NOT IN ('active', 'suspended', 'expired');
UPDATE `Email` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `Website` SET `type` = 'wordpress' WHERE `type` NOT IN ('wordpress', 'node', 'php', 'html');
UPDATE `Website` SET `status` = 'active' WHERE `status` NOT IN ('active', 'inactive', 'suspended');
UPDATE `Website` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `MobileApp` SET `framework` = 'native' WHERE `framework` NOT IN ('flutter', 'react_native', 'kotlin', 'swift', 'java', 'dart', 'python', 'nodejs', 'native');
UPDATE `MobileApp` SET `status` = 'development' WHERE `status` NOT IN ('development', 'live', 'suspended', 'expired', 'active');
UPDATE `MobileApp` SET `plan` = 'basic' WHERE `plan` NOT IN ('basic', 'pro', 'enterprise');
UPDATE `MobileApp` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `Subscription` SET `status` = 'active' WHERE `status` NOT IN ('active', 'cancelled', 'expired', 'suspended');
UPDATE `Subscription` SET `billingCycle` = 'monthly' WHERE `billingCycle` NOT IN ('monthly', 'yearly', 'onetime');
UPDATE `Invoice` SET `status` = 'pending' WHERE `status` NOT IN ('paid', 'pending', 'overdue');
UPDATE `Invoice` SET `paymentStatus` = 'unpaid' WHERE `paymentStatus` NOT IN ('paid', 'unpaid', 'partial');
UPDATE `Invoice` SET `invoiceKind` = 'client' WHERE `invoiceKind` NOT IN ('client', 'dipencil');
UPDATE `Payment` SET `status` = 'failed' WHERE `status` NOT IN ('completed', 'failed', 'refunded');
UPDATE `BusinessEmail` SET `status` = 'draft' WHERE `status` NOT IN ('draft', 'sent');
UPDATE `WebsiteMigration` SET `type` = 'cpanel' WHERE `type` NOT IN ('cpanel', 'plesk', 'wordpress', 'ftp');
UPDATE `WebsiteMigration` SET `status` = 'pending' WHERE `status` NOT IN ('pending', 'analyzing', 'ready', 'in_progress', 'completed', 'failed', 'cancelled');

-- AlterTable: String columns become native ENUM columns. Enum member order
-- matches the Prisma enum declaration order in schema.prisma, and every
-- NOT NULL / DEFAULT is preserved from the init migration.
ALTER TABLE `Company` MODIFY COLUMN `status` ENUM('active', 'suspended') NOT NULL DEFAULT 'active';
ALTER TABLE `User` MODIFY COLUMN `status` ENUM('active', 'disabled') NOT NULL DEFAULT 'active';
ALTER TABLE `Domain` MODIFY COLUMN `status` ENUM('active', 'expiring', 'expired', 'suspended') NOT NULL DEFAULT 'active';
ALTER TABLE `Domain` MODIFY COLUMN `hostingType` ENUM('internal', 'external') NOT NULL DEFAULT 'internal';
ALTER TABLE `Domain` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'yearly';
ALTER TABLE `DomainTransfer` MODIFY COLUMN `status` ENUM('pending', 'completed', 'failed') NOT NULL DEFAULT 'pending';
ALTER TABLE `Hosting` MODIFY COLUMN `type` ENUM('web', 'wordpress', 'cloud', 'node') NOT NULL;
ALTER TABLE `Hosting` MODIFY COLUMN `status` ENUM('active', 'suspended', 'expired') NOT NULL DEFAULT 'active';
ALTER TABLE `Hosting` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'monthly';
ALTER TABLE `VPS` MODIFY COLUMN `status` ENUM('active', 'expiring', 'expired', 'suspended') NOT NULL DEFAULT 'active';
ALTER TABLE `VPS` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'monthly';
ALTER TABLE `Email` MODIFY COLUMN `status` ENUM('active', 'suspended', 'expired') NOT NULL DEFAULT 'active';
ALTER TABLE `Email` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'monthly';
ALTER TABLE `Website` MODIFY COLUMN `type` ENUM('wordpress', 'node', 'php', 'html') NOT NULL DEFAULT 'wordpress';
ALTER TABLE `Website` MODIFY COLUMN `status` ENUM('active', 'inactive', 'suspended') NOT NULL DEFAULT 'active';
ALTER TABLE `Website` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'monthly';
ALTER TABLE `MobileApp` MODIFY COLUMN `appType` ENUM('android', 'ios', 'windows') NOT NULL;
ALTER TABLE `MobileApp` MODIFY COLUMN `framework` ENUM('flutter', 'react_native', 'kotlin', 'swift', 'java', 'dart', 'python', 'nodejs', 'native') NOT NULL DEFAULT 'native';
ALTER TABLE `MobileApp` MODIFY COLUMN `status` ENUM('development', 'live', 'suspended', 'expired', 'active') NOT NULL DEFAULT 'development';
ALTER TABLE `MobileApp` MODIFY COLUMN `plan` ENUM('basic', 'pro', 'enterprise') NOT NULL DEFAULT 'basic';
ALTER TABLE `MobileApp` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL DEFAULT 'monthly';
ALTER TABLE `Subscription` MODIFY COLUMN `serviceType` ENUM('domain', 'hosting', 'vps', 'email', 'website', 'mobile_app') NOT NULL;
ALTER TABLE `Subscription` MODIFY COLUMN `status` ENUM('active', 'cancelled', 'expired', 'suspended') NOT NULL DEFAULT 'active';
ALTER TABLE `Subscription` MODIFY COLUMN `billingCycle` ENUM('monthly', 'yearly', 'onetime') NOT NULL;
ALTER TABLE `Invoice` MODIFY COLUMN `status` ENUM('paid', 'pending', 'overdue') NOT NULL DEFAULT 'pending';
ALTER TABLE `Invoice` MODIFY COLUMN `paymentStatus` ENUM('paid', 'unpaid', 'partial') NOT NULL DEFAULT 'unpaid';
ALTER TABLE `Invoice` MODIFY COLUMN `invoiceKind` ENUM('client', 'dipencil') NOT NULL DEFAULT 'client';
ALTER TABLE `Payment` MODIFY COLUMN `status` ENUM('completed', 'failed', 'refunded') NOT NULL DEFAULT 'completed';
ALTER TABLE `ReminderLog` MODIFY COLUMN `serviceType` ENUM('domain', 'hosting', 'vps', 'email', 'website', 'mobile_app') NOT NULL;
ALTER TABLE `BusinessEmail` MODIFY COLUMN `type` ENUM('quotation', 'contract', 'project_start', 'custom') NOT NULL;
ALTER TABLE `BusinessEmail` MODIFY COLUMN `status` ENUM('draft', 'sent') NOT NULL DEFAULT 'draft';
ALTER TABLE `WebsiteMigration` MODIFY COLUMN `type` ENUM('cpanel', 'plesk', 'wordpress', 'ftp') NOT NULL DEFAULT 'cpanel';
ALTER TABLE `WebsiteMigration` MODIFY COLUMN `status` ENUM('pending', 'analyzing', 'ready', 'in_progress', 'completed', 'failed', 'cancelled') NOT NULL DEFAULT 'pending';
