import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';

/**
 * Company bootstrap (panel item هـ-2): a company created from the panel
 * used to get NO roles and NO users, so it could never sign in. Every new
 * company now starts with the four default roles below and a first Admin
 * user whose temporary password is returned exactly once (to the super
 * admin who created the company) and must be changed on first login -
 * the same one-time pattern as prisma/seed.ts.
 */

type ModulePermissions = { view: boolean; create: boolean; edit: boolean; delete: boolean };

const none = (): ModulePermissions => ({ view: false, create: false, edit: false, delete: false });
const viewOnly = (): ModulePermissions => ({ view: true, create: false, edit: false, delete: false });
const full = (): ModulePermissions => ({ view: true, create: true, edit: true, delete: true });

const MODULES = [
  'dashboard', 'clients', 'domains', 'hosting', 'emails', 'vps', 'websites',
  'mobile_apps', 'billing', 'pencil_invoices', 'users', 'companies', 'roles',
] as const;

function permissionsJson(build: (module: string) => ModulePermissions): string {
  const record: Record<string, ModulePermissions> = {};
  for (const moduleName of MODULES) record[moduleName] = build(moduleName);
  return JSON.stringify(record);
}

export const DEFAULT_ROLE_TEMPLATES: Array<{
  name: string;
  description: string;
  permissions: string;
}> = [
  {
    name: 'Admin',
    description: 'Full access to every module.',
    permissions: JSON.stringify(['*']),
  },
  {
    name: 'Manager',
    description: 'Runs the business end to end; staff accounts, roles and companies are read-only.',
    permissions: permissionsJson((m) =>
      m === 'users' || m === 'roles' || m === 'companies' ? viewOnly() : full(),
    ),
  },
  {
    name: 'Billing Staff',
    description: 'Full billing (client and Pencil invoices); clients and services read-only.',
    permissions: permissionsJson((m) => {
      if (m === 'billing' || m === 'pencil_invoices') return full();
      if (m === 'users' || m === 'companies' || m === 'roles') return none();
      return viewOnly();
    }),
  },
  {
    name: 'Read-only',
    description: 'Can view business data; cannot create, edit or delete anything.',
    permissions: permissionsJson((m) =>
      m === 'users' || m === 'companies' || m === 'roles' ? none() : viewOnly(),
    ),
  },
];

/**
 * Creates the default roles and the first Admin user inside the caller's
 * transaction, so a company is never persisted half-provisioned. The
 * admin username is derived from the company name (`<slug>.admin`, with a
 * numeric suffix when taken - usernames are globally unique), and the
 * admin email falls back to a tenant-local address when the company
 * email is missing or already used by another user (emails are globally
 * unique too).
 */
export async function provisionCompanyDefaults(
  tx: Prisma.TransactionClient,
  company: { id: string; name: string; ownerName?: string | null; email?: string | null },
): Promise<{ adminUsername: string; tempPassword: string }> {
  let adminRoleId = '';
  for (const template of DEFAULT_ROLE_TEMPLATES) {
    const role = await tx.role.create({
      data: {
        name: template.name,
        description: template.description,
        permissions: template.permissions,
        companyId: company.id,
      },
    });
    if (template.name === 'Admin') adminRoleId = role.id;
  }

  const slug =
    company.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'company';
  let adminUsername = `${slug}.admin`;
  for (
    let suffix = 2;
    await tx.user.findUnique({ where: { username: adminUsername } });
    suffix++
  ) {
    adminUsername = `${slug}.admin-${suffix}`;
  }

  const companyEmail = company.email?.trim() || '';
  const emailTaken = companyEmail
    ? await tx.user.findUnique({ where: { email: companyEmail } })
    : null;
  const adminEmail =
    companyEmail && !emailTaken ? companyEmail : `${adminUsername}@tenants.dipencil.local`;

  const tempPassword = randomBytes(18).toString('base64url');
  const hashedPassword = await bcrypt.hash(tempPassword, 12);
  await tx.user.create({
    data: {
      username: adminUsername,
      name: company.ownerName?.trim() || company.name,
      email: adminEmail,
      password: hashedPassword,
      status: 'active',
      mustChangePassword: true,
      companyId: company.id,
      roleId: adminRoleId,
    },
  });

  return { adminUsername, tempPassword };
}
