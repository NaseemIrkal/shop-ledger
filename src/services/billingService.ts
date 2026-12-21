import { db, ensureSettingsInitialized, type ShopLedgerDB } from '../db/database';
import { createEmptyBillingDraft } from '../db/defaults';
import { withWriteLock } from '../db/lock';
import type {
  BillingDraft,
  PaymentBreakdown,
  PaymentMethod,
  Sale,
  SaleItem,
  UserRole,
} from '../types/domain';
import { calculateBillTotals, calculateLineAmounts } from '../utils/money';
import { requireNonEmpty } from '../utils/validation';
import { appendAuditLog } from './auditService';

export interface CreateSaleLineInput {
  itemId: number;
  qtyMilliUnits: number;
  customUnitPricePaise?: number;
}

export interface CreateSaleInput {
  idempotencyKey: string;
  customerId: number | null;
  items: CreateSaleLineInput[];
  discountType: 'flat' | 'percent';
  discountValue: number; // flat paise or percent 0..100
  paymentMethod: PaymentMethod;
  paymentBreakdown: {
    cashPaise: number;
    upiPaise: number;
    cardPaise: number;
  };
  notes: string;
}

export interface CreatedSaleResult {
  sale: Sale;
  items: SaleItem[];
  shouldAutoSnapshot: boolean;
}

