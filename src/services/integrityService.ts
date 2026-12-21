import { db, type ShopLedgerDB } from '../db/database';
import { withWriteLock } from '../db/lock';
import type { UserRole } from '../types/domain';
import { appendAuditLog } from './auditService';
import { createRollingSnapshot } from './backupService';

export interface IntegrityIssue {
  id: string;
  severity: 'critical' | 'warning';
  category: 'negative_stock' | 'orphan_sale_item' | 'orphan_movement' | 'ledger_mismatch' | 'counter_lag';
  message: string;
}

export interface IntegrityReport {
  checkedAt: string;
  healthy: boolean;
  issues: IntegrityIssue[];
  stats: {
    negativeStockIds: number[];
    orphanSaleItemIds: number[];
    orphanMovementIds: number[];
    ledgerMismatches: Array<{ customerId: number; name: string; storedPaise: number; expectedPaise: number }>;
    counterUpdates: Array<{ counterId: string; expectedSeq: number }>;
  };
}

export async function runIntegrityCheck(database: ShopLedgerDB = db): Promise<IntegrityReport> {
  const [inventory, sales, saleItems, movements, customers, payments, counters] =
    await Promise.all([
      database.inventory.toArray(),
      database.sales.toArray(),
      database.saleItems.toArray(),
      database.stockMovements.toArray(),
      database.customers.toArray(),
      database.customerPayments.toArray(),
      database.counters.toArray(),
    ]);

  const issues: IntegrityIssue[] = [];
  const negativeStockIds: number[] = [];
  const orphanSaleItemIds: number[] = [];
  const orphanMovementIds: number[] = [];
  const ledgerMismatches: IntegrityReport['stats']['ledgerMismatches'] = [];
  const counterUpdates: IntegrityReport['stats']['counterUpdates'] = [];

  const invIds = new Set(inventory.map((i) => i.id!));
  for (const item of inventory) {
    if (item.stockMilliUnits < 0) {
      negativeStockIds.push(item.id!);
      issues.push({
        id: `neg-${item.id}`,
        severity: 'critical',
        category: 'negative_stock',
        message: `Negative stock on "${item.name}" (${item.stockMilliUnits / 1000} ${item.unit})`,
      });
    }
  }

  const saleIds = new Set(sales.map((s) => s.id!));
  for (const si of saleItems) {
    if (!saleIds.has(si.saleId)) {
      orphanSaleItemIds.push(si.id!);
      issues.push({
        id: `osi-${si.id}`,
        severity: 'warning',
        category: 'orphan_sale_item',
        message: `Orphan sale line item #${si.id} (${si.itemName}) references missing sale #${si.saleId}`,
      });
    }
  }

  for (const mov of movements) {
    if (!invIds.has(mov.itemId)) {
      orphanMovementIds.push(mov.id!);
      issues.push({
        id: `omov-${mov.id}`,
        severity: 'warning',
        category: 'orphan_movement',
        message: `Orphan stock movement #${mov.id} references missing item #${mov.itemId}`,
      });
    }
  }

  // Recompute customer balances from completed sales credit minus payments
  const expectedBalances = new Map<number, number>();
  for (const s of sales) {
    if (s.status === 'completed' && s.customerId !== null && s.creditPaise > 0) {
      expectedBalances.set(
        s.customerId,
        (expectedBalances.get(s.customerId) ?? 0) + s.creditPaise
      );
    }
  }
  for (const p of payments) {
    expectedBalances.set(
      p.customerId,
      (expectedBalances.get(p.customerId) ?? 0) - p.amountPaise
    );
  }

  for (const cust of customers) {
    const expected = expectedBalances.get(cust.id!) ?? 0;
    if (cust.balancePaise !== expected) {
      ledgerMismatches.push({
        customerId: cust.id!,
        name: cust.name,
        storedPaise: cust.balancePaise,
        expectedPaise: expected,
      });
      issues.push({
        id: `led-${cust.id}`,
        severity: 'critical',
        category: 'ledger_mismatch',
        message: `Customer "${cust.name}" balance mismatch: stored ₹${(cust.balancePaise / 100).toFixed(
          2
        )} vs ledger ₹${(expected / 100).toFixed(2)}`,
      });
    }
  }

  // Check invoice counter vs max existing invoice number per prefix-year
  const maxSeqByPrefix = new Map<string, number>();
  for (const s of sales) {
    const match = s.invoiceNumber.match(/^(.+)-(\d+)$/);
    if (match) {
      const prefix = match[1];
      const seq = parseInt(match[2], 10);
      maxSeqByPrefix.set(prefix, Math.max(maxSeqByPrefix.get(prefix) ?? 0, seq));
    }
  }
  const counterMap = new Map(counters.map((c) => [c.id, c.seq]));
  for (const [counterId, maxSeq] of maxSeqByPrefix) {
    const storedSeq = counterMap.get(counterId) ?? 0;
    if (storedSeq < maxSeq) {
      counterUpdates.push({ counterId, expectedSeq: maxSeq });
      issues.push({
        id: `cnt-${counterId}`,
        severity: 'critical',
        category: 'counter_lag',
        message: `Invoice counter ${counterId} (${storedSeq}) is behind highest invoice (${maxSeq})`,
      });
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    healthy: issues.length === 0,
    issues,
    stats: {
      negativeStockIds,
      orphanSaleItemIds,
      orphanMovementIds,
      ledgerMismatches,
      counterUpdates,
    },
  };
}

export async function repairIntegrityIssues(
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<IntegrityReport> {
  const report = await runIntegrityCheck(database);
  if (report.healthy) return report;

  await createRollingSnapshot('pre_migration', database);

  await withWriteLock(() =>
    database.transaction(
      'rw',
      [
        database.inventory,
        database.saleItems,
        database.stockMovements,
        database.customers,
        database.counters,
        database.auditLogs,
      ],
      async () => {
        const now = new Date().toISOString();

        for (const itemId of report.stats.negativeStockIds) {
          await database.inventory.update(itemId, { stockMilliUnits: 0, updatedAt: now });
        }

        if (report.stats.orphanSaleItemIds.length) {
          await database.saleItems.bulkDelete(report.stats.orphanSaleItemIds);
        }

        if (report.stats.orphanMovementIds.length) {
          await database.stockMovements.bulkDelete(report.stats.orphanMovementIds);
        }

        for (const m of report.stats.ledgerMismatches) {
          await database.customers.update(m.customerId, {
            balancePaise: m.expectedPaise,
            updatedAt: now,
          });
        }

        for (const c of report.stats.counterUpdates) {
          await database.counters.put({
            id: c.counterId,
            seq: c.expectedSeq,
            updatedAt: now,
          });
        }

        await appendAuditLog(database, {
          actor,
          action: 'REPAIR',
          entityType: 'system',
          entityId: now,
          summary: `Repaired ${report.issues.length} database integrity issue(s)`,
        });
      }
    )
  );

  return runIntegrityCheck(database);
}
