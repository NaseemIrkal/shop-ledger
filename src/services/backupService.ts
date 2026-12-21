import { FEATURES } from '../config/features';
import { db, ensureSettingsInitialized, type ShopLedgerDB } from '../db/database';
import { createEmptyBillingDraft } from '../db/defaults';
import { withWriteLock } from '../db/lock';
import { migrateBackupToCurrent } from '../db/migrations';
import type { BackupPayload, SnapshotRecord, UserRole } from '../types/domain';
import { sha256Hex } from '../utils/crypto';
import { appendAuditLog } from './auditService';

export async function exportBackupPayload(database: ShopLedgerDB = db): Promise<BackupPayload> {
  await ensureSettingsInitialized(database);

  const [
    settings,
    customers,
    inventory,
    stockMovements,
    sales,
    saleItems,
    purchases,
    customerPayments,
    expenses,
    counters,
    auditLogs,
  ] = await Promise.all([
    database.settings.toArray(),
    database.customers.toArray(),
    database.inventory.toArray(),
    database.stockMovements.toArray(),
    database.sales.toArray(),
    database.saleItems.toArray(),
    database.purchases.toArray(),
    database.customerPayments.toArray(),
    database.expenses.toArray(),
    database.counters.toArray(),
    database.auditLogs.toArray(),
  ]);

  const data: BackupPayload['data'] = {
    settings,
    customers,
    inventory,
    stockMovements,
    sales,
    saleItems,
    purchases,
    customerPayments,
    expenses,
    counters,
    auditLogs,
  };

  const checksum = await sha256Hex(JSON.stringify(data));

  return {
    appVersion: FEATURES.appVersion,
    schemaVersion: FEATURES.currentSchemaVersion,
    exportedAt: new Date().toISOString(),
    checksum,
    data,
  };
}

