/**
 * Client-specific feature flags and operational defaults.
 * Toggle before production handover (e.g., set enableDemoSeedButton = false).
 */
export const FEATURES = {
  appVersion: '1.0.0',
  currentSchemaVersion: 2,
  enableDemoSeedButton: true,
  enableGstSplit: true,
  enableStaffRole: true,
  enableFileSystemBackup: true,
  autoSnapshotEveryNBills: 5,
  autoSnapshotEveryMinutes: 15,
  maxRollingSnapshots: 10,
  backupReminderHours: 24,
  storageQuotaWarningRatio: 0.8,
  defaultInvoicePrefix: 'INV',
  strictNoNegativeStock: true,
} as const;

export type FeatureConfig = typeof FEATURES;
