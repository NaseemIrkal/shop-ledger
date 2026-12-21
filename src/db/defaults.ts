import type { ShopSettings } from '../types/domain';

export function createDefaultShopSettings(): ShopSettings {
  return {
    id: 'shop_settings',
    shopName: 'Sunrise Provision & General Store',
    tagline: 'Fresh Groceries & Daily Needs',
    address: '24 Market Yard Road, Pune - 411037',
    phone: '9820000000',
    gstin: '',
    invoicePrefix: 'INV',
    invoiceFooter: 'Thank you for shopping with us! Visit again.',
    logoDataUrl: '',
    taxMode: 'exclusive',
    enableAutoRounding: true,
    defaultThermalWidth: '80mm',
    ownerPinHash: '',
    staffPinHash: '',
    enablePinLock: false,
    autoSnapshotBills: 25,
    autoSnapshotMinutes: 60,
    lastBackupAt: null,
    lastBackupBillCount: 0,
    billsSinceLastSnapshot: 0,
    updatedAt: new Date().toISOString(),
  };
}