import { db, type ShopLedgerDB } from '../db/database';
import type { AuditAction, AuditLog, ErrorLog, UserRole } from '../types/domain';

export async function appendAuditLog(
  database: ShopLedgerDB,
  entry: {
    actor: UserRole;
    action: AuditAction;
    entityType: string;
    entityId: string;
    summary: string;
    details?: string;
  }
): Promise<void> {
  const record: AuditLog = {
    actor: entry.actor,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    summary: entry.summary,
    details: entry.details,
    createdAt: new Date().toISOString(),
  };
  await database.auditLogs.add(record);
}

export async function logAppError(
  context: string,
  err: unknown,
  database: ShopLedgerDB = db
): Promise<void> {
  try {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error && err.stack ? err.stack : '';
    const record: ErrorLog = {
      context,
      message,
      stack,
      createdAt: new Date().toISOString(),
    };
    await database.errorLogs.add(record);
    const total = await database.errorLogs.count();
    if (total > 500) {
      const oldest = await database.errorLogs.orderBy('id').limit(total - 500).primaryKeys();
      await database.errorLogs.bulkDelete(oldest);
    }
  } catch {
    // Prevent recursive logging failure
  }
}

export async function getRecentAuditLogs(limit = 200, database: ShopLedgerDB = db): Promise<AuditLog[]> {
  return database.auditLogs.orderBy('id').reverse().limit(limit).toArray();
}

export async function getRecentErrorLogs(limit = 200, database: ShopLedgerDB = db): Promise<ErrorLog[]> {
  return database.errorLogs.orderBy('id').reverse().limit(limit).toArray();
}

export async function clearErrorLogs(database: ShopLedgerDB = db): Promise<void> {
  await database.errorLogs.clear();
}
