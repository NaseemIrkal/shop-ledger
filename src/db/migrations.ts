import { FEATURES } from '../config/features';
import type { BackupPayload, Sale, ShopSettings } from '../types/domain';
import { createDefaultShopSettings } from './defaults';

/**
 * Migrates backup payload data from older schema versions to currentSchemaVersion (v2).
 * Tested directly in unit tests to guarantee older backups import cleanly into newer versions.
 */
export function migrateBackupToCurrent(raw: BackupPayload): BackupPayload {
  if (!raw || typeof raw !== 'object' || !raw.data) {
    throw new Error('Invalid backup structure');
  }
  if (typeof raw.schemaVersion !== 'number' || raw.schemaVersion < 1) {
    throw new Error('Unsupported or missing backup schemaVersion');
  }
  if (raw.schemaVersion > FEATURES.currentSchemaVersion) {
    throw new Error(
      `Backup schema v${raw.schemaVersion} is newer than this app (v${FEATURES.currentSchemaVersion}). Please update the app first.`
    );
  }

  // Deep clone so caller object is never mutated
  const cloned: BackupPayload = JSON.parse(JSON.stringify(raw));

  if (cloned.schemaVersion === 1) {
    const defaults = createDefaultShopSettings();
    cloned.data.settings = (cloned.data.settings ?? []).map((s): ShopSettings => ({
      ...defaults,
      ...s,
      tagline: s.tagline ?? defaults.tagline,
      taxMode: s.taxMode ?? 'exclusive',
      enableAutoRounding: s.enableAutoRounding ?? true,
      defaultThermalWidth: s.defaultThermalWidth ?? '80mm',
      autoSnapshotBills: s.autoSnapshotBills ?? FEATURES.autoSnapshotEveryNBills,
      autoSnapshotMinutes: s.autoSnapshotMinutes ?? FEATURES.autoSnapshotEveryMinutes,
      billsSinceLastSnapshot: s.billsSinceLastSnapshot ?? 0,
      lastBackupBillCount: s.lastBackupBillCount ?? 0,
    }));

    cloned.data.sales = (cloned.data.sales ?? []).map((sale): Sale => ({
      ...sale,
      taxMode: sale.taxMode ?? 'exclusive',
      roundOffPaise: sale.roundOffPaise ?? 0,
      cancelReason: sale.cancelReason ?? '',
      cancelledAt: sale.cancelledAt ?? null,
      cancelledBy: sale.cancelledBy ?? null,
      paymentBreakdown: sale.paymentBreakdown ?? {
        cashPaise: sale.paymentMethod === 'cash' ? sale.paidPaise : 0,
        upiPaise: sale.paymentMethod === 'upi' ? sale.paidPaise : 0,
        cardPaise: sale.paymentMethod === 'card' ? sale.paidPaise : 0,
        creditPaise: sale.creditPaise ?? 0,
      },
    }));

    cloned.data.expenses = cloned.data.expenses ?? [];
    cloned.data.auditLogs = cloned.data.auditLogs ?? [];
    cloned.schemaVersion = 2;
  }

  // Normalize missing arrays defensively
  cloned.data.customers = cloned.data.customers ?? [];
  cloned.data.inventory = cloned.data.inventory ?? [];
  cloned.data.stockMovements = cloned.data.stockMovements ?? [];
  cloned.data.sales = cloned.data.sales ?? [];
  cloned.data.saleItems = cloned.data.saleItems ?? [];
  cloned.data.purchases = cloned.data.purchases ?? [];
  cloned.data.customerPayments = cloned.data.customerPayments ?? [];
  cloned.data.expenses = cloned.data.expenses ?? [];
  cloned.data.counters = cloned.data.counters ?? [];
  cloned.data.auditLogs = cloned.data.auditLogs ?? [];
  cloned.data.settings =
    cloned.data.settings && cloned.data.settings.length > 0
      ? cloned.data.settings
      : [createDefaultShopSettings()];

  return cloned;
}
