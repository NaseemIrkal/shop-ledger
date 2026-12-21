import * as XLSX from 'xlsx';
import { db, type ShopLedgerDB } from '../db/database';
import { withWriteLock } from '../db/lock';
import type {
  InventoryItem,
  ItemUnit,
  Purchase,
  PurchaseItem,
  StockMovement,
  UserRole,
} from '../types/domain';
import { rupeesToPaise } from '../utils/money';
import { qtyToMilliUnits } from '../utils/quantity';
import { requireNonEmpty } from '../utils/validation';
import { appendAuditLog } from './auditService';

export interface InventoryItemInput {
  name: string;
  sku: string;
  category: string;
  unit: ItemUnit;
  purchasePricePaise: number;
  sellingPricePaise: number;
  taxPercent: number;
  stockMilliUnits: number;
  lowStockThresholdMilliUnits: number;
}

const VALID_UNITS: ReadonlySet<string> = new Set([
  'pcs',
  'kg',
  'g',
  'ltr',
  'ml',
  'box',
  'pack',
  'mtr',
  'bag',
]);

function normalizeUnit(raw: unknown): ItemUnit {
  const cleaned = String(raw ?? 'pcs')
    .trim()
    .toLowerCase();
  if (cleaned === 'bags') return 'bag';
  if (cleaned === 'piece' || cleaned === 'pieces') return 'pcs';
  if (cleaned === 'boxes') return 'box';
  if (cleaned === 'packs' || cleaned === 'packet' || cleaned === 'packets') return 'pack';
  if (VALID_UNITS.has(cleaned)) return cleaned as ItemUnit;
  return 'pcs';
}

function validateItemInput(input: InventoryItemInput): InventoryItemInput {
  const name = requireNonEmpty(input.name, 'Item name', 120);
  const sku = requireNonEmpty(input.sku, 'SKU / Barcode', 60).toUpperCase();
  const category = (input.category || 'General').trim().slice(0, 60) || 'General';

  if (input.purchasePricePaise < 0 || !Number.isInteger(input.purchasePricePaise)) {
    throw new Error('Purchase price must be a non-negative integer in paise');
  }
  if (input.sellingPricePaise < 0 || !Number.isInteger(input.sellingPricePaise)) {
    throw new Error('Selling price must be a non-negative integer in paise');
  }
  if (input.taxPercent < 0 || input.taxPercent > 100) {
    throw new Error('Tax % must be between 0 and 100');
  }
  if (input.stockMilliUnits < 0 || !Number.isInteger(input.stockMilliUnits)) {
    throw new Error('Stock quantity cannot be negative');
  }
  if (input.lowStockThresholdMilliUnits < 0 || !Number.isInteger(input.lowStockThresholdMilliUnits)) {
    throw new Error('Low-stock threshold cannot be negative');
  }

  return {
    ...input,
    name,
    sku,
    category,
  };
}

