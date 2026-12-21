import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShopLedgerDB } from '../db/database';
import { createDefaultShopSettings } from '../db/defaults';
import { migrateBackupToCurrent } from '../db/migrations';
import {
  exportBackupPayload,
  restoreFromBackupJson,
  verifyAndMigrateBackup,
} from '../services/backupService';
import { createSale } from '../services/billingService';
import { createCustomer } from '../services/customerService';
import { computeDashboardMetrics } from '../services/dashboardService';
import { createInventoryItem } from '../services/inventoryService';
import { repairIntegrityIssues, runIntegrityCheck } from '../services/integrityService';
import type { BackupPayload } from '../types/domain';
import { sha256Hex } from '../utils/crypto';

describe('Schema Migrations, Backup Checksum, Integrity Repair & Scale', () => {
  let testDb: ShopLedgerDB;

  beforeEach(async () => {
    testDb = new ShopLedgerDB(`TestMigDB_${Date.now()}_${Math.random()}`);
    await testDb.open();
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('migrates schema v1 backup cleanly into v2 and rejects tampered checksums', async () => {
    const v1Data: BackupPayload['data'] = {
      settings: [{ ...createDefaultShopSettings() }],
      customers: [],
      inventory: [],
      stockMovements: [],
      sales: [],
      saleItems: [],
      purchases: [],
      customerPayments: [],
      expenses: [],
      counters: [],
      auditLogs: [],
    };
    const checksum = await sha256Hex(JSON.stringify(v1Data));
    const v1Payload: BackupPayload = {
      appVersion: '0.9.0',
      schemaVersion: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      checksum,
      data: v1Data,
    };

    const migrated = migrateBackupToCurrent(v1Payload);
    expect(migrated.schemaVersion).toBe(2);

    const verified = await verifyAndMigrateBackup(JSON.stringify(v1Payload));
    expect(verified.schemaVersion).toBe(2);

    // Tamper with payload
    const tampered = { ...v1Payload, data: { ...v1Data, customers: [{ id: 99 } as never] } };
    await expect(verifyAndMigrateBackup(JSON.stringify(tampered))).rejects.toThrow(
      /checksum verification failed/i
    );
  });

  it('creates pre-restore safety snapshot and restores full backup', async () => {
    await createInventoryItem(
      {
        name: 'Item One',
        sku: 'ONE-1',
        category: 'Gen',
        unit: 'pcs',
        purchasePricePaise: 1000,
        sellingPricePaise: 1500,
        taxPercent: 0,
        stockMilliUnits: 10000,
        lowStockThresholdMilliUnits: 1000,
      },
      'owner',
      testDb
    );

    const backup = await exportBackupPayload(testDb);
    const json = JSON.stringify(backup);

    // Mutate DB after backup
    await createCustomer(
      { name: 'Temp Cust', phone: '9000000000', address: '', gstin: '', notes: '' },
      'owner',
      testDb
    );
    expect(await testDb.customers.count()).toBe(1);

    await restoreFromBackupJson(json, 'owner', testDb);
    expect(await testDb.customers.count()).toBe(0);
    expect(await testDb.inventory.count()).toBe(1);
    expect(await testDb.snapshots.count()).toBe(1); // pre_restore snapshot created
  });

  it('detects and repairs negative stock and customer ledger mismatch', async () => {
    const item = await createInventoryItem(
      {
        name: 'Broken Stock',
        sku: 'BRK-1',
        category: 'Gen',
        unit: 'pcs',
        purchasePricePaise: 1000,
        sellingPricePaise: 2000,
        taxPercent: 0,
        stockMilliUnits: 5000,
        lowStockThresholdMilliUnits: 1000,
      },
      'owner',
      testDb
    );
    const cust = await createCustomer(
      { name: 'Ledger Cust', phone: '9111111111', address: '', gstin: '', notes: '' },
      'owner',
      testDb
    );

    // Inject corruption directly
    await testDb.inventory.update(item.id!, { stockMilliUnits: -2000 });
    await testDb.customers.update(cust.id!, { balancePaise: 99900 });

    const bad = await runIntegrityCheck(testDb);
    expect(bad.healthy).toBe(false);
    expect(bad.issues.length).toBeGreaterThanOrEqual(2);

    const fixed = await repairIntegrityIssues('owner', testDb);
    expect(fixed.healthy).toBe(true);
    expect((await testDb.inventory.get(item.id!))?.stockMilliUnits).toBe(0);
    expect((await testDb.customers.get(cust.id!))?.balancePaise).toBe(0);
  });

  it('handles 500+ bills and computes dashboard metrics efficiently', async () => {
    const item = await createInventoryItem(
      {
        name: 'Fast Moving SKU',
        sku: 'FAST-1',
        category: 'Gen',
        unit: 'pcs',
        purchasePricePaise: 1000,
        sellingPricePaise: 1500,
        taxPercent: 5,
        stockMilliUnits: 1_000_000, // 1000 pcs
        lowStockThresholdMilliUnits: 5000,
      },
      'owner',
      testDb
    );

    for (let i = 0; i < 500; i++) {
      await createSale(
        {
          idempotencyKey: `perf-${i}`,
          customerId: null,
          items: [{ itemId: item.id!, qtyMilliUnits: 1000 }],
          discountType: 'flat',
          discountValue: 0,
          paymentMethod: i % 2 === 0 ? 'cash' : 'upi',
          paymentBreakdown: { cashPaise: 0, upiPaise: 0, cardPaise: 0 },
          notes: '',
        },
        'owner',
        testDb
      );
    }

    expect(await testDb.sales.count()).toBe(500);
    const t0 = Date.now();
    const metrics = await computeDashboardMetrics(testDb);
    const elapsedMs = Date.now() - t0;

    expect(metrics.todayBillCount).toBe(500);
    expect(elapsedMs).toBeLessThan(3000);
  }, 30000);
});
