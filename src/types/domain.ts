export type UserRole = 'owner' | 'staff';

export type ItemUnit = 'pcs' | 'kg' | 'g' | 'ltr' | 'ml' | 'box' | 'pack' | 'mtr' | 'bag';

export type TaxMode = 'exclusive' | 'inclusive';

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'split' | 'partial' | 'credit';

export type BillStatus = 'completed' | 'cancelled';

export type StockMovementType =
  | 'sale'
  | 'sale_cancel'
  | 'purchase'
  | 'adjustment'
  | 'opening';

export type ExpenseCategory = 'rent' | 'electricity' | 'salary' | 'transport' | 'maintenance' | 'misc';

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'SOFT_DELETE'
  | 'CANCEL'
  | 'PAYMENT'
  | 'PURCHASE'
  | 'ADJUST_STOCK'
  | 'BACKUP'
  | 'RESTORE'
  | 'REPAIR'
  | 'SETTINGS'
  | 'SEED';

export interface ShopSettings {
  id: 'shop_settings';
  shopName: string;
  tagline: string;
  address: string;
  phone: string;
  gstin: string;
  invoicePrefix: string;
  invoiceFooter: string;
  logoDataUrl: string;
  taxMode: TaxMode;
  enableAutoRounding: boolean;
  defaultThermalWidth: '80mm' | '58mm' | 'a4';
  ownerPinHash: string;
  staffPinHash: string;
  enablePinLock: boolean;
  autoSnapshotBills: number;
  autoSnapshotMinutes: number;
  lastBackupAt: string | null;
  lastBackupBillCount: number;
  billsSinceLastSnapshot: number;
  updatedAt: string;
}

export interface Customer {
  id?: number;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  notes: string;
  balancePaise: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItem {
  id?: number;
  name: string;
  sku: string;
  category: string;
  unit: ItemUnit;
  purchasePricePaise: number;
  sellingPricePaise: number;
  taxPercent: number;
  stockMilliUnits: number;
  lowStockThresholdMilliUnits: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StockMovement {
  id?: number;
  itemId: number;
  itemName: string;
  type: StockMovementType;
  deltaMilliUnits: number;
  balanceAfterMilliUnits: number;
  unitCostPaise: number;
  referenceType: 'bill' | 'purchase' | 'adjustment' | 'system';
  referenceId: string;
  reason: string;
  actor: UserRole;
  createdAt: string;
}

export interface SaleItem {
  id?: number;
  saleId: number;
  itemId: number;
  itemName: string;
  sku: string;
  unit: ItemUnit;
  qtyMilliUnits: number;
  unitPricePaise: number;
  unitCostPaise: number;
  taxPercent: number;
  taxAmountPaise: number;
  lineSubtotalPaise: number;
  lineTotalPaise: number;
}

export interface PaymentBreakdown {
  cashPaise: number;
  upiPaise: number;
  cardPaise: number;
  creditPaise: number;
}

export interface Sale {
  id?: number;
  invoiceNumber: string;
  idempotencyKey: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  status: BillStatus;
  taxMode: TaxMode;
  subtotalPaise: number;
  discountType: 'flat' | 'percent';
  discountInput: number;
  discountPaise: number;
  taxTotalPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  totalCostPaise: number;
  paymentMethod: PaymentMethod;
  paymentBreakdown: PaymentBreakdown;
  paidPaise: number;
  creditPaise: number;
  notes: string;
  cancelReason: string;
  cancelledAt: string | null;
  cancelledBy: UserRole | null;
  createdBy: UserRole;
  createdAt: string;
}

export interface PurchaseItem {
  itemId: number;
  itemName: string;
  sku: string;
  unit: ItemUnit;
  qtyMilliUnits: number;
  unitCostPaise: number;
  lineTotalPaise: number;
}

export interface Purchase {
  id?: number;
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  items: PurchaseItem[];
  totalPaise: number;
  paidPaise?: number;
  notes: string;
  createdBy: UserRole;
  createdAt: string;
}

export interface CustomerPayment {
  id?: number;
  customerId: number;
  customerName: string;
  amountPaise: number;
  method: 'cash' | 'upi' | 'card';
  notes: string;
  createdBy: UserRole;
  createdAt: string;
}

export interface Expense {
  id?: number;
  category: ExpenseCategory;
  title: string;
  amountPaise: number;
  expenseDate: string;
  notes: string;
  isDeleted: boolean;
  createdBy: UserRole;
  createdAt: string;
}

export interface InvoiceCounter {
  id: string;
  seq: number;
  updatedAt: string;
}

export interface AuditLog {
  id?: number;
  actor: UserRole;
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  details?: string;
  createdAt: string;
}

export interface ErrorLog {
  id?: number;
  context: string;
  message: string;
  stack: string;
  createdAt: string;
}

export interface SnapshotRecord {
  id?: number;
  reason: 'auto_bills' | 'auto_timer' | 'pre_restore' | 'pre_migration' | 'manual';
  schemaVersion: number;
  appVersion: string;
  checksum: string;
  billCount: number;
  payloadJson: string;
  createdAt: string;
}

export interface BillingDraftItem {
  itemId: number;
  qtyInput: string;
  customPricePaise?: number;
}

export interface BillingDraft {
  id: 'active_billing_draft';
  customerId: number | null;
  items: BillingDraftItem[];
  discountType: 'flat' | 'percent';
  discountValue: string;
  paymentMethod: PaymentMethod;
  cashInput: string;
  upiInput: string;
  cardInput: string;
  notes: string;
  updatedAt: string;
}

export interface BackupPayload {
  appVersion: string;
  schemaVersion: number;
  exportedAt: string;
  checksum: string;
  data: {
    settings: ShopSettings[];
    customers: Customer[];
    inventory: InventoryItem[];
    stockMovements: StockMovement[];
    sales: Sale[];
    saleItems: SaleItem[];
    purchases: Purchase[];
    customerPayments: CustomerPayment[];
    expenses: Expense[];
    counters: InvoiceCounter[];
    auditLogs: AuditLog[];
  };
}