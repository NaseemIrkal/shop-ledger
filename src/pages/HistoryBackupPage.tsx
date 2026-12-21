import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  History,
  Printer,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import {
  createRollingSnapshot,
  performJsonBackupDownloadOrFolder,
  restoreFromBackupJson,
} from '../services/backupService';
import { cancelSale } from '../services/billingService';
import {
  exportAccountantCSV,
  exportAccountantExcel,
  exportRecordsPDF,
} from '../services/exportService';
import type {
  CustomerPayment,
  Expense,
  Purchase,
  Sale,
  SnapshotRecord,
} from '../types/domain';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY, toLocalDateKey } from '../utils/date';
import { formatINR } from '../utils/money';

export function HistoryBackupPage() {
  const {
    settings,
    role,
    refreshCounter,
    triggerRefresh,
    openPrintModal,
    showToast,
    backupDirHandle,
    pickBackupDirectory,
    backupOverdue,
  } = useApp();

  const [subTab, setSubTab] = useState<'bills' | 'purchases' | 'payments' | 'expenses' | 'backup'>('bills');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState(() => toLocalDateKey());

  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);

  // Cancel Bill Modal
  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    Promise.all([
      db.sales.orderBy('id').reverse().toArray(),
      db.purchases.orderBy('id').reverse().toArray(),
      db.customerPayments.orderBy('id').reverse().toArray(),
      db.expenses.filter((e) => !e.isDeleted).reverse().toArray(),
      db.snapshots.orderBy('id').reverse().toArray(),
    ]).then(([s, p, pay, exp, snap]) => {
      setSales(s);
      setPurchases(p);
      setPayments(pay);
      setExpenses(exp);
      setSnapshots(snap);
    });
  }, [refreshCounter]);

  const inRange = (iso: string) => {
    const key = toLocalDateKey(iso);
    if (fromDate && key < fromDate) return false;
    if (toDate && key > toDate) return false;
    return true;
  };

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (!inRange(s.createdAt)) return false;
      if (!q) return true;
      return (
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q) ||
        s.paymentMethod.toLowerCase().includes(q)
      );
    });
  }, [sales, search, fromDate, toDate]);

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases.filter((p) => {
      if (!inRange(p.purchaseDate)) return false;
      if (!q) return true;
      return (
        p.supplierName.toLowerCase().includes(q) ||
        p.supplierInvoiceNo.toLowerCase().includes(q)
      );
    });
  }, [purchases, search, fromDate, toDate]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (!inRange(p.createdAt)) return false;
      if (!q) return true;
      return p.customerName.toLowerCase().includes(q) || p.method.toLowerCase().includes(q);
    });
  }, [payments, search, fromDate, toDate]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (!inRange(e.expenseDate)) return false;
      if (!q) return true;
      return e.title.toLowerCase().includes(q) || e.category.toLowerCase().includes(q);
    });
  }, [expenses, search, fromDate, toDate]);

  const handleCancelSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    try {
      await cancelSale(cancelTarget.id!, cancelReason, role, db);
      setCancelTarget(null);
      setCancelReason('');
      triggerRefresh();
      showToast(`Invoice ${cancelTarget.invoiceNumber} cancelled & stock/ledger reversed`, 'info');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleJsonBackup = async () => {
    try {
      const res = await performJsonBackupDownloadOrFolder(role, backupDirHandle, db);
      triggerRefresh();
      showToast(
        res.method === 'folder'
          ? `Saved backup to folder: ${res.filename}`
          : `Downloaded backup: ${res.filename}`,
        'success'
      );
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (
      !window.confirm(
        `Restore data from "${file.name}"? A safety snapshot of your current live data will be saved automatically first.`
      )
    ) {
      return;
    }
    try {
      const text = await file.text();
      const res = await restoreFromBackupJson(text, role, db);
      triggerRefresh();
      showToast(
        `Restored ${res.salesCount} bills, ${res.itemsCount} items, ${res.customersCount} customers!`,
        'success'
      );
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleRestoreSnapshot = async (snap: SnapshotRecord) => {
    if (
      !window.confirm(
        `Restore snapshot from ${formatDateTimeDDMMYYYY(snap.createdAt)} (${snap.billCount} bills)?`
      )
    ) {
      return;
    }
    try {
      const res = await restoreFromBackupJson(snap.payloadJson, role, db);
      triggerRefresh();
      showToast(`Snapshot restored (${res.salesCount} bills)!`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap bg-white border border-slate-200 rounded-xl p-1 gap-1 text-xs font-semibold">
          {(
            [
              ['bills', `Bills (${sales.length})`],
              ['purchases', `Purchases (${purchases.length})`],
              ['payments', `Payments (${payments.length})`],
              ['expenses', `Expenses (${expenses.length})`],
              ['backup', 'Backup, Export & Snapshots'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSubTab(key)}
              className={`px-3 py-1.5 rounded-lg ${
                subTab === key ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filters bar */}
      {subTab !== 'backup' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, customer, supplier, category..."
              className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-sm"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label className="text-slate-500">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
            <label className="text-slate-500">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      )}

      {/* Bills Table */}
      {subTab === 'bills' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left p-2.5">Invoice No</th>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Customer</th>
                <th className="text-left p-2.5">Mode</th>
                <th className="text-left p-2.5">Status</th>
                <th className="text-right p-2.5">Total</th>
                <th className="text-right p-2.5">Udhaar</th>
                <th className="text-right p-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSales.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <td className="p-2.5 font-mono font-semibold text-slate-900">
                    {s.invoiceNumber}
                  </td>
                  <td className="p-2.5 text-slate-500 whitespace-nowrap">
                    {formatDateTimeDDMMYYYY(s.createdAt)}
                  </td>
                  <td className="p-2.5">{s.customerName}</td>
                  <td className="p-2.5 uppercase font-medium">{s.paymentMethod}</td>
                  <td className="p-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        s.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="p-2.5 text-right font-bold">{formatINR(s.grandTotalPaise)}</td>
                  <td className="p-2.5 text-right text-amber-700">
                    {s.creditPaise > 0 ? formatINR(s.creditPaise) : '-'}
                  </td>
                  <td className="p-2.5 text-right whitespace-nowrap space-x-2">
                    <button
                      onClick={async () => {
                        const items = await db.saleItems.where('saleId').equals(s.id!).toArray();
                        openPrintModal(s, items);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Printer className="w-3.5 h-3.5" /> View/Print
                    </button>
                    {s.status === 'completed' && (
                      <button
                        onClick={() => {
                          setCancelTarget(s);
                          setCancelReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-red-200 text-red-700 rounded-lg hover:bg-red-50"
                      >
                        <Ban className="w-3.5 h-3.5" /> Cancel/Return
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filteredSales.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-slate-400">
                    No bills match filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'purchases' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Supplier</th>
                <th className="text-left p-2.5">Supplier Invoice</th>
                <th className="text-right p-2.5">Items</th>
                <th className="text-right p-2.5">Total Cost</th>
              </tr>
            </thead>
            <tbody>
              {filteredPurchases.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="p-2.5">{formatDateDDMMYYYY(p.purchaseDate)}</td>
                  <td className="p-2.5 font-semibold">{p.supplierName}</td>
                  <td className="p-2.5 font-mono">{p.supplierInvoiceNo}</td>
                  <td className="p-2.5 text-right">{p.items.length}</td>
                  <td className="p-2.5 text-right font-bold">{formatINR(p.totalPaise)}</td>
                </tr>
              ))}
              {filteredPurchases.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-400">
                    No purchases recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'payments' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Customer</th>
                <th className="text-left p-2.5">Method</th>
                <th className="text-left p-2.5">Notes</th>
                <th className="text-right p-2.5">Amount</th>
              </tr>
            </thead>
            <tbody>
              {filteredPayments.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="p-2.5">{formatDateTimeDDMMYYYY(p.createdAt)}</td>
                  <td className="p-2.5 font-semibold">{p.customerName}</td>
                  <td className="p-2.5 uppercase">{p.method}</td>
                  <td className="p-2.5 text-slate-500">{p.notes}</td>
                  <td className="p-2.5 text-right font-bold text-emerald-700">
                    {formatINR(p.amountPaise)}
                  </td>
                </tr>
              ))}
              {filteredPayments.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-400">
                    No due payments recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'expenses' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Category</th>
                <th className="text-left p-2.5">Title</th>
                <th className="text-left p-2.5">Notes</th>
                <th className="text-right p-2.5">Amount</th>
              </tr>
            </thead>
            <tbody>
              {filteredExpenses.map((e) => (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="p-2.5">{formatDateDDMMYYYY(e.expenseDate)}</td>
                  <td className="p-2.5 uppercase">{e.category}</td>
                  <td className="p-2.5 font-semibold">{e.title}</td>
                  <td className="p-2.5 text-slate-500">{e.notes}</td>
                  <td className="p-2.5 text-right font-bold text-red-700">
                    {formatINR(e.amountPaise)}
                  </td>
                </tr>
              ))}
              {filteredExpenses.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-400">
                    No expenses recorded. Add expenses in Settings → Expenses.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Backup Status + JSON Backup/Restore */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <DatabaseBackup className="w-5 h-5 text-blue-700" />
                Backup & Restore (JSON)
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  backupOverdue ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {backupOverdue ? 'Backup Overdue (>24h)' : 'Healthy'}
              </span>
            </div>

            <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl space-y-1">
              <div>
                Last Backup:{' '}
                <span className="font-semibold text-slate-900">
                  {settings.lastBackupAt
                    ? formatDateTimeDDMMYYYY(settings.lastBackupAt)
                    : 'Never backed up'}
                </span>
              </div>
              <div>
                Auto-Backup Folder:{' '}
                <span className="font-semibold text-slate-900">
                  {backupDirHandle ? backupDirHandle.name : 'Browser Downloads (default)'}
                </span>
              </div>
              <div>
                Auto-Snapshots: Every <span className="font-semibold">{settings.autoSnapshotBills}</span>{' '}
                bills or <span className="font-semibold">{settings.autoSnapshotMinutes}</span> mins
                (keeps last 10)
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleJsonBackup}
                className="px-4 py-2.5 bg-blue-800 hover:bg-blue-900 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <DatabaseBackup className="w-4 h-4" />
                Backup Now (JSON)
              </button>
              <button
                onClick={pickBackupDirectory}
                className="px-3.5 py-2.5 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <FolderOpen className="w-4 h-4" />
                Choose Backup Folder
              </button>
              <button
                onClick={async () => {
                  await createRollingSnapshot('manual', db);
                  triggerRefresh();
                  showToast('Manual snapshot saved to rolling store', 'success');
                }}
                className="px-3.5 py-2.5 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl text-xs font-semibold"
              >
                Save Quick Snapshot
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                Restore from JSON Backup (Owner Only)
              </div>
              <p className="text-[11px] text-slate-500">
                Validates SHA-256 checksum & schema version before touching live data. Older
                schema backups migrate automatically, and a safety snapshot is saved first.
              </p>
              <label
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  role === 'owner'
                    ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Upload className="w-4 h-4" />
                Select .json Backup File to Restore
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={role !== 'owner'}
                  onChange={handleRestoreFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Accountant Exports + Rolling Snapshots */}
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                Accountant Reports & Exports
              </h2>
              <div className="flex flex-wrap gap-2 items-center text-xs">
                <label className="text-slate-500">From</label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
                <label className="text-slate-500">To</label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={async () => {
                    const f = await exportRecordsPDF(fromDate, toDate, db);
                    showToast(`Downloaded ${f}`, 'success');
                  }}
                  className="px-3.5 py-2 bg-red-700 hover:bg-red-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-4 h-4" /> Full Record PDF
                </button>
                <button
                  onClick={async () => {
                    const f = await exportAccountantExcel(fromDate, toDate, db);
                    showToast(`Downloaded ${f}`, 'success');
                  }}
                  className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4" /> Excel (.xlsx)
                </button>
                <button
                  onClick={async () => {
                    const f = await exportAccountantCSV(fromDate, toDate, db);
                    showToast(`Downloaded ${f}`, 'success');
                  }}
                  className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  Sales CSV
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <History className="w-4 h-4 text-slate-700" />
                Rolling Local Snapshots (Last 10)
              </h2>
              <div className="space-y-2 max-h-52 overflow-y-auto">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="flex items-center justify-between text-xs p-2.5 bg-slate-50 rounded-xl border border-slate-200"
                  >
                    <div>
                      <div className="font-semibold text-slate-800">
                        {formatDateTimeDDMMYYYY(snap.createdAt)} ·{' '}
                        <span className="uppercase text-blue-800">{snap.reason}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {snap.billCount} bills · v{snap.schemaVersion}
                      </div>
                    </div>
                    {role === 'owner' && (
                      <button
                        onClick={() => handleRestoreSnapshot(snap)}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg hover:bg-amber-50 hover:border-amber-400 font-medium inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> Restore
                      </button>
                    )}
                  </div>
                ))}
                {snapshots.length === 0 && (
                  <p className="text-xs text-slate-400">No rolling snapshots stored yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Bill Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCancelSale}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-red-700">
              Cancel / Return {cancelTarget.invoiceNumber}
            </h3>
            <p className="text-xs text-slate-600">
              Bill is marked cancelled (never deleted). Stock quantities and any customer udhaar
              balance will be automatically reversed.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Mandatory Cancellation / Return Reason *
              </label>
              <input
                required
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Customer returned items / wrong bill"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-sm"
              >
                Back
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-semibold"
              >
                Confirm Cancel & Reverse
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