export async function createSale(
  input: CreateSaleInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<CreatedSaleResult> {
  if (!input.idempotencyKey.trim()) {
    throw new Error('Missing idempotency key');
  }
  if (!input.items.length) {
    throw new Error('Add at least one item to generate a bill');
  }

  // Merge duplicate itemIds if somehow passed separately so stock check is accurate
  const mergedMap = new Map<number, CreateSaleLineInput>();
  for (const line of input.items) {
    if (line.qtyMilliUnits <= 0 || !Number.isInteger(line.qtyMilliUnits)) {
      throw new Error('Item quantity must be greater than zero');
    }
    const prev = mergedMap.get(line.itemId);
    if (prev) {
      prev.qtyMilliUnits += line.qtyMilliUnits;
    } else {
      mergedMap.set(line.itemId, { ...line });
    }
  }
  const mergedLines = Array.from(mergedMap.values());

  return withWriteLock(() =>
    database.transaction(
      'rw',
      [
        database.settings,
        database.customers,
        database.inventory,
        database.stockMovements,
        database.sales,
        database.saleItems,
        database.counters,
        database.auditLogs,
        database.drafts,
      ],
      async () => {
        // 1. Idempotency guard (prevents double-submit)
        const existingSale = await database.sales
          .where('idempotencyKey')
          .equals(input.idempotencyKey)
          .first();
        if (existingSale) {
          const existingItems = await database.saleItems
            .where('saleId')
            .equals(existingSale.id!)
            .toArray();
          return { sale: existingSale, items: existingItems, shouldAutoSnapshot: false };
        }

        const settings = await ensureSettingsInitialized(database);

        // 2. Customer check
        let customerName = 'Walk-in Customer';
        let customerPhone = '';
        let customerRecord = null;
        if (input.customerId !== null) {
          customerRecord = await database.customers.get(input.customerId);
          if (!customerRecord || customerRecord.isDeleted) {
            throw new Error('Selected customer not found');
          }
          customerName = customerRecord.name;
          customerPhone = customerRecord.phone;
        }

        // 3. Validate stock & calculate line items
        const now = new Date().toISOString();
        const year = new Date().getFullYear();
        const counterId = `${settings.invoicePrefix || 'INV'}-${year}`;

        const loadedItems = [];
        const calculatedLines = [];

        for (const line of mergedLines) {
          const invItem = await database.inventory.get(line.itemId);
          if (!invItem || invItem.isDeleted) {
            throw new Error(`Item #${line.itemId} not found or deleted`);
          }
          if (invItem.stockMilliUnits < line.qtyMilliUnits) {
            throw new Error(
              `Insufficient stock for "${invItem.name}" (available: ${invItem.stockMilliUnits / 1000} ${invItem.unit}, requested: ${line.qtyMilliUnits / 1000} ${invItem.unit})`
            );
          }

          const unitPricePaise =
            line.customUnitPricePaise !== undefined && actor === 'owner'
              ? line.customUnitPricePaise
              : invItem.sellingPricePaise;

          const calc = calculateLineAmounts({
            qtyMilliUnits: line.qtyMilliUnits,
            unitPricePaise,
            unitCostPaise: invItem.purchasePricePaise,
            taxPercent: invItem.taxPercent,
            taxMode: settings.taxMode,
          });

          loadedItems.push({ invItem, line, unitPricePaise, calc });
          calculatedLines.push(calc);
        }

        const billTotals = calculateBillTotals({
          lines: calculatedLines,
          discountType: input.discountType,
          discountValue: input.discountValue,
          enableAutoRounding: settings.enableAutoRounding,
        });

        // 4. Validate payment breakdown
        const { cashPaise, upiPaise, cardPaise } = input.paymentBreakdown;
        if (cashPaise < 0 || upiPaise < 0 || cardPaise < 0) {
          throw new Error('Payment amounts cannot be negative');
        }
        if (
          !Number.isInteger(cashPaise) ||
          !Number.isInteger(upiPaise) ||
          !Number.isInteger(cardPaise)
        ) {
          throw new Error('Payment amounts must be valid integer paise');
        }

        let breakdown: PaymentBreakdown;
        const grand = billTotals.grandTotalPaise;

        if (input.paymentMethod === 'cash') {
          breakdown = { cashPaise: grand, upiPaise: 0, cardPaise: 0, creditPaise: 0 };
        } else if (input.paymentMethod === 'upi') {
          breakdown = { cashPaise: 0, upiPaise: grand, cardPaise: 0, creditPaise: 0 };
        } else if (input.paymentMethod === 'card') {
          breakdown = { cashPaise: 0, upiPaise: 0, cardPaise: grand, creditPaise: 0 };
        } else if (input.paymentMethod === 'credit') {
          if (input.customerId === null) {
            throw new Error('Select a saved customer for Credit (Udhaar) bills');
          }
          breakdown = { cashPaise: 0, upiPaise: 0, cardPaise: 0, creditPaise: grand };
        } else if (input.paymentMethod === 'split') {
          const paidSum = cashPaise + upiPaise + cardPaise;
          if (paidSum !== grand) {
            throw new Error(
              `Split payment total (₹${(paidSum / 100).toFixed(2)}) must equal bill total (₹${(grand / 100).toFixed(2)})`
            );
          }
          breakdown = { cashPaise, upiPaise, cardPaise, creditPaise: 0 };
        } else {
          // partial
          if (input.customerId === null) {
            throw new Error('Select a saved customer for Partial Credit bills');
          }
          const paidSum = cashPaise + upiPaise + cardPaise;
          if (paidSum >= grand) {
            throw new Error('For Partial payment, paid amount must be less than total bill');
          }
          breakdown = {
            cashPaise,
            upiPaise,
            cardPaise,
            creditPaise: grand - paidSum,
          };
        }

        const paidPaise = breakdown.cashPaise + breakdown.upiPaise + breakdown.cardPaise;
        const creditPaise = breakdown.creditPaise;

        // 5. Generate monotonic sequential invoice number
        const counter = await database.counters.get(counterId);
        const nextSeq = (counter?.seq ?? 0) + 1;
        await database.counters.put({
          id: counterId,
          seq: nextSeq,
          updatedAt: now,
        });
        const invoiceNumber = `${counterId}-${String(nextSeq).padStart(6, '0')}`;

        // 6. Create Sale record
        const sale: Sale = {
          invoiceNumber,
          idempotencyKey: input.idempotencyKey,
          customerId: input.customerId,
          customerName,
          customerPhone,
          status: 'completed',
          taxMode: settings.taxMode,
          subtotalPaise: billTotals.subtotalPaise,
          discountType: input.discountType,
          discountInput: input.discountValue,
          discountPaise: billTotals.discountPaise,
          taxTotalPaise: billTotals.taxTotalPaise,
          roundOffPaise: billTotals.roundOffPaise,
          grandTotalPaise: billTotals.grandTotalPaise,
          totalCostPaise: billTotals.totalCostPaise,
          paymentMethod: input.paymentMethod,
          paymentBreakdown: breakdown,
          paidPaise,
          creditPaise,
          notes: (input.notes || '').trim().slice(0, 300),
          cancelReason: '',
          cancelledAt: null,
          cancelledBy: null,
          createdBy: actor,
          createdAt: now,
        };

        const saleId = await database.sales.add(sale);
        sale.id = saleId;

        // 7. Deduct stock + create SaleItems + StockMovements
        const createdSaleItems: SaleItem[] = [];
        for (const entry of loadedItems) {
          const { invItem, line, unitPricePaise, calc } = entry;
          const newStock = invItem.stockMilliUnits - line.qtyMilliUnits;
          await database.inventory.update(invItem.id!, {
            stockMilliUnits: newStock,
            updatedAt: now,
          });

          const saleItem: SaleItem = {
            saleId,
            itemId: invItem.id!,
            itemName: invItem.name,
            sku: invItem.sku,
            unit: invItem.unit,
            qtyMilliUnits: line.qtyMilliUnits,
            unitPricePaise,
            unitCostPaise: invItem.purchasePricePaise,
            taxPercent: invItem.taxPercent,
            taxAmountPaise: calc.taxAmountPaise,
            lineSubtotalPaise: calc.lineSubtotalPaise,
            lineTotalPaise: calc.lineTotalPaise,
          };
          const saleItemId = await database.saleItems.add(saleItem);
          saleItem.id = saleItemId;
          createdSaleItems.push(saleItem);

          await database.stockMovements.add({
            itemId: invItem.id!,
            itemName: invItem.name,
            type: 'sale',
            deltaMilliUnits: -line.qtyMilliUnits,
            balanceAfterMilliUnits: newStock,
            unitCostPaise: invItem.purchasePricePaise,
            referenceType: 'bill',
            referenceId: invoiceNumber,
            reason: `Sale ${invoiceNumber}`,
            actor,
            createdAt: now,
          });
        }

        // 8. Update customer ledger if credit > 0
        if (creditPaise > 0 && customerRecord) {
          await database.customers.update(customerRecord.id!, {
            balancePaise: customerRecord.balancePaise + creditPaise,
            updatedAt: now,
          });
        }

        // 9. Clear active draft + track snapshot counter
        await database.drafts.put(createEmptyBillingDraft());
        const newSnapshotCounter = (settings.billsSinceLastSnapshot ?? 0) + 1;
        await database.settings.update('shop_settings', {
          billsSinceLastSnapshot: newSnapshotCounter,
          updatedAt: now,
        });

        // 10. Append audit log
        await appendAuditLog(database, {
          actor,
          action: 'CREATE',
          entityType: 'sale',
          entityId: invoiceNumber,
          summary: `Created bill ${invoiceNumber} for ${customerName} (₹${(sale.grandTotalPaise / 100).toFixed(2)}, ${sale.paymentMethod})`,
        });

        const shouldAutoSnapshot =
          settings.autoSnapshotBills > 0 && newSnapshotCounter >= settings.autoSnapshotBills;

        return { sale, items: createdSaleItems, shouldAutoSnapshot };
      }
    )
  );
}

export async function cancelSale(
  saleId: number,
  rawReason: string,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<Sale> {
  const reason = requireNonEmpty(rawReason, 'Cancellation / Return reason', 200);

  return withWriteLock(() =>
    database.transaction(
      'rw',
      [
        database.sales,
        database.saleItems,
        database.inventory,
        database.stockMovements,
        database.customers,
        database.auditLogs,
      ],
      async () => {
        const sale = await database.sales.get(saleId);
        if (!sale) throw new Error('Invoice not found');
        if (sale.status === 'cancelled') {
          throw new Error(`Invoice ${sale.invoiceNumber} is already cancelled`);
        }

        const now = new Date().toISOString();
        const items = await database.saleItems.where('saleId').equals(saleId).toArray();

        for (const sItem of items) {
          const invItem = await database.inventory.get(sItem.itemId);
          if (invItem) {
            const restoredStock = invItem.stockMilliUnits + sItem.qtyMilliUnits;
            await database.inventory.update(invItem.id!, {
              stockMilliUnits: restoredStock,
              updatedAt: now,
            });
            await database.stockMovements.add({
              itemId: invItem.id!,
              itemName: invItem.name,
              type: 'sale_cancel',
              deltaMilliUnits: sItem.qtyMilliUnits,
              balanceAfterMilliUnits: restoredStock,
              unitCostPaise: sItem.unitCostPaise,
              referenceType: 'bill',
              referenceId: sale.invoiceNumber,
              reason: `Cancelled/Returned ${sale.invoiceNumber}: ${reason}`,
              actor,
              createdAt: now,
            });
          }
        }

        if (sale.creditPaise > 0 && sale.customerId !== null) {
          const customer = await database.customers.get(sale.customerId);
          if (customer) {
            await database.customers.update(customer.id!, {
              balancePaise: customer.balancePaise - sale.creditPaise,
              updatedAt: now,
            });
          }
        }

        const updatedSale: Sale = {
          ...sale,
          status: 'cancelled',
          cancelReason: reason,
          cancelledAt: now,
          cancelledBy: actor,
        };
        await database.sales.put(updatedSale);

        await appendAuditLog(database, {
          actor,
          action: 'CANCEL',
          entityType: 'sale',
          entityId: sale.invoiceNumber,
          summary: `Cancelled bill ${sale.invoiceNumber}: ${reason}`,
        });

        return updatedSale;
      }
    )
  );
}

export async function saveBillingDraft(
  draft: BillingDraft,
  database: ShopLedgerDB = db
): Promise<void> {
  await database.drafts.put({
    ...draft,
    id: 'active_billing_draft',
    updatedAt: new Date().toISOString(),
  });
}

export async function loadBillingDraft(database: ShopLedgerDB = db): Promise<BillingDraft> {
  const existing = await database.drafts.get('active_billing_draft');
  return existing ?? createEmptyBillingDraft();
}

export async function clearBillingDraft(database: ShopLedgerDB = db): Promise<void> {
  await database.drafts.put(createEmptyBillingDraft());
}
