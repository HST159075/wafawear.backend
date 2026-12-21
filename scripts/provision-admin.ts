import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { Pool } from 'pg';

/**
 * Secure Administrator Provisioning Script (Better Auth Compatible)
 *
 * Usage:
 *   ADMIN_NAME="WAFAA Administrator" ADMIN_EMAIL="admin@wafaawear.com" ADMIN_PASSWORD="StrongPassword123!" node dist/scripts/provision-admin.js
 *
 * Security Rules:
 * - Never hardcodes passwords or default credentials.
 * - Never prints passwords or hashes.
 * - Refuses duplicate creation if the email already exists.
 */
async function main() {
  const connectionString = process.env.DATABASE_URL;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || 'WAFAA Store Administrator';

  if (!connectionString) {
    throw new Error('DATABASE_URL is required.');
  }
  if (
    !email ||
    !password ||
    password.length < 12 ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    throw new Error(
      'ADMIN_EMAIL and strong ADMIN_PASSWORD (min 12 chars, 1 uppercase letter, 1 digit) are required.',
    );
  }

  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true },
    });
    if (existing) {
      throw new Error(
        `Account for "${email}" already exists (role=${existing.role}). Refusing duplicate provisioning.`,
      );
    }

    const passwordHash = await argon2.hash(password);

    const admin = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          role: UserRole.admin,
          isActive: true,
          emailVerified: true,
        },
        select: {
          id: true,
          email: true,
          role: true,
          emailVerified: true,
          createdAt: true,
        },
      });

      await tx.account.create({
        data: {
          accountId: created.id,
          providerId: 'credential',
          userId: created.id,
          password: passwordHash,
        },
      });

      return created;
    });

    console.log('Administrator provisioned cleanly:', admin);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Provisioning failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
