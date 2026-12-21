import {
  AlertTriangle,
  DatabaseBackup,
  History,
  LayoutDashboard,
  Lock,
  Package,
  Receipt,
  Settings,
  ShieldAlert,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InvoicePrintModal } from './components/InvoicePrintModal';
import { PinLockScreen } from './components/PinLockScreen';
import { SwUpdatePrompt } from './components/SwUpdatePrompt';
import { AppProvider, type PageKey, useApp } from './context/AppContext';
import { BillingPage } from './pages/BillingPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryBackupPage } from './pages/HistoryBackupPage';
import { InventoryPage } from './pages/InventoryPage';
import { SettingsPage } from './pages/SettingsPage';

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'billing', label: 'Billing', icon: Receipt },
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'inventory', label: 'Inventory', icon: Package },
  { key: 'customers', label: 'Customers', icon: Users },
  { key: 'history', label: 'History & Backup', icon: History },
  { key: 'settings', label: 'Settings', icon: Settings },
];

function Shell() {
  const {
    settings,
    role,
    isLocked,
    lockApp,
    activePage,
    setActivePage,
    storageHealth,
    backupOverdue,
    integrityReport,
    toasts,
  } = useApp();

  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  if (isLocked) {
    return <PinLockScreen />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 text-slate-900">
      {/* Top Navbar */}
      <header className="no-print bg-blue-900 text-white shadow-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {settings.logoDataUrl ? (
              <img
                src={settings.logoDataUrl}
                alt="Logo"
                className="w-8 h-8 rounded-lg object-cover bg-white p-0.5 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
                SL
              </div>
            )}
            <div className="truncate">
              <div className="font-bold text-sm sm:text-base leading-tight truncate">
                {settings.shopName}
              </div>
              <div className="text-[10px] text-blue-200 hidden sm:block">
                Offline POS &amp; Khata · {role === 'owner' ? 'Owner Mode' : 'Staff Mode'}
              </div>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
              const active = activePage === key;
              return (
                <button
                  key={key}
                  onClick={() => setActivePage(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                    active
                      ? 'bg-white text-blue-900 shadow-sm'
                      : 'text-blue-100 hover:bg-blue-800'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold inline-flex items-center gap-1 ${
                isOnline ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/25 text-amber-100'
              }`}
              title={isOnline ? 'Online' : 'Offline Mode Active'}
            >
              {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {isOnline ? 'Online' : 'Offline'}
            </span>
            {settings.enablePinLock && (
              <button
                onClick={lockApp}
                className="p-1.5 rounded-lg bg-blue-800 hover:bg-blue-700 text-blue-100"
                title="Lock App"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Mobile Bottom-style Horizontal Nav inside Header on small screens */}
        <div className="md:hidden flex overflow-x-auto gap-1 px-2 pb-2">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = activePage === key;
            return (
              <button
                key={key}
                onClick={() => setActivePage(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                  active ? 'bg-white text-blue-900' : 'text-blue-100 bg-blue-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Safety Banners */}
      <div className="no-print max-w-7xl w-full mx-auto px-3 sm:px-5 pt-3 space-y-2">
        {backupOverdue && (
          <div className="bg-red-600 text-white px-4 py-2 rounded-xl text-xs font-medium flex flex-wrap items-center justify-between gap-2 shadow-sm">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 shrink-0" />
              <span>
                No backup taken in the last 24 hours! Download a JSON backup to protect your shop
                records.
              </span>
            </div>
            <button
              onClick={() => setActivePage('history')}
              className="px-3 py-1 bg-white text-red-700 rounded-lg font-bold text-xs hover:bg-red-50"
            >
              Backup Now
            </button>
          </div>
        )}

        {integrityReport && !integrityReport.healthy && (
          <div className="bg-amber-600 text-white px-4 py-2 rounded-xl text-xs font-medium flex flex-wrap items-center justify-between gap-2 shadow-sm">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Startup integrity check found {integrityReport.issues.length} issue(s) (e.g.,
                ledger mismatch or negative stock).
              </span>
            </div>
            <button
              onClick={() => setActivePage('settings')}
              className="px-3 py-1 bg-white text-amber-800 rounded-lg font-bold text-xs"
            >
              Inspect &amp; Repair
            </button>
          </div>
        )}

        {(storageHealth.persisted === false || storageHealth.quotaWarning) && (
          <div className="bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2 rounded-xl text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {storageHealth.quotaWarning
                ? `Browser storage is ${Math.round(storageHealth.ratio * 100)}% full (${storageHealth.usedMB} MB / ${storageHealth.quotaMB} MB). Export a backup and prune old snapshots.`
                : 'Persistent browser storage was not granted by this browser. Install as a PWA and take daily JSON backups so the browser never evicts your data.'}
            </span>
          </div>
        )}
      </div>

      {/* Main Content */}
      <main className="no-print flex-1 max-w-7xl w-full mx-auto px-3 sm:px-5 py-4">
        {activePage === 'dashboard' && <DashboardPage />}
        {activePage === 'billing' && <BillingPage />}
        {activePage === 'inventory' && <InventoryPage />}
        {activePage === 'customers' && <CustomersPage />}
        {activePage === 'history' && <HistoryBackupPage />}
        {activePage === 'settings' && <SettingsPage />}
      </main>

      {/* Toast Notifications */}
      <div className="no-print fixed bottom-4 left-4 z-50 space-y-2 max-w-sm">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold text-white ${
              t.type === 'error'
                ? 'bg-red-700'
                : t.type === 'success'
                ? 'bg-emerald-700'
                : 'bg-slate-800'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      <InvoicePrintModal />
      <SwUpdatePrompt />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <Shell />
      </AppProvider>
    </ErrorBoundary>
  );
}

export default App;
