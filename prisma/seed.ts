/**
 * Prisma seed - creates the default admin user if it doesn't exist.
 * Run: npx tsx prisma/seed.ts   (or: npx prisma db seed)
 */

import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/db/prisma';

async function main() {
  // Ensure there's at least one company to attach the user to
  let company = await prisma.company.findFirst();
  if (!company) {
    company = await prisma.company.create({
      data: {
        name: 'Pencil for E-Marketing LLC',
        email: 'noreply@dipencil.com',
        currency: 'USD',
      },
    });
    console.log('✅ Created default company:', company.name);
  }

  // Ensure there's a default role
  let role = await prisma.role.findFirst({ where: { companyId: company.id } });
  if (!role) {
    role = await prisma.role.create({
      data: {
        name: 'Admin',
        companyId: company.id,
        permissions: JSON.stringify(['*']),
      },
    });
    console.log('✅ Created default role: Admin');
  }

  // Create default admin user
  const existing = await prisma.user.findUnique({ where: { username: 'dipencil' } });
  if (existing) {
    // A4: an existing admin is left completely untouched. Never compare its
    // password against a known value and never re-flag it here.
    console.log('ℹ️  Default user already exists - leaving it untouched.');
    return;
  }

  // A4: no bootstrap password is stored in this file. Choice: use
  // SEED_ADMIN_PASSWORD when set, otherwise generate a single-use random
  // password and print it once below, so a fresh seed never falls back to a
  // literal and never fails silently. Either way the account must rotate its
  // password on first login (mustChangePassword).
  const envPassword = process.env.SEED_ADMIN_PASSWORD?.trim() || '';
  const generatedPassword = envPassword === '';
  const seedPassword = generatedPassword ? randomBytes(18).toString('base64url') : envPassword;
  const hashedPassword = await bcrypt.hash(seedPassword, 12);

  const user = await prisma.user.create({
    data: {
      username: 'dipencil',
      name: 'diPencil Panel',
      email: 'noreply@dipencil.com',
      password: hashedPassword,
      status: 'active',
      // A4: the first sign-in must rotate the generated password before the
      // panel unlocks.
      mustChangePassword: true,
      companyId: company.id,
      roleId: role.id,
    },
  });

  console.log('✅ Default admin user created:');
  console.log('   Username :', user.username);
  console.log('   Name     :', user.name);
  console.log('   Email    :', user.email);
  if (generatedPassword) {
    console.log('   Password :', seedPassword, ' (generated once - store it now, it is never shown again)');
  } else {
    console.log('   Password : (from SEED_ADMIN_PASSWORD - a new password is required on first login)');
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