export async function verifyAndMigrateBackup(rawJson: string): Promise<BackupPayload> {
  let parsed: BackupPayload;
  try {
    parsed = JSON.parse(rawJson) as BackupPayload;
  } catch {
    throw new Error('Backup file is not valid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.data || !parsed.checksum) {
    throw new Error('Backup file is missing required metadata or checksum');
  }

  const computedChecksum = await sha256Hex(JSON.stringify(parsed.data));
  if (computedChecksum !== parsed.checksum) {
    throw new Error('Backup checksum verification failed — file may be corrupted or modified');
  }

  return migrateBackupToCurrent(parsed);
}

export async function createRollingSnapshot(
  reason: SnapshotRecord['reason'],
  database: ShopLedgerDB = db
): Promise<SnapshotRecord> {
  const payload = await exportBackupPayload(database);
  const payloadJson = JSON.stringify(payload);
  const record: SnapshotRecord = {
    reason,
    schemaVersion: payload.schemaVersion,
    appVersion: payload.appVersion,
    checksum: payload.checksum,
    billCount: payload.data.sales.length,
    payloadJson,
    createdAt: new Date().toISOString(),
  };

  await withWriteLock(async () => {
    const id = await database.snapshots.add(record);
    record.id = id;

    // Prune older rolling snapshots beyond maxRollingSnapshots
    const count = await database.snapshots.count();
    if (count > FEATURES.maxRollingSnapshots) {
      const oldestKeys = await database.snapshots
        .orderBy('id')
        .limit(count - FEATURES.maxRollingSnapshots)
        .primaryKeys();
      await database.snapshots.bulkDelete(oldestKeys);
    }

    if (reason === 'auto_bills' || reason === 'auto_timer') {
      await database.settings.update('shop_settings', {
        billsSinceLastSnapshot: 0,
      });
    }
  });

  return record;
}

export async function restoreFromBackupJson(
  rawJson: string,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<{ salesCount: number; itemsCount: number; customersCount: number }> {
  if (actor !== 'owner') {
    throw new Error('Only Owner can restore backups');
  }

  // 1. Validate & migrate BEFORE touching live DB
  const migrated = await verifyAndMigrateBackup(rawJson);

  // 2. Auto safety snapshot of current live data before overwrite
  await createRollingSnapshot('pre_restore', database);

  // 3. Atomic replace inside single transaction
  await withWriteLock(() =>
    database.transaction(
      'rw',
      [
        database.settings,
        database.customers,
        database.inventory,
        database.stockMovements,
        database.sales,
        database.saleItems,
        database.purchases,
        database.customerPayments,
        database.expenses,
        database.counters,
        database.auditLogs,
        database.drafts,
      ],
      async () => {
        await Promise.all([
          database.settings.clear(),
          database.customers.clear(),
          database.inventory.clear(),
          database.stockMovements.clear(),
          database.sales.clear(),
          database.saleItems.clear(),
          database.purchases.clear(),
          database.customerPayments.clear(),
          database.expenses.clear(),
          database.counters.clear(),
          database.auditLogs.clear(),
        ]);

        const d = migrated.data;
        if (d.settings.length) await database.settings.bulkPut(d.settings);
        if (d.customers.length) await database.customers.bulkPut(d.customers);
        if (d.inventory.length) await database.inventory.bulkPut(d.inventory);
        if (d.stockMovements.length) await database.stockMovements.bulkPut(d.stockMovements);
        if (d.sales.length) await database.sales.bulkPut(d.sales);
        if (d.saleItems.length) await database.saleItems.bulkPut(d.saleItems);
        if (d.purchases.length) await database.purchases.bulkPut(d.purchases);
        if (d.customerPayments.length) await database.customerPayments.bulkPut(d.customerPayments);
        if (d.expenses.length) await database.expenses.bulkPut(d.expenses);
        if (d.counters.length) await database.counters.bulkPut(d.counters);
        if (d.auditLogs.length) await database.auditLogs.bulkPut(d.auditLogs);

        await database.drafts.put(createEmptyBillingDraft());

        await appendAuditLog(database, {
          actor,
          action: 'RESTORE',
          entityType: 'system',
          entityId: migrated.exportedAt,
          summary: `Restored backup from ${migrated.exportedAt} (${d.sales.length} bills, ${d.inventory.length} items)`,
        });
      }
    )
  );

  return {
    salesCount: migrated.data.sales.length,
    itemsCount: migrated.data.inventory.length,
    customersCount: migrated.data.customers.length,
  };
}

export async function markBackupCompleted(
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<void> {
  const now = new Date().toISOString();
  const billCount = await database.sales.count();
  await withWriteLock(() =>
    database.transaction('rw', [database.settings, database.auditLogs], async () => {
      await ensureSettingsInitialized(database);
      await database.settings.update('shop_settings', {
        lastBackupAt: now,
        lastBackupBillCount: billCount,
        updatedAt: now,
      });
      await appendAuditLog(database, {
        actor,
        action: 'BACKUP',
        entityType: 'system',
        entityId: now,
        summary: `Exported full JSON backup (${billCount} bills)`,
      });
    })
  );
}

// Separate lightweight IndexedDB store for FileSystemDirectoryHandle persistence
const HANDLE_DB_NAME = 'ShopLedgerHandles';
const HANDLE_STORE = 'handles';

export async function saveBackupDirHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(HANDLE_STORE);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, 'backupDir');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function loadBackupDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(HANDLE_STORE);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(HANDLE_STORE, 'readonly');
      const getReq = tx.objectStore(HANDLE_STORE).get('backupDir');
      getReq.onsuccess = () => resolve((getReq.result as FileSystemDirectoryHandle) ?? null);
      getReq.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

export function triggerFileDownload(filename: string, content: BlobPart, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function performJsonBackupDownloadOrFolder(
  actor: UserRole,
  dirHandle: FileSystemDirectoryHandle | null,
  database: ShopLedgerDB = db
): Promise<{ method: 'folder' | 'download'; filename: string }> {
  const payload = await exportBackupPayload(database);
  const json = JSON.stringify(payload, null, 2);
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(
    2,
    '0'
  )}`;
  const filename = `shop-ledger-backup-${stamp}.json`;

  if (dirHandle) {
    try {
      const fsHandle = dirHandle as FileSystemDirectoryHandle & {
        queryPermission?: (opts: { mode: string }) => Promise<string>;
        requestPermission?: (opts: { mode: string }) => Promise<string>;
      };
      const perm = fsHandle.queryPermission
        ? await fsHandle.queryPermission({ mode: 'readwrite' })
        : 'granted';
      const granted =
        perm === 'granted'
          ? 'granted'
          : fsHandle.requestPermission
          ? await fsHandle.requestPermission({ mode: 'readwrite' })
          : 'denied';
      if (granted === 'granted') {
        const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(json);
        await writable.close();
        await markBackupCompleted(actor, database);
        return { method: 'folder', filename };
      }
    } catch {
      // Fallback gracefully to browser download
    }
  }

  triggerFileDownload(filename, json, 'application/json');
  await markBackupCompleted(actor, database);
  return { method: 'download', filename };
}