export async function createInventoryItem(
  rawInput: InventoryItemInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<InventoryItem> {
  const input = validateItemInput(rawInput);

  return withWriteLock(() =>
    database.transaction('rw', [database.inventory, database.stockMovements, database.auditLogs], async () => {
      const existing = await database.inventory
        .where('sku')
        .equals(input.sku)
        .filter((i) => !i.isDeleted)
        .first();
      if (existing) {
        throw new Error(`An active item with SKU "${input.sku}" already exists`);
      }

      const now = new Date().toISOString();
      const item: InventoryItem = {
        ...input,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      const id = await database.inventory.add(item);
      item.id = id;

      if (item.stockMilliUnits > 0) {
        await database.stockMovements.add({
          itemId: id,
          itemName: item.name,
          type: 'opening',
          deltaMilliUnits: item.stockMilliUnits,
          balanceAfterMilliUnits: item.stockMilliUnits,
          unitCostPaise: item.purchasePricePaise,
          referenceType: 'system',
          referenceId: `OPEN-${id}`,
          reason: 'Opening stock on item creation',
          actor,
          createdAt: now,
        });
      }

      await appendAuditLog(database, {
        actor,
        action: 'CREATE',
        entityType: 'inventory',
        entityId: String(id),
        summary: `Added item "${item.name}" (${item.sku})`,
      });

      return item;
    })
  );
}

export interface CsvImportResult {
  importedCount: number;
  skippedCount: number;
  errors: string[];
}

function getColumnValue(row: Record<string, unknown>, aliases: string[]): string {
  for (const key of Object.keys(row)) {
    const normalizedKey = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (aliases.includes(normalizedKey)) {
      const val = row[key];
      return val === undefined || val === null ? '' : String(val).trim();
    }
  }
  return '';
}

export async function importInventoryItemsFromCsv(
  fileBuffer: ArrayBuffer,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<CsvImportResult> {
  const workbook = XLSX.read(fileBuffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('CSV file is empty or unreadable');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (!rows.length) {
    throw new Error('No item rows found in the CSV file');
  }

  return withWriteLock(() =>
    database.transaction('rw', [database.inventory, database.stockMovements, database.auditLogs], async () => {
      const existingItems = await database.inventory.filter((i) => !i.isDeleted).toArray();
      const usedSkus = new Set(existingItems.map((i) => i.sku.toUpperCase()));

      let importedCount = 0;
      const errors: string[] = [];
      const now = new Date().toISOString();

      for (let idx = 0; idx < rows.length; idx++) {
        const rowNum = idx + 2; // 1-based + header row
        const row = rows[idx];

        const rawName = getColumnValue(row, ['name', 'itemname', 'product', 'productname', 'item']);
        if (!rawName) {
          errors.push(`Row ${rowNum}: Missing item name`);
          continue;
        }

        const rawSku = getColumnValue(row, ['sku', 'barcode', 'code', 'itemcode']);
        const generatedSku = `SKU-${Date.now().toString(36).toUpperCase()}-${idx + 1}`;
        const sku = (rawSku || generatedSku).toUpperCase();

        if (usedSkus.has(sku)) {
          errors.push(`Row ${rowNum}: Duplicate SKU "${sku}" skipped`);
          continue;
        }

        const category = getColumnValue(row, ['category', 'group', 'type']) || 'General';
        const unit = normalizeUnit(getColumnValue(row, ['unit', 'uom']));
        const buyRaw = getColumnValue(row, ['purchaseprice', 'buyprice', 'cost', 'costprice', 'purchase']) || '0';
        const sellRaw = getColumnValue(row, ['sellingprice', 'sellprice', 'price', 'rate', 'mrp']) || '0';
        const taxRaw = getColumnValue(row, ['tax', 'taxpercent', 'gst', 'gstpercent']) || '0';
        const stockRaw = getColumnValue(row, ['stock', 'openingstock', 'qty', 'quantity']) || '0';
        const thresholdRaw =
          getColumnValue(row, ['lowstockthreshold', 'threshold', 'minstock', 'reorderlevel']) || '5';

        try {
          const validated = validateItemInput({
            name: rawName,
            sku,
            category,
            unit,
            purchasePricePaise: rupeesToPaise(buyRaw),
            sellingPricePaise: rupeesToPaise(sellRaw),
            taxPercent: Number(taxRaw) || 0,
            stockMilliUnits: qtyToMilliUnits(stockRaw, unit),
            lowStockThresholdMilliUnits: qtyToMilliUnits(thresholdRaw, unit),
          });

          const item: InventoryItem = {
            ...validated,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          };

          const id = await database.inventory.add(item);
          usedSkus.add(validated.sku);
          importedCount += 1;

          if (item.stockMilliUnits > 0) {
            await database.stockMovements.add({
              itemId: id,
              itemName: item.name,
              type: 'opening',
              deltaMilliUnits: item.stockMilliUnits,
              balanceAfterMilliUnits: item.stockMilliUnits,
              unitCostPaise: item.purchasePricePaise,
              referenceType: 'system',
              referenceId: `CSV-${id}`,
              reason: 'Opening stock via CSV import',
              actor,
              createdAt: now,
            });
          }
        } catch (err) {
          errors.push(`Row ${rowNum} ("${rawName}"): ${(err as Error).message}`);
        }
      }

      if (importedCount > 0) {
        await appendAuditLog(database, {
          actor,
          action: 'CREATE',
          entityType: 'inventory',
          entityId: 'csv_import',
          summary: `Imported ${importedCount} inventory item(s) via CSV`,
        });
      }

      return {
        importedCount,
        skippedCount: errors.length,
        errors,
      };
    })
  );
}

export async function updateInventoryItem(
  id: number,
  rawInput: Omit<InventoryItemInput, 'stockMilliUnits'>,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<InventoryItem> {
  return withWriteLock(() =>
    database.transaction('rw', [database.inventory, database.auditLogs], async () => {
      const existing = await database.inventory.get(id);
      if (!existing || existing.isDeleted) {
        throw new Error('Item not found');
      }

      const validated = validateItemInput({
        ...rawInput,
        stockMilliUnits: existing.stockMilliUnits,
      });

      if (
        actor === 'staff' &&
        (validated.purchasePricePaise !== existing.purchasePricePaise ||
          validated.sellingPricePaise !== existing.sellingPricePaise)
      ) {
        throw new Error('Staff role is not permitted to edit item prices');
      }

      const dupSku = await database.inventory
        .where('sku')
        .equals(validated.sku)
        .filter((i) => !i.isDeleted && i.id !== id)
        .first();
      if (dupSku) {
        throw new Error(`Another active item already uses SKU "${validated.sku}"`);
      }

      const updated: InventoryItem = {
        ...existing,
        name: validated.name,
        sku: validated.sku,
        category: validated.category,
        unit: validated.unit,
        purchasePricePaise: validated.purchasePricePaise,
        sellingPricePaise: validated.sellingPricePaise,
        taxPercent: validated.taxPercent,
        lowStockThresholdMilliUnits: validated.lowStockThresholdMilliUnits,
        updatedAt: new Date().toISOString(),
      };

      await database.inventory.put(updated);
      await appendAuditLog(database, {
        actor,
        action: 'UPDATE',
        entityType: 'inventory',
        entityId: String(id),
        summary: `Updated item "${updated.name}" (${updated.sku})`,
      });

      return updated;
    })
  );
}

export async function softDeleteInventoryItem(
  id: number,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<void> {
  if (actor !== 'owner') {
    throw new Error('Only Owner can delete inventory items');
  }
  return withWriteLock(() =>
    database.transaction('rw', [database.inventory, database.auditLogs], async () => {
      const item = await database.inventory.get(id);
      if (!item || item.isDeleted) throw new Error('Item not found');

      await database.inventory.update(id, {
        isDeleted: true,
        updatedAt: new Date().toISOString(),
      });

      await appendAuditLog(database, {
        actor,
        action: 'SOFT_DELETE',
        entityType: 'inventory',
        entityId: String(id),
        summary: `Soft-deleted item "${item.name}" (${item.sku})`,
      });
    })
  );
}

export interface PurchaseEntryInput {
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseDate: string; // YYYY-MM-DD or ISO
  notes: string;
  items: Array<{
    itemId: number;
    qtyMilliUnits: number;
    unitCostPaise: number;
  }>;
}

export async function recordPurchaseStockIn(
  input: PurchaseEntryInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<Purchase> {
  const supplierName = requireNonEmpty(input.supplierName, 'Supplier name', 120);
  const supplierInvoiceNo = requireNonEmpty(input.supplierInvoiceNo, 'Supplier invoice no', 60);
  if (!input.items.length) {
    throw new Error('Add at least one item to record purchase');
  }

  return withWriteLock(() =>
    database.transaction(
      'rw',
      [database.inventory, database.purchases, database.stockMovements, database.auditLogs],
      async () => {
        const now = new Date().toISOString();
        const purchaseItems: PurchaseItem[] = [];
        let totalPaise = 0;

        for (const line of input.items) {
          if (line.qtyMilliUnits <= 0 || !Number.isInteger(line.qtyMilliUnits)) {
            throw new Error('Purchase quantity must be greater than zero');
          }
          if (line.unitCostPaise < 0 || !Number.isInteger(line.unitCostPaise)) {
            throw new Error('Purchase unit cost cannot be negative');
          }

          const item = await database.inventory.get(line.itemId);
          if (!item || item.isDeleted) {
            throw new Error(`Inventory item #${line.itemId} not found`);
          }

          const newStock = item.stockMilliUnits + line.qtyMilliUnits;
          const lineTotalPaise = Math.round((line.qtyMilliUnits * line.unitCostPaise) / 1000);
          totalPaise += lineTotalPaise;

          await database.inventory.update(item.id!, {
            stockMilliUnits: newStock,
            purchasePricePaise: actor === 'owner' ? line.unitCostPaise : item.purchasePricePaise,
            updatedAt: now,
          });

          purchaseItems.push({
            itemId: item.id!,
            itemName: item.name,
            sku: item.sku,
            unit: item.unit,
            qtyMilliUnits: line.qtyMilliUnits,
            unitCostPaise: line.unitCostPaise,
            lineTotalPaise,
          });
        }

        const purchase: Purchase = {
          supplierName,
          supplierInvoiceNo,
          purchaseDate: input.purchaseDate || now.slice(0, 10),
          items: purchaseItems,
          totalPaise,
          notes: (input.notes || '').trim().slice(0, 300),
          createdBy: actor,
          createdAt: now,
        };

        const purchaseId = await database.purchases.add(purchase);
        purchase.id = purchaseId;

        for (const pItem of purchaseItems) {
          const updatedItem = await database.inventory.get(pItem.itemId);
          const mov: StockMovement = {
            itemId: pItem.itemId,
            itemName: pItem.itemName,
            type: 'purchase',
            deltaMilliUnits: pItem.qtyMilliUnits,
            balanceAfterMilliUnits: updatedItem?.stockMilliUnits ?? pItem.qtyMilliUnits,
            unitCostPaise: pItem.unitCostPaise,
            referenceType: 'purchase',
            referenceId: `PUR-${purchaseId}`,
            reason: `Stock-in from ${supplierName} (Inv: ${supplierInvoiceNo})`,
            actor,
            createdAt: now,
          };
          await database.stockMovements.add(mov);
        }

        await appendAuditLog(database, {
          actor,
          action: 'PURCHASE',
          entityType: 'purchase',
          entityId: String(purchaseId),
          summary: `Purchase #${purchaseId} from ${supplierName} (${purchaseItems.length} items)`,
        });

        return purchase;
      }
    )
  );
}

export interface StockAdjustmentInput {
  itemId: number;
  deltaMilliUnits: number; // positive or negative
  reason: string;
}

export async function adjustInventoryStock(
  input: StockAdjustmentInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<InventoryItem> {
  const reason = requireNonEmpty(input.reason, 'Adjustment reason', 200);
  if (input.deltaMilliUnits === 0 || !Number.isInteger(input.deltaMilliUnits)) {
    throw new Error('Adjustment quantity must be a non-zero integer');
  }

  return withWriteLock(() =>
    database.transaction('rw', [database.inventory, database.stockMovements, database.auditLogs], async () => {
      const item = await database.inventory.get(input.itemId);
      if (!item || item.isDeleted) {
        throw new Error('Item not found');
      }

      const newStock = item.stockMilliUnits + input.deltaMilliUnits;
      if (newStock < 0) {
        throw new Error(
          `Adjustment would make stock negative for "${item.name}" (available: ${item.stockMilliUnits / 1000})`
        );
      }

      const now = new Date().toISOString();
      const updated: InventoryItem = {
        ...item,
        stockMilliUnits: newStock,
        updatedAt: now,
      };
      await database.inventory.put(updated);

      await database.stockMovements.add({
        itemId: item.id!,
        itemName: item.name,
        type: 'adjustment',
        deltaMilliUnits: input.deltaMilliUnits,
        balanceAfterMilliUnits: newStock,
        unitCostPaise: item.purchasePricePaise,
        referenceType: 'adjustment',
        referenceId: `ADJ-${item.id}-${Date.now()}`,
        reason,
        actor,
        createdAt: now,
      });

      await appendAuditLog(database, {
        actor,
        action: 'ADJUST_STOCK',
        entityType: 'inventory',
        entityId: String(item.id),
        summary: `Adjusted stock for "${item.name}" by ${input.deltaMilliUnits / 1000} ${item.unit}: ${reason}`,
      });

      return updated;
    })
  );
}