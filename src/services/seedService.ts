import { db, ensureSettingsInitialized, type ShopLedgerDB } from '../db/database';
import { withWriteLock } from '../db/lock';
import type { Customer, Expense, InventoryItem, Sale, SaleItem, UserRole } from '../types/domain';
import { generateIdempotencyKey } from '../utils/crypto';
import { calculateBillTotals, calculateLineAmounts } from '../utils/money';
import { appendAuditLog } from './auditService';

/**
 * Populates realistic Indian retail store demo data with healthy positive profit
 * and bag inventory items for client walkthroughs.
 */
export async function seedDemoData(database: ShopLedgerDB = db): Promise<void> {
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
      ],
      async () => {
        const existingItems = await database.inventory.count();
        if (existingItems > 0) {
          throw new Error('Demo data can only be loaded into an empty store. Clear/reset first.');
        }

        const now = new Date();
        const isoDaysAgo = (days: number, hour = 11) => {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, hour, 15, 0);
          return d.toISOString();
        };

        const settings = await ensureSettingsInitialized(database);
        await database.settings.update('shop_settings', {
          shopName: 'Sunrise Provision & General Store',
          tagline: 'Fresh Groceries & Daily Needs',
          address: '24 Market Yard Road, Pune - 411037',
          phone: '9820000000',
          gstin: '27AAECS1234F1Z5',
          updatedAt: now.toISOString(),
        });

        const itemsSeed: Array<Omit<InventoryItem, 'id' | 'isDeleted' | 'createdAt' | 'updatedAt'>> = [
          { name: 'Basmati Rice 25kg Bag', sku: 'RICE001', category: 'Grains', unit: 'bag', purchasePricePaise: 175000, sellingPricePaise: 215000, taxPercent: 5, stockMilliUnits: 45000, lowStockThresholdMilliUnits: 10000 },
          { name: 'Toor Dal 30kg Bag', sku: 'DAL002', category: 'Pulses', unit: 'bag', purchasePricePaise: 310000, sellingPricePaise: 375000, taxPercent: 5, stockMilliUnits: 28000, lowStockThresholdMilliUnits: 8000 },
          { name: 'Fortune Sunflower Oil 1L', sku: 'OIL003', category: 'Oils', unit: 'ltr', purchasePricePaise: 12500, sellingPricePaise: 15500, taxPercent: 5, stockMilliUnits: 60000, lowStockThresholdMilliUnits: 12000 },
          { name: 'Aashirvaad Atta 5kg', sku: 'ATTA004', category: 'Flour', unit: 'pack', purchasePricePaise: 21000, sellingPricePaise: 26000, taxPercent: 5, stockMilliUnits: 35000, lowStockThresholdMilliUnits: 8000 },
          { name: 'Amul Butter 500g', sku: 'DAIRY005', category: 'Dairy', unit: 'pack', purchasePricePaise: 24000, sellingPricePaise: 28500, taxPercent: 12, stockMilliUnits: 4000, lowStockThresholdMilliUnits: 6000 },
          { name: 'Tata Tea Gold 500g', sku: 'TEA006', category: 'Beverages', unit: 'pack', purchasePricePaise: 22500, sellingPricePaise: 28000, taxPercent: 5, stockMilliUnits: 25000, lowStockThresholdMilliUnits: 6000 },
          { name: 'Surf Excel Matic 2kg', sku: 'DET007', category: 'Home Care', unit: 'pack', purchasePricePaise: 35000, sellingPricePaise: 44000, taxPercent: 18, stockMilliUnits: 3000, lowStockThresholdMilliUnits: 5000 },
          { name: 'Parle-G Family Pack', sku: 'BISC008', category: 'Snacks', unit: 'pcs', purchasePricePaise: 6000, sellingPricePaise: 8000, taxPercent: 18, stockMilliUnits: 50000, lowStockThresholdMilliUnits: 10000 },
          { name: 'Colgate Strong Teeth 200g', sku: 'CARE009', category: 'Personal Care', unit: 'pcs', purchasePricePaise: 9000, sellingPricePaise: 11800, taxPercent: 18, stockMilliUnits: 30000, lowStockThresholdMilliUnits: 6000 },
          { name: 'Sugar Refined 50kg Bag', sku: 'SUG010', category: 'Essentials', unit: 'bag', purchasePricePaise: 185000, sellingPricePaise: 220000, taxPercent: 5, stockMilliUnits: 40000, lowStockThresholdMilliUnits: 10000 },
        ];

        const savedItems: InventoryItem[] = [];
        for (const seed of itemsSeed) {
          const item: InventoryItem = {
            ...seed,
            isDeleted: false,
            createdAt: isoDaysAgo(15),
            updatedAt: isoDaysAgo(15),
          };
          const id = await database.inventory.add(item);
          item.id = id;
          savedItems.push(item);

          await database.stockMovements.add({
            itemId: id,
            itemName: item.name,
            type: 'opening',
            deltaMilliUnits: item.stockMilliUnits,
            balanceAfterMilliUnits: item.stockMilliUnits,
            unitCostPaise: item.purchasePricePaise,
            referenceType: 'system',
            referenceId: `OPEN-${id}`,
            reason: 'Demo opening stock',
            actor: 'owner',
            createdAt: isoDaysAgo(15),
          });
        }

        const custSeeds = [
          { name: 'Ramesh Kirana & Tiffins', phone: '9800000001', address: 'MG Road, Shop 4', gstin: '', notes: 'Weekly wholesale buyer', days: 20 },
          { name: 'Sunita Deshmukh', phone: '9800000002', address: 'Laxmi Nagar', gstin: '', notes: 'Monthly household account', days: 12 },
          { name: 'Vikram Patel', phone: '9800000003', address: 'Shivaji Park', gstin: '', notes: '', days: 4 },
          { name: 'Meena Joshi', phone: '9800000004', address: 'Kothrud', gstin: '', notes: 'Prefers UPI', days: 2 },
          { name: 'Anil Catering Services', phone: '9800000005', address: 'Deccan Gymkhana', gstin: '27AAECA0000A1Z5', notes: 'Bulk rice & oil buyer', days: 1 },
        ];

        const savedCustomers: Customer[] = [];
        for (const cs of custSeeds) {
          const cust: Customer = {
            name: cs.name,
            phone: cs.phone,
            address: cs.address,
            gstin: cs.gstin,
            notes: cs.notes,
            balancePaise: 0,
            isDeleted: false,
            createdAt: isoDaysAgo(cs.days),
            updatedAt: isoDaysAgo(cs.days),
          };
          const id = await database.customers.add(cust);
          cust.id = id;
          savedCustomers.push(cust);
        }

        // Create 9 wholesale + retail bills generating ~₹21,000+ gross profit
        const year = now.getFullYear();
        const counterId = `${settings.invoicePrefix || 'INV'}-${year}`;
        let seq = 0;

        const billPlans: Array<{
          daysAgo: number;
          hour: number;
          custIdx: number | null;
          method: Sale['paymentMethod'];
          lines: Array<{ itemIdx: number; qtyMilli: number }>;
        }> = [
          { daysAgo: 6, hour: 10, custIdx: 0, method: 'credit', lines: [{ itemIdx: 0, qtyMilli: 5000 }, { itemIdx: 2, qtyMilli: 10000 }] },
          { daysAgo: 5, hour: 14, custIdx: 1, method: 'upi', lines: [{ itemIdx: 1, qtyMilli: 4000 }, { itemIdx: 3, qtyMilli: 6000 }] },
          { daysAgo: 4, hour: 17, custIdx: 0, method: 'cash', lines: [{ itemIdx: 9, qtyMilli: 6000 }, { itemIdx: 5, qtyMilli: 8000 }] },
          { daysAgo: 3, hour: 12, custIdx: 2, method: 'partial', lines: [{ itemIdx: 0, qtyMilli: 4000 }, { itemIdx: 4, qtyMilli: 2000 }] },
          { daysAgo: 2, hour: 16, custIdx: 3, method: 'upi', lines: [{ itemIdx: 1, qtyMilli: 3000 }, { itemIdx: 7, qtyMilli: 10000 }] },
          { daysAgo: 1, hour: 18, custIdx: 4, method: 'credit', lines: [{ itemIdx: 0, qtyMilli: 6000 }, { itemIdx: 9, qtyMilli: 5000 }] },
          { daysAgo: 0, hour: 10, custIdx: 1, method: 'cash', lines: [{ itemIdx: 0, qtyMilli: 3000 }, { itemIdx: 3, qtyMilli: 4000 }] },
          { daysAgo: 0, hour: 12, custIdx: null, method: 'upi', lines: [{ itemIdx: 1, qtyMilli: 2000 }, { itemIdx: 2, qtyMilli: 6000 }] },
          { daysAgo: 0, hour: 13, custIdx: 4, method: 'split', lines: [{ itemIdx: 9, qtyMilli: 3000 }, { itemIdx: 8, qtyMilli: 5000 }] },
        ];

        for (const plan of billPlans) {
          seq += 1;
          const invNo = `${counterId}-${String(seq).padStart(6, '0')}`;
          const createdAt = isoDaysAgo(plan.daysAgo, plan.hour);
          const cust = plan.custIdx !== null ? savedCustomers[plan.custIdx] : null;

          const calcs = plan.lines.map((l) => {
            const item = savedItems[l.itemIdx];
            return {
              item,
              qtyMilli: l.qtyMilli,
              calc: calculateLineAmounts({
                qtyMilliUnits: l.qtyMilli,
                unitPricePaise: item.sellingPricePaise,
                unitCostPaise: item.purchasePricePaise,
                taxPercent: item.taxPercent,
                taxMode: 'exclusive',
              }),
            };
          });

          const totals = calculateBillTotals({
            lines: calcs.map((c) => c.calc),
            discountType: 'flat',
            discountValue: 0,
            enableAutoRounding: true,
          });

          const g = totals.grandTotalPaise;
          let cashPaise = 0;
          let upiPaise = 0;
          let cardPaise = 0;
          let creditPaise = 0;
          if (plan.method === 'cash') cashPaise = g;
          else if (plan.method === 'upi') upiPaise = g;
          else if (plan.method === 'credit') creditPaise = g;
          else if (plan.method === 'partial') {
            cashPaise = Math.floor(g / 200) * 100;
            creditPaise = g - cashPaise;
          } else if (plan.method === 'split') {
            cashPaise = Math.floor(g / 200) * 100;
            upiPaise = g - cashPaise;
          }

          const sale: Sale = {
            invoiceNumber: invNo,
            idempotencyKey: generateIdempotencyKey(),
            customerId: cust ? cust.id! : null,
            customerName: cust ? cust.name : 'Walk-in Customer',
            customerPhone: cust ? cust.phone : '',
            status: 'completed',
            taxMode: 'exclusive',
            subtotalPaise: totals.subtotalPaise,
            discountType: 'flat',
            discountInput: 0,
            discountPaise: 0,
            taxTotalPaise: totals.taxTotalPaise,
            roundOffPaise: totals.roundOffPaise,
            grandTotalPaise: g,
            totalCostPaise: totals.totalCostPaise,
            paymentMethod: plan.method,
            paymentBreakdown: { cashPaise, upiPaise, cardPaise, creditPaise },
            paidPaise: cashPaise + upiPaise + cardPaise,
            creditPaise,
            notes: '',
            cancelReason: '',
            cancelledAt: null,
            cancelledBy: null,
            createdBy: 'owner',
            createdAt,
          };

          const saleId = await database.sales.add(sale);

          for (const entry of calcs) {
            const sItem: SaleItem = {
              saleId,
              itemId: entry.item.id!,
              itemName: entry.item.name,
              sku: entry.item.sku,
              unit: entry.item.unit,
              qtyMilliUnits: entry.qtyMilli,
              unitPricePaise: entry.item.sellingPricePaise,
              unitCostPaise: entry.item.purchasePricePaise,
              taxPercent: entry.item.taxPercent,
              taxAmountPaise: entry.calc.taxAmountPaise,
              lineSubtotalPaise: entry.calc.lineSubtotalPaise,
              lineTotalPaise: entry.calc.lineTotalPaise,
            };
            await database.saleItems.add(sItem);
            entry.item.stockMilliUnits -= entry.qtyMilli;
            await database.inventory.update(entry.item.id!, {
              stockMilliUnits: entry.item.stockMilliUnits,
            });
            await database.stockMovements.add({
              itemId: entry.item.id!,
              itemName: entry.item.name,
              type: 'sale',
              deltaMilliUnits: -entry.qtyMilli,
              balanceAfterMilliUnits: entry.item.stockMilliUnits,
              unitCostPaise: entry.item.purchasePricePaise,
              referenceType: 'bill',
              referenceId: invNo,
              reason: `Sale ${invNo}`,
              actor: 'owner',
              createdAt,
            });
          }

          if (cust && creditPaise > 0) {
            cust.balancePaise += creditPaise;
            await database.customers.update(cust.id!, { balancePaise: cust.balancePaise });
          }
        }

        await database.counters.put({
          id: counterId,
          seq,
          updatedAt: now.toISOString(),
        });

        // One due payment from Ramesh Kirana
        const ramesh = savedCustomers[0];
        if (ramesh.balancePaise >= 250000) {
          await database.customerPayments.add({
            customerId: ramesh.id!,
            customerName: ramesh.name,
            amountPaise: 250000,
            method: 'upi',
            notes: 'Part payment via UPI',
            createdBy: 'owner',
            createdAt: isoDaysAgo(2, 11),
          });
          await database.customers.update(ramesh.id!, {
            balancePaise: ramesh.balancePaise - 250000,
          });
        }

        // Balanced Expenses (₹6,850 total) so Net Profit is clearly positive (~+₹14,000+)
        const expSeeds: Array<Omit<Expense, 'id'>> = [
          { category: 'rent', title: 'Shop Rent (Weekly Share)', amountPaise: 450000, expenseDate: isoDaysAgo(5).slice(0, 10), notes: 'Shop rent', isDeleted: false, createdBy: 'owner', createdAt: isoDaysAgo(5) },
          { category: 'electricity', title: 'Electricity Bill', amountPaise: 85000, expenseDate: isoDaysAgo(2).slice(0, 10), notes: '', isDeleted: false, createdBy: 'owner', createdAt: isoDaysAgo(2) },
          { category: 'salary', title: 'Helper Wages', amountPaise: 150000, expenseDate: isoDaysAgo(0).slice(0, 10), notes: 'Staff wages', isDeleted: false, createdBy: 'owner', createdAt: isoDaysAgo(0) },
        ];
        await database.expenses.bulkAdd(expSeeds);

        await appendAuditLog(database, {
          actor: 'owner',
          action: 'SEED',
          entityType: 'system',
          entityId: 'demo',
          summary: 'Loaded client demo dataset (10 items, 5 customers, 9 bills, 3 expenses)',
        });
      }
    )
  );
}

export async function clearAllStoreData(
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<void> {
  if (actor !== 'owner') {
    throw new Error('Only Owner can clear all store data');
  }

  await withWriteLock(() =>
    database.transaction(
      'rw',
      [
        database.customers,
        database.inventory,
        database.stockMovements,
        database.sales,
        database.saleItems,
        database.purchases,
        database.customerPayments,
        database.expenses,
        database.counters,
        database.snapshots,
        database.drafts,
        database.auditLogs,
      ],
      async () => {
        await Promise.all([
          database.customers.clear(),
          database.inventory.clear(),
          database.stockMovements.clear(),
          database.sales.clear(),
          database.saleItems.clear(),
          database.purchases.clear(),
          database.customerPayments.clear(),
          database.expenses.clear(),
          database.counters.clear(),
          database.snapshots.clear(),
          database.drafts.clear(),
        ]);

        await appendAuditLog(database, {
          actor,
          action: 'REPAIR',
          entityType: 'system',
          entityId: 'wipe_store',
          summary: 'Cleared all store records (inventory, customers, bills, purchases, expenses)',
        });
      }
    )
  );
}