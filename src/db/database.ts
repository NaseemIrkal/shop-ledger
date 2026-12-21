import Dexie, { type Table } from 'dexie';
import type {
  AuditLog,
  BillingDraft,
  Customer,
  CustomerPayment,
  ErrorLog,
  Expense,
  InventoryItem,
  InvoiceCounter,
  Purchase,
  Sale,
  SaleItem,
  ShopSettings,
  SnapshotRecord,
  StockMovement,
} from '../types/domain';
import { createDefaultShopSettings } from './defaults';

export class ShopLedgerDB extends Dexie {
  settings!: Table<ShopSettings, string>;
  customers!: Table<Customer, number>;
  inventory!: Table<InventoryItem, number>;
  stockMovements!: Table<StockMovement, number>;
  sales!: Table<Sale, number>;
  saleItems!: Table<SaleItem, number>;
  purchases!: Table<Purchase, number>;
  customerPayments!: Table<CustomerPayment, number>;
  expenses!: Table<Expense, number>;
  counters!: Table<InvoiceCounter, string>;
  auditLogs!: Table<AuditLog, number>;
  errorLogs!: Table<ErrorLog, number>;
  snapshots!: Table<SnapshotRecord, number>;
  drafts!: Table<BillingDraft, string>;

  constructor(dbName = 'ShopLedgerDB') {
    super(dbName);

    // Schema v1
    this.version(1).stores({
      settings: 'id',
      customers: '++id, name, phone, isDeleted, updatedAt',
      inventory: '++id, name, sku, category, isDeleted, stockMilliUnits',
      stockMovements: '++id, itemId, type, referenceId, createdAt',
      sales: '++id, &invoiceNumber, &idempotencyKey, customerId, status, createdAt',
      saleItems: '++id, saleId, itemId',
      purchases: '++id, supplierName, supplierInvoiceNo, purchaseDate, createdAt',
      customerPayments: '++id, customerId, createdAt',
      expenses: '++id, category, expenseDate, isDeleted, createdAt',
      counters: 'id',
      auditLogs: '++id, actor, action, entityType, createdAt',
      errorLogs: '++id, createdAt',
      snapshots: '++id, reason, createdAt',
      drafts: 'id',
    });

    // Schema v2: adds paymentMethod index on sales & ensures default settings fields
    this.version(2)
      .stores({
        settings: 'id',
        customers: '++id, name, phone, isDeleted, updatedAt',
        inventory: '++id, name, sku, category, isDeleted, stockMilliUnits',
        stockMovements: '++id, itemId, type, referenceId, createdAt',
        sales: '++id, &invoiceNumber, &idempotencyKey, customerId, status, paymentMethod, createdAt',
        saleItems: '++id, saleId, itemId',
        purchases: '++id, supplierName, supplierInvoiceNo, purchaseDate, createdAt',
        customerPayments: '++id, customerId, createdAt',
        expenses: '++id, category, expenseDate, isDeleted, createdAt',
        counters: 'id',
        auditLogs: '++id, actor, action, entityType, createdAt',
        errorLogs: '++id, createdAt',
        snapshots: '++id, reason, createdAt',
        drafts: 'id',
      })
      .upgrade(async (tx) => {
        const defaults = createDefaultShopSettings();
        const existingSettings = await tx.table('settings').get('shop_settings');
        if (existingSettings) {
          await tx.table('settings').put({
            ...defaults,
            ...existingSettings,
          });
        }
        await tx
          .table('sales')
          .toCollection()
          .modify((sale: Sale) => {
            if (!sale.taxMode) sale.taxMode = 'exclusive';
            if (typeof sale.roundOffPaise !== 'number') sale.roundOffPaise = 0;
          });
      });
  }
}

export const db = new ShopLedgerDB();

export async function ensureSettingsInitialized(database: ShopLedgerDB = db): Promise<ShopSettings> {
  const existing = await database.settings.get('shop_settings');
  if (existing) return existing;
  const defaults = createDefaultShopSettings();
  await database.settings.put(defaults);
  return defaults;
}
