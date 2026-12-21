import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { FEATURES } from '../config/features';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import { withWriteLock } from '../db/lock';
import {
  appendAuditLog,
  clearErrorLogs,
  getRecentAuditLogs,
  getRecentErrorLogs,
} from '../services/auditService';
import { triggerFileDownload } from '../services/backupService';
import { createExpense, softDeleteExpense } from '../services/expenseService';
import { repairIntegrityIssues } from '../services/integrityService';
import { seedDemoData } from '../services/seedService';
import type {
  AuditLog,
  ErrorLog,
  Expense,
  ExpenseCategory,
  ShopSettings,
} from '../types/domain';
import { hashPin } from '../utils/crypto';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY, toLocalDateKey } from '../utils/date';
import { formatINR, rupeesToPaise } from '../utils/money';
import { validateGSTIN } from '../utils/validation';

export function SettingsPage() {
  const {
    settings,
    role,
    switchRoleDirect,
    lockApp,
    refreshCounter,
    triggerRefresh,
    storageHealth,
    integrityReport,
    recheckIntegrity,
    showToast,
  } = useApp();

  const [subTab, setSubTab] = useState<'shop' | 'expenses' | 'security' | 'health'>('shop');

  // Shop form
  const [form, setForm] = useState<ShopSettings>(settings);

  // Expenses state
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('rent');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(() => toLocalDateKey());
  const [expNotes, setExpNotes] = useState('');

  // Security PIN form
  const [ownerPin, setOwnerPin] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [pinEnabled, setPinEnabled] = useState(settings.enablePinLock);

  // Logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLog[]>([]);

  useEffect(() => {
    setForm(settings);
    setPinEnabled(settings.enablePinLock);
  }, [settings]);

  useEffect(() => {
    Promise.all([
      db.expenses.filter((e) => !e.isDeleted).reverse().toArray(),
      getRecentAuditLogs(100, db),
      getRecentErrorLogs(100, db),
    ]).then(([exps, audits, errs]) => {
      setExpenses(exps);
      setAuditLogs(audits);
      setErrorLogs(errs);
    });
  }, [refreshCounter]);

  const handleSaveShopSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') {
      showToast('Only Owner can modify shop settings', 'error');
      return;
    }
    try {
      const cleanGstin = validateGSTIN(form.gstin || '');
      await withWriteLock(() =>
        db.transaction('rw', [db.settings, db.auditLogs], async () => {
          await db.settings.put({
            ...form,
            gstin: cleanGstin,
            invoicePrefix: (form.invoicePrefix || 'INV').trim().toUpperCase(),
            updatedAt: new Date().toISOString(),
          });
          await appendAuditLog(db, {
            actor: role,
            action: 'SETTINGS',
            entityType: 'settings',
            entityId: 'shop_settings',
            summary: 'Updated shop profile & tax/invoice settings',
          });
        })
      );
      triggerRefresh();
      showToast('Shop settings saved!', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 300_000) {
      showToast('Please select a logo image smaller than 300 KB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, logoDataUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createExpense(
        {
          category: expCategory,
          title: expTitle,
          amountPaise: rupeesToPaise(expAmount),
          expenseDate: expDate,
          notes: expNotes,
        },
        role,
        db
      );
      setExpTitle('');
      setExpAmount('');
      setExpNotes('');
      triggerRefresh();
      showToast('Expense recorded!', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleSavePins = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') {
      showToast('Only Owner can change PIN settings', 'error');
      return;
    }
    try {
      const newOwnerHash = ownerPin.trim() ? await hashPin(ownerPin) : settings.ownerPinHash;
      const newStaffHash = staffPin.trim() ? await hashPin(staffPin) : settings.staffPinHash;
      if (pinEnabled && !newOwnerHash) {
        throw new Error('Set an Owner PIN (4–8 digits) before enabling PIN lock');
      }
      await withWriteLock(async () => {
        await db.settings.update('shop_settings', {
          enablePinLock: pinEnabled,
          ownerPinHash: newOwnerHash,
          staffPinHash: newStaffHash,
          updatedAt: new Date().toISOString(),
        });
        await appendAuditLog(db, {
          actor: role,
          action: 'SETTINGS',
          entityType: 'security',
          entityId: 'pin',
          summary: `Updated PIN lock (${pinEnabled ? 'enabled' : 'disabled'})`,
        });
      });
      setOwnerPin('');
      setStaffPin('');
      triggerRefresh();
      showToast('Security settings saved!', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleSeedDemo = async () => {
    try {
      await seedDemoData(db);
      triggerRefresh();
      await recheckIntegrity();
      showToast('Demo data loaded! Explore Dashboard, Billing, Inventory & Khata.', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleRepair = async () => {
    try {
      const rep = await repairIntegrityIssues(role, db);
      await recheckIntegrity();
      triggerRefresh();
      showToast(rep.healthy ? 'All integrity issues repaired!' : 'Partial repair done', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleDownloadLogs = () => {
    const text = errorLogs
      .map(
        (l) => `[${l.createdAt}] (${l.context}) ${l.message}\n${l.stack ? l.stack + '\n' : ''}`
      )
      .join('\n---\n');
    triggerFileDownload(
      `shop-ledger-error-logs-${toLocalDateKey()}.txt`,
      text || 'No errors recorded.',
      'text/plain'
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap bg-white border border-slate-200 rounded-xl p-1 gap-1 text-xs font-semibold w-fit">
        {(
          [
            ['shop', 'Shop & Invoice'],
            ['expenses', `Expenses (${expenses.length})`],
            ['security', 'Security & Roles'],
            ['health', 'Integrity & Logs'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setSubTab(k)}
            className={`px-3 py-1.5 rounded-lg ${
              subTab === k ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'shop' && (
        <form
          onSubmit={handleSaveShopSettings}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4 max-w-3xl"
        >
          <h2 className="text-base font-bold text-slate-900">Shop Profile & Invoice Settings</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Shop Name *</label>
              <input
                required
                value={form.shopName}
                onChange={(e) => setForm({ ...form, shopName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tagline</label>
              <input
                value={form.tagline}
                onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Address</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Phone</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">GSTIN (Optional)</label>
              <input
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                placeholder="27AABCU9603R1ZM"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Invoice Prefix</label>
              <input
                value={form.invoicePrefix}
                onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tax Mode</label>
              <select
                value={form.taxMode}
                onChange={(e) =>
                  setForm({ ...form, taxMode: e.target.value as 'exclusive' | 'inclusive' })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              >
                <option value="exclusive">Tax Exclusive (Price + GST)</option>
                <option value="inclusive">Tax Inclusive (MRP includes GST)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Default Print Layout
              </label>
              <select
                value={form.defaultThermalWidth}
                onChange={(e) =>
                  setForm({
                    ...form,
                    defaultThermalWidth: e.target.value as '80mm' | '58mm' | 'a4',
                  })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
              >
                <option value="80mm">80mm Thermal Receipt</option>
                <option value="58mm">58mm Thermal Receipt</option>
                <option value="a4">A4 Full Invoice</option>
              </select>
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="auto-round"
                type="checkbox"
                checked={form.enableAutoRounding}
                onChange={(e) => setForm({ ...form, enableAutoRounding: e.target.checked })}
              />
              <label htmlFor="auto-round" className="text-xs font-medium text-slate-700">
                Auto Round-Off Bills to Nearest ₹1
              </label>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Invoice Footer Message
              </label>
              <input
                value={form.invoiceFooter}
                onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Shop Logo (Stored offline, max 300 KB)
              </label>
              <div className="flex items-center gap-3">
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="text-xs" />
                {form.logoDataUrl && (
                  <>
                    <img src={form.logoDataUrl} alt="Logo" className="h-10 rounded border" />
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, logoDataUrl: '' })}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={role !== 'owner'}
            className="px-5 py-2.5 bg-blue-800 hover:bg-blue-900 disabled:opacity-50 text-white rounded-xl text-sm font-semibold"
          >
            Save Shop Settings
          </button>
        </form>
      )}

      {subTab === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleAddExpense}
            className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3 h-fit"
          >
            <h2 className="text-base font-bold text-slate-900">Record Expense</h2>
            <p className="text-xs text-slate-500">
              Expenses automatically deduct from Gross Profit to compute Net Profit.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              >
                <option value="rent">Rent</option>
                <option value="electricity">Electricity</option>
                <option value="salary">Staff Salary</option>
                <option value="transport">Transport</option>
                <option value="maintenance">Maintenance</option>
                <option value="misc">Miscellaneous</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Title *</label>
              <input
                required
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="e.g. Shop Electricity Bill"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Amount (₹) *</label>
              <input
                type="number"
                step="any"
                min="1"
                required
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
              <input
                type="date"
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
              <input
                value={expNotes}
                onChange={(e) => setExpNotes(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 bg-blue-800 text-white rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1"
            >
              <Plus className="w-4 h-4" /> Save Expense
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left p-2.5">Date</th>
                  <th className="text-left p-2.5">Category</th>
                  <th className="text-left p-2.5">Title</th>
                  <th className="text-right p-2.5">Amount</th>
                  {role === 'owner' && <th className="text-right p-2.5">Action</th>}
                </tr>
              </thead>
              <tbody>
                {expenses.map((exp) => (
                  <tr key={exp.id} className="border-t border-slate-100">
                    <td className="p-2.5">{formatDateDDMMYYYY(exp.expenseDate)}</td>
                    <td className="p-2.5 uppercase font-medium">{exp.category}</td>
                    <td className="p-2.5 font-semibold">{exp.title}</td>
                    <td className="p-2.5 text-right font-bold text-red-700">
                      {formatINR(exp.amountPaise)}
                    </td>
                    {role === 'owner' && (
                      <td className="p-2.5 text-right">
                        <button
                          onClick={async () => {
                            await softDeleteExpense(exp.id!, role, db);
                            triggerRefresh();
                          }}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {expenses.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-8 text-slate-400">
                      No expenses recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'security' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
          <form
            onSubmit={handleSavePins}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-blue-700" /> PIN Lock & Staff Permissions
            </h2>
            <p className="text-xs text-slate-500">
              Staff mode hides profits, blocks deleting items/customers/expenses, blocks price
              edits, and blocks backup restore.
            </p>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={pinEnabled}
                onChange={(e) => setPinEnabled(e.target.checked)}
              />
              Enable PIN Lock Screen on App Open
            </label>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                New Owner PIN (4–8 digits, leave blank to keep existing)
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={ownerPin}
                onChange={(e) => setOwnerPin(e.target.value)}
                placeholder={settings.ownerPinHash ? 'PIN already set' : 'e.g. 1234'}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Optional Staff PIN (4–8 digits)
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={staffPin}
                onChange={(e) => setStaffPin(e.target.value)}
                placeholder={settings.staffPinHash ? 'Staff PIN already set' : 'Optional'}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={role !== 'owner'}
              className="px-4 py-2 bg-blue-800 text-white rounded-xl text-sm font-semibold disabled:opacity-50"
            >
              Save Security Settings
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900">Active Role & Demo Mode</h2>
            <div className="text-xs bg-slate-50 p-3 rounded-xl space-y-1">
              <div>
                Current Role: <span className="font-bold uppercase text-blue-900">{role}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => switchRoleDirect(role === 'owner' ? 'staff' : 'owner')}
                className="px-3.5 py-2 border border-slate-300 rounded-xl text-xs font-semibold hover:bg-slate-50"
              >
                Switch to {role === 'owner' ? 'Staff' : 'Owner'} Mode
              </button>
              {settings.enablePinLock && (
                <button
                  onClick={lockApp}
                  className="px-3.5 py-2 bg-slate-800 text-white rounded-xl text-xs font-semibold"
                >
                  Lock App Now
                </button>
              )}
            </div>

            {FEATURES.enableDemoSeedButton && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-800">Client Demo Dataset</div>
                <p className="text-[11px] text-slate-500">
                  Loads sample kirana items, customers, bills, and expenses into an empty database
                  for client presentation. Disable via <code>src/config/features.ts</code> at handover.
                </p>
                <button
                  onClick={handleSeedDemo}
                  className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4" /> Load Demo Data
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'health' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Storage Persistence & Quota */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-700" /> Browser Storage Health
              </h2>
              <div className="text-xs space-y-1 text-slate-600">
                <div>
                  Persistent Storage:{' '}
                  <span
                    className={`font-bold ${
                      storageHealth.persisted ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {storageHealth.persisted === true
                      ? 'Granted (Protected from browser eviction)'
                      : storageHealth.persisted === false
                      ? 'Denied / Best-Effort (Install as PWA & take regular backups!)'
                      : 'Checking...'}
                  </span>
                </div>
                <div>
                  Quota Used:{' '}
                  <span className="font-semibold">
                    {storageHealth.usedMB} MB / {storageHealth.quotaMB} MB (
                    {Math.round(storageHealth.ratio * 100)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Integrity Check */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  {integrityReport?.healthy ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600" />
                  )}
                  Database Integrity Check
                </h2>
                <button
                  onClick={() => recheckIntegrity()}
                  className="text-xs text-blue-700 font-semibold hover:underline"
                >
                  Re-run Check
                </button>
              </div>
              {integrityReport?.healthy ? (
                <p className="text-xs text-emerald-700 bg-emerald-50 p-2.5 rounded-xl">
                  All checks passed: zero orphan records, zero negative stock, balanced customer
                  ledgers, and synced invoice counters.
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs text-red-700 bg-red-50 p-2.5 rounded-xl space-y-1">
                    {integrityReport?.issues.map((iss) => (
                      <div key={iss.id}>• {iss.message}</div>
                    ))}
                  </div>
                  {role === 'owner' && (
                    <button
                      onClick={handleRepair}
                      className="px-3.5 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Wrench className="w-3.5 h-3.5" /> One-Click Repair (Creates Safety Snapshot)
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Audit & Error Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
              <h3 className="text-sm font-bold text-slate-900">Append-Only Audit Log (Latest 100)</h3>
              <div className="max-h-64 overflow-y-auto space-y-1.5 text-xs">
                {auditLogs.map((a) => (
                  <div key={a.id} className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                    <div className="flex justify-between text-[10px] text-slate-500">
                      <span className="font-bold uppercase text-blue-800">
                        {a.actor} · {a.action}
                      </span>
                      <span>{formatDateTimeDDMMYYYY(a.createdAt)}</span>
                    </div>
                    <div className="text-slate-800 mt-0.5">{a.summary}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Local Error Logs ({errorLogs.length})
                </h3>
                <div className="flex gap-2">
                  <button
                    onClick={handleDownloadLogs}
                    className="px-2.5 py-1 border border-slate-300 rounded-lg text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" /> Send Logs
                  </button>
                  {errorLogs.length > 0 && role === 'owner' && (
                    <button
                      onClick={async () => {
                        await clearErrorLogs(db);
                        triggerRefresh();
                      }}
                      className="px-2.5 py-1 text-xs text-red-600 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1.5 text-xs">
                {errorLogs.map((e) => (
                  <div key={e.id} className="p-2 bg-red-50/70 rounded-lg border border-red-100">
                    <div className="flex justify-between text-[10px] text-red-700 font-semibold">
                      <span>{e.context}</span>
                      <span>{formatDateTimeDDMMYYYY(e.createdAt)}</span>
                    </div>
                    <div className="text-red-900 font-mono text-[11px] break-words">{e.message}</div>
                  </div>
                ))}
                {errorLogs.length === 0 && (
                  <p className="text-xs text-slate-400 py-6 text-center">No errors logged.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
