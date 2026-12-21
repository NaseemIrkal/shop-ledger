import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShopLedgerDB } from '../db/database';
import { cancelSale, createSale } from '../services/billingService';
import {
  createCustomer,
  getCustomerLedger,
  recordCustomerPayment,
} from '../services/customerService';
import { computeDashboardMetrics } from '../services/dashboardService';
import {
  adjustInventoryStock,
  createInventoryItem,
  recordPurchaseStockIn,
} from '../services/inventoryService';
import { runIntegrityCheck } from '../services/integrityService';

describe('Billing, Stock Deduction, Rollback & Customer Ledger', () => {
  let testDb: ShopLedgerDB;

  beforeEach(async () => {
    testDb = new ShopLedgerDB(`TestShopDB_${Date.now()}_${Math.random()}`);
    await testDb.open();
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('deducts stock, updates customer udhaar, prevents double-submit, and reverses on cancel', async () => {
    const rice = await createInventoryItem(
      {
        name: 'Basmati Rice',
        sku: 'RICE-01',
        category: 'Grains',
        unit: 'kg',
        purchasePricePaise: 8000,
        sellingPricePaise: 10000,
        taxPercent: 5,
        stockMilliUnits: 10000, // 10 kg
        lowStockThresholdMilliUnits: 2000,
      },
      'owner',
      testDb
    );

    const cust = await createCustomer(
      { name: 'Ramesh', phone: '9876543210', address: 'Pune', gstin: '', notes: '' },
      'owner',
      testDb
    );

    const result1 = await createSale(
      {
        idempotencyKey: 'key-1',
        customerId: cust.id!,
        items: [{ itemId: rice.id!, qtyMilliUnits: 2000 }], // 2 kg -> ₹200 + 5% = ₹210
        discountType: 'flat',
        discountValue: 0,
        paymentMethod: 'partial',
        paymentBreakdown: { cashPaise: 10000, upiPaise: 0, cardPaise: 0 },
        notes: '',
      },
      'owner',
      testDb
    );

    expect(result1.sale.grandTotalPaise).toBe(21000);
    expect(result1.sale.creditPaise).toBe(11000);
    expect(result1.sale.invoiceNumber).toMatch(/^INV-\d{4}-000001$/);

    // Double submit with same idempotencyKey returns existing bill without deducting stock again
    const duplicate = await createSale(
      {
        idempotencyKey: 'key-1',
        customerId: cust.id!,
        items: [{ itemId: rice.id!, qtyMilliUnits: 2000 }],
        discountType: 'flat',
        discountValue: 0,
        paymentMethod: 'partial',
        paymentBreakdown: { cashPaise: 10000, upiPaise: 0, cardPaise: 0 },
        notes: '',
      },
      'owner',
      testDb
    );
    expect(duplicate.sale.id).toBe(result1.sale.id);

    const afterSaleRice = await testDb.inventory.get(rice.id!);
    expect(afterSaleRice?.stockMilliUnits).toBe(8000);

    const afterSaleCust = await testDb.customers.get(cust.id!);
    expect(afterSaleCust?.balancePaise).toBe(11000);

    // Record customer payment of ₹60
    await recordCustomerPayment(
      { customerId: cust.id!, amountPaise: 6000, method: 'upi', notes: 'Part pay' },
      'owner',
      testDb
    );
    expect((await testDb.customers.get(cust.id!))?.balancePaise).toBe(5000);

    // Integrity check passes
    const integrity = await runIntegrityCheck(testDb);
    expect(integrity.healthy).toBe(true);

    // Ledger shows bill + payment
    const ledger = await getCustomerLedger(cust.id!, testDb);
    expect(ledger).toHaveLength(2);
    expect(ledger[1].runningBalancePaise).toBe(5000);

    // Cancel sale -> restores 2 kg stock & reverses ₹110 credit
    await cancelSale(result1.sale.id!, 'Customer returned', 'owner', testDb);
    expect((await testDb.inventory.get(rice.id!))?.stockMilliUnits).toBe(10000);
    expect((await testDb.customers.get(cust.id!))?.balancePaise).toBe(-6000);
    expect((await testDb.sales.get(result1.sale.id!))?.status).toBe('cancelled');
  });

  it('rolls back entire transaction when second item has insufficient stock', async () => {
    const itemA = await createInventoryItem(
      {
        name: 'Item A',
        sku: 'SKU-A',
        category: 'Gen',
        unit: 'pcs',
        purchasePricePaise: 5000,
        sellingPricePaise: 7000,
        taxPercent: 0,
        stockMilliUnits: 5000, // 5 pcs
        lowStockThresholdMilliUnits: 1000,
      },
      'owner',
      testDb
    );
    const itemB = await createInventoryItem(
      {
        name: 'Item B',
        sku: 'SKU-B',
        category: 'Gen',
        unit: 'pcs',
        purchasePricePaise: 5000,
        sellingPricePaise: 7000,
        taxPercent: 0,
        stockMilliUnits: 1000, // 1 pc
        lowStockThresholdMilliUnits: 1000,
      },
      'owner',
      testDb
    );

    await expect(
      createSale(
        {
          idempotencyKey: 'rollback-test',
          customerId: null,
          items: [
            { itemId: itemA.id!, qtyMilliUnits: 2000 },
            { itemId: itemB.id!, qtyMilliUnits: 3000 }, // exceeds 1 pc
          ],
          discountType: 'flat',
          discountValue: 0,
          paymentMethod: 'cash',
          paymentBreakdown: { cashPaise: 35000, upiPaise: 0, cardPaise: 0 },
          notes: '',
        },
        'owner',
        testDb
      )
    ).rejects.toThrow(/Insufficient stock/);

    // Item A must still have full 5 pcs (zero partial writes!)
    expect((await testDb.inventory.get(itemA.id!))?.stockMilliUnits).toBe(5000);
    expect(await testDb.sales.count()).toBe(0);
    expect(await testDb.counters.count()).toBe(0);
  });

  it('handles Purchase Stock-In, manual adjustment, and dashboard computation', async () => {
    const sugar = await createInventoryItem(
      {
        name: 'Sugar',
        sku: 'SUG-1',
        category: 'Essentials',
        unit: 'kg',
        purchasePricePaise: 4000,
        sellingPricePaise: 5000,
        taxPercent: 0,
        stockMilliUnits: 5000,
        lowStockThresholdMilliUnits: 2000,
      },
      'owner',
      testDb
    );

    await recordPurchaseStockIn(
      {
        supplierName: 'Metro Wholesale',
        supplierInvoiceNo: 'MW-99',
        purchaseDate: '2026-12-09',
        notes: '',
        items: [{ itemId: sugar.id!, qtyMilliUnits: 10000, unitCostPaise: 4200 }],
      },
      'owner',
      testDb
    );

    let updated = await testDb.inventory.get(sugar.id!);
    expect(updated?.stockMilliUnits).toBe(15000);
    expect(updated?.purchasePricePaise).toBe(4200);

    await adjustInventoryStock(
      { itemId: sugar.id!, deltaMilliUnits: -1000, reason: 'Spilled bag' },
      'owner',
      testDb
    );
    updated = await testDb.inventory.get(sugar.id!);
    expect(updated?.stockMilliUnits).toBe(14000);

    const metrics = await computeDashboardMetrics(testDb);
    expect(metrics.todayBillCount).toBe(0);
    expect(metrics.lowStockItems).toHaveLength(0);
  });
});
