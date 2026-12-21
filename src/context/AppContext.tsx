import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { FEATURES } from '../config/features';
import { db, ensureSettingsInitialized } from '../db/database';
import { createDefaultShopSettings } from '../db/defaults';
import { subscribeCrossTabChanges } from '../db/lock';
import { logAppError } from '../services/auditService';
import {
  createRollingSnapshot,
  loadBackupDirHandle,
  saveBackupDirHandle,
} from '../services/backupService';
import { type IntegrityReport, runIntegrityCheck } from '../services/integrityService';
import type { Sale, SaleItem, ShopSettings, UserRole } from '../types/domain';

export type PageKey = 'dashboard' | 'billing' | 'inventory' | 'customers' | 'history' | 'settings';

export interface StorageHealth {
  persisted: boolean | null;
  usedMB: number;
  quotaMB: number;
  ratio: number;
  quotaWarning: boolean;
}

export interface PrintTarget {
  sale: Sale;
  items: SaleItem[];
  layout?: '80mm' | '58mm' | 'a4';
}

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  settings: ShopSettings;
  role: UserRole;
  isLocked: boolean;
  activePage: PageKey;
  setActivePage: (page: PageKey) => void;
  unlockWithRole: (role: UserRole) => void;
  lockApp: () => void;
  switchRoleDirect: (role: UserRole) => void;
  refreshCounter: number;
  triggerRefresh: () => void;
  storageHealth: StorageHealth;
  backupOverdue: boolean;
  integrityReport: IntegrityReport | null;
  recheckIntegrity: () => Promise<IntegrityReport>;
  backupDirHandle: FileSystemDirectoryHandle | null;
  pickBackupDirectory: () => Promise<void>;
  printTarget: PrintTarget | null;
  openPrintModal: (sale: Sale, items: SaleItem[], layout?: '80mm' | '58mm' | 'a4') => void;
  closePrintModal: () => void;
  toasts: ToastMessage[];
  showToast: (text: string, type?: ToastMessage['type']) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const UI_PAGE_KEY = 'shop_ledger_ui_page';

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<ShopSettings>(createDefaultShopSettings);
  const [role, setRole] = useState<UserRole>('owner');
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [activePage, setActivePageState] = useState<PageKey>(() => {
    const saved = localStorage.getItem(UI_PAGE_KEY) as PageKey | null;
    return saved && ['dashboard', 'billing', 'inventory', 'customers', 'history', 'settings'].includes(saved)
      ? saved
      : 'billing';
  });
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [storageHealth, setStorageHealth] = useState<StorageHealth>({
    persisted: null,
    usedMB: 0,
    quotaMB: 0,
    ratio: 0,
    quotaWarning: false,
  });
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  const [backupDirHandle, setBackupDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [printTarget, setPrintTarget] = useState<PrintTarget | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [billCount, setBillCount] = useState(0);

  const showToast = useCallback((text: string, type: ToastMessage['type'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const setActivePage = useCallback((page: PageKey) => {
    setActivePageState(page);
    try {
      localStorage.setItem(UI_PAGE_KEY, page);
    } catch {
      // ignore localStorage quota issues
    }
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshCounter((c) => c + 1);
  }, []);

  const loadCoreState = useCallback(async (isInitial = false) => {
    try {
      const [s, count] = await Promise.all([
        ensureSettingsInitialized(db),
        db.sales.count(),
      ]);
      setSettings(s);
      setBillCount(count);
      if (isInitial && s.enablePinLock && (s.ownerPinHash || s.staffPinHash)) {
        setIsLocked(true);
      }
    } catch (err) {
      await logAppError('AppProvider.loadCoreState', err);
    }
  }, []);

  const recheckIntegrity = useCallback(async () => {
    const report = await runIntegrityCheck(db);
    setIntegrityReport(report);
    return report;
  }, []);

  // Startup initialization: settings, storage persistence/quota, integrity check, dir handle
  useEffect(() => {
    loadCoreState(true);
    recheckIntegrity().catch((err) => logAppError('StartupIntegrityCheck', err));
    loadBackupDirHandle().then((h) => {
      if (h) setBackupDirHandle(h);
    });

    async function checkStorage() {
      try {
        let persisted: boolean | null = null;
        if (navigator.storage?.persisted) {
          persisted = await navigator.storage.persisted();
          if (!persisted && navigator.storage.persist) {
            persisted = await navigator.storage.persist();
          }
        }
        let usedMB = 0;
        let quotaMB = 0;
        let ratio = 0;
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          const usage = est.usage ?? 0;
          const quota = est.quota ?? 0;
          usedMB = Math.round((usage / (1024 * 1024)) * 10) / 10;
          quotaMB = Math.round((quota / (1024 * 1024)) * 10) / 10;
          ratio = quota > 0 ? usage / quota : 0;
        }
        setStorageHealth({
          persisted,
          usedMB,
          quotaMB,
          ratio,
          quotaWarning: ratio >= FEATURES.storageQuotaWarningRatio,
        });
      } catch (err) {
        await logAppError('StoragePersistenceCheck', err);
      }
    }
    checkStorage();

    const unsub = subscribeCrossTabChanges(() => {
      loadCoreState(false);
      setRefreshCounter((c) => c + 1);
    });

    const onError = (event: ErrorEvent) => {
      logAppError('window.error', event.error || event.message);
    };
    const onUnhandled = (event: PromiseRejectionEvent) => {
      logAppError('unhandledrejection', event.reason);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onUnhandled);

    return () => {
      unsub();
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onUnhandled);
    };
  }, [loadCoreState, recheckIntegrity]);

  useEffect(() => {
    loadCoreState(false);
  }, [refreshCounter, loadCoreState]);

  // Periodic rolling auto-snapshot timer
  useEffect(() => {
    const mins = settings.autoSnapshotMinutes || FEATURES.autoSnapshotEveryMinutes;
    if (mins <= 0) return;
    const ms = mins * 60 * 1000;
    const timer = setInterval(async () => {
      try {
        const s = await ensureSettingsInitialized(db);
        if ((s.billsSinceLastSnapshot ?? 0) > 0) {
          await createRollingSnapshot('auto_timer', db);
          triggerRefresh();
        }
      } catch (err) {
        await logAppError('AutoSnapshotTimer', err);
      }
    }, ms);
    return () => clearInterval(timer);
  }, [settings.autoSnapshotMinutes, triggerRefresh]);

  const backupOverdue = (() => {
    if (billCount === 0) return false;
    if (!settings.lastBackupAt) return true;
    const ageMs = Date.now() - new Date(settings.lastBackupAt).getTime();
    return ageMs > FEATURES.backupReminderHours * 3600 * 1000;
  })();

  const unlockWithRole = useCallback((r: UserRole) => {
    setRole(r);
    setIsLocked(false);
  }, []);

  const lockApp = useCallback(() => {
    setIsLocked(true);
  }, []);

  const switchRoleDirect = useCallback(
    (r: UserRole) => {
      if (settings.enablePinLock && (settings.ownerPinHash || settings.staffPinHash)) {
        setIsLocked(true);
      } else {
        setRole(r);
        showToast(`Switched mode to ${r === 'owner' ? 'Owner' : 'Staff'}`, 'info');
      }
    },
    [settings.enablePinLock, settings.ownerPinHash, settings.staffPinHash, showToast]
  );

  const pickBackupDirectory = useCallback(async () => {
    const win = window as Window & {
      showDirectoryPicker?: (opts?: { mode: string }) => Promise<FileSystemDirectoryHandle>;
    };
    if (!win.showDirectoryPicker) {
      showToast('Folder picker is supported on Chrome/Edge desktop. Standard download will be used.', 'info');
      return;
    }
    try {
      const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
      await saveBackupDirHandle(handle);
      setBackupDirHandle(handle);
      showToast(`Backup folder set: ${handle.name}`, 'success');
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        showToast((err as Error)?.message || 'Failed to pick backup folder', 'error');
      }
    }
  }, [showToast]);

  const openPrintModal = useCallback(
    (sale: Sale, items: SaleItem[], layout?: '80mm' | '58mm' | 'a4') => {
      setPrintTarget({ sale, items, layout: layout ?? settings.defaultThermalWidth });
    },
    [settings.defaultThermalWidth]
  );

  const closePrintModal = useCallback(() => {
    setPrintTarget(null);
  }, []);

  return (
    <AppContext.Provider
      value={{
        settings,
        role,
        isLocked,
        activePage,
        setActivePage,
        unlockWithRole,
        lockApp,
        switchRoleDirect,
        refreshCounter,
        triggerRefresh,
        storageHealth,
        backupOverdue,
        integrityReport,
        recheckIntegrity,
        backupDirHandle,
        pickBackupDirectory,
        printTarget,
        openPrintModal,
        closePrintModal,
        toasts,
        showToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
