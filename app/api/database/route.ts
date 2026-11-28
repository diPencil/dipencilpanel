import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireApiSession } from '@/lib/auth/api-auth';
import { requireOperatorAdmin } from '@/lib/auth/auth-guard';

const BACKUP_VERSION = 1;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const BACKUP_ORDER = [
  'Company',
  'Role',
  'Client',
  'User',
  'ClientGroup',
  'Subscription',
  'Domain',
  'DomainTransfer',
  'Hosting',
  'VPS',
  'Email',
  'Website',
  'MobileApp',
  'Invoice',
  'InvoiceItem',
  'Payment',
  'ReminderLog',
  'BusinessEmail',
  'WebsiteMigration',
] as const;

type BackupPayload = {
  version: number;
  exportedAt: string;
  tables: Record<string, unknown[]>;
};

function toDelegateName(modelName: string) {
  return modelName.charAt(0).toLowerCase() + modelName.slice(1);
}

function isBackupPayload(value: unknown): value is BackupPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BackupPayload>;
  return (
    typeof candidate.version === 'number' &&
    typeof candidate.exportedAt === 'string' &&
    !!candidate.tables &&
    typeof candidate.tables === 'object'
  );
}

/** Reject tables and rows that do not look like records from this schema. */
function validateTables(tables: Record<string, unknown[]>): string | null {
  for (const key of Object.keys(tables)) {
    if (!BACKUP_ORDER.includes(key as (typeof BACKUP_ORDER)[number])) {
      return `Unknown table in backup: ${key}`;
    }
    if (!Array.isArray(tables[key])) {
      return `Table ${key} must be an array`;
    }
    for (const row of tables[key]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return `Table ${key} contains a non-object row`;
      }
      const id = (row as { id?: unknown }).id;
      if (typeof id !== 'string' || id.length === 0) {
        return `Table ${key} contains a row without a string id`;
      }
    }
  }
  return null;
}

/** Fields that must never leave the server in a backup export. */
const EXPORT_SECRET_FIELDS: Record<string, string[]> = {
  User: ['password'],
  Company: ['smtpPass', 'imapPass'],
  WebsiteMigration: ['password'],
};

/** Return copies of `rows` with the secret fields of `modelName` removed. */
function stripExportSecrets(
  modelName: string,
  rows: Record<string, unknown>[],
): Record<string, unknown>[] {
  const secrets = EXPORT_SECRET_FIELDS[modelName];
  if (!secrets) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const field of secrets) delete copy[field];
    return copy;
  });
}

/**
 * A10: never import credentials or privilege grants verbatim from a backup.
 * User rows arrive without a password (they must be reset after a restore)
 * and Role rows get an empty permission set instead of the file's value, so
 * a crafted backup cannot inject an admin account or a wildcard role.
 */
function sanitizeImportRow(
  modelName: string,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const copy = { ...row };
  if (modelName === 'User') {
    delete copy.password;
  }
  if (modelName === 'Role') {
    copy.permissions = '{}';
  }
  return copy;
}

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  // Database export/import is Pencil-admin only (operator gate): a
  // tenant-side full-access role must never reach the whole database.
  const operator = await requireOperatorAdmin();
  if (!operator) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const tables: Record<string, unknown[]> = {};

    for (const modelName of BACKUP_ORDER) {
      const delegate = (prisma as Record<string, any>)[toDelegateName(modelName)];
      const rows = (await delegate.findMany()) as Record<string, unknown>[];
      tables[modelName] = stripExportSecrets(modelName, rows);
    }

    const payload: BackupPayload = {
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      tables,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="database-backup-${new Date().toISOString().split('T')[0]}.json"`,
      },
    });
  } catch (error) {
    console.error('Database export error:', error);
    return NextResponse.json({ error: 'Failed to export database' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  // Database export/import is Pencil-admin only (operator gate): a
  // tenant-side full-access role must never reach the whole database.
  const operator = await requireOperatorAdmin();
  if (!operator) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Backup file must be between 1 byte and 25 MB' },
        { status: 400 },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      return NextResponse.json({ error: 'Backup file is not valid JSON' }, { status: 400 });
    }

    if (!isBackupPayload(parsed)) {
      return NextResponse.json({ error: 'Invalid backup file format' }, { status: 400 });
    }

    if (parsed.version !== BACKUP_VERSION) {
      return NextResponse.json(
        { error: `Unsupported backup version: expected ${BACKUP_VERSION}` },
        { status: 400 },
      );
    }

    const validationError = validateTables(parsed.tables);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const importedCounts: Record<string, number> = {};

    await prisma.$transaction(async (tx) => {
      for (const modelName of BACKUP_ORDER) {
        const rows = parsed.tables[modelName];
        if (!Array.isArray(rows) || rows.length === 0) {
          continue;
        }

        const delegate = (tx as Record<string, any>)[toDelegateName(modelName)];
        const cleanRows = (rows as Record<string, unknown>[]).map((row) =>
          sanitizeImportRow(modelName, row),
        );
        const result = await delegate.createMany({
          data: cleanRows,
          skipDuplicates: true,
        });
        importedCounts[modelName] = result.count;
      }
    });

    return NextResponse.json({
      success: true,
      message: 'Database merged successfully. All new data has been added.',
      importedCounts,
    });
  } catch (error) {
    // Do not leak driver or SQL details to the caller.
    console.error('Database merge error:', error);
    return NextResponse.json(
      { error: 'Failed to merge the backup file.' },
      { status: 500 },
    );
  }
}
