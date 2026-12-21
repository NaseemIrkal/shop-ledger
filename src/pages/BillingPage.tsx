import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { FEATURES } from '../config/features';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import { createEmptyBillingDraft } from '../db/defaults';
import { logAppError } from '../services/auditService';
import { createRollingSnapshot } from '../services/backupService';
import {
  clearBillingDraft,
  createSale,
  loadBillingDraft,
  saveBillingDraft,
} from '../services/billingService';
import { createCustomer } from '../services/customerService';
import { seedDemoData } from '../services/seedService';
import type { BillingDraft, Customer, InventoryItem, PaymentMethod } from '../types/domain';
import { generateIdempotencyKey } from '../utils/crypto';
import { calculateBillTotals, calculateLineAmounts, formatINR, rupeesToPaise } from '../utils/money';
import { formatQty, qtyToMilliUnits } from '../utils/quantity';

export function BillingPage() {
  const { settings, role, refreshCounter, triggerRefresh, openPrintModal, showToast, setActivePage } = useApp();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [draft, setDraft] = useState<BillingDraft>(createEmptyBillingDraft);
  const [draftLoaded, setDraftLoaded] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(generateIdempotencyKey);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([
      db.inventory.filter((i) => !i.isDeleted).sortBy('name'),
      db.customers.filter((c) => !c.isDeleted).sortBy('name'),
    ]).then(([inv, cust]) => {
      setItems(inv);
      setCustomers(cust);
    });
  }, [refreshCounter]);

  // Recover active draft on startup (power-cut safety)
  useEffect(() => {
    loadBillingDraft(db).then((loaded) => {
      setDraft(loaded);
      setDraftLoaded(true);
    });
  }, []);

  // Auto-save draft whenever cart/fields change
  useEffect(() => {
    if (!draftLoaded) return;
    saveBillingDraft(draft, db).catch((err) => logAppError('saveBillingDraft', err));
  }, [draft, draftLoaded]);

  // Keyboard shortcuts: "/" focuses search, "F2" saves bill
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id!, i])), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items.slice(0, 24);
    return items
      .filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.sku.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [items, searchQuery]);

  const addItemToCart = useCallback(
    (item: InventoryItem) => {
      if (item.stockMilliUnits <= 0) {
        showToast(`"${item.name}" is out of stock!`, 'error');
        return;
      }
      setDraft((prev) => {
        const existingIdx = prev.items.findIndex((l) => l.itemId === item.id);
        if (existingIdx >= 0) {
          const next = [...prev.items];
          const currNum = Number(next[existingIdx].qtyInput) || 0;
          const nextNum = currNum + 1;
          if (nextNum * 1000 > item.stockMilliUnits) {
            showToast(`Only ${formatQty(item.stockMilliUnits, item.unit)} available`, 'error');
            return prev;
          }
          next[existingIdx] = { ...next[existingIdx], qtyInput: String(nextNum) };
          return { ...prev, items: next };
        }
        const defaultQty = item.stockMilliUnits >= 1000 ? '1' : String(item.stockMilliUnits / 1000);
        return {
          ...prev,
          items: [...prev.items, { itemId: item.id!, qtyInput: defaultQty }],
        };
      });
    },
    [showToast]
  );

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = searchQuery.trim().toLowerCase();
      if (!q) return;
      const exactSku = items.find((i) => i.sku.toLowerCase() === q);
      const target = exactSku ?? filteredItems[0];
      if (target) {
        addItemToCart(target);
        setSearchQuery('');
      } else {
        showToast('No matching item found', 'error');
      }
    }
  };

  // Compute live cart line calculations & bill totals
  const cartSummary = useMemo(() => {
    const lineCalcs = [];
    const resolvedLines: Array<{
      item: InventoryItem;
      qtyInput: string;
      qtyMilli: number;
      unitPricePaise: number;
      lineTotalPaise: number;
      taxAmountPaise: number;
      error?: string;
    }> = [];

    for (const dItem of draft.items) {
      const inv = itemMap.get(dItem.itemId);
      if (!inv) continue;
      let qtyMilli = 0;
      let err: string | undefined;
      try {
        qtyMilli = qtyToMilliUnits(dItem.qtyInput || '0', inv.unit);
        if (qtyMilli <= 0) err = 'Qty > 0 required';
        else if (qtyMilli > inv.stockMilliUnits) {
          err = `Max ${formatQty(inv.stockMilliUnits, inv.unit)}`;
        }
      } catch (e) {
        err = (e as Error).message;
      }

      const unitPricePaise = dItem.customPricePaise ?? inv.sellingPricePaise;
      if (!err && qtyMilli > 0) {
        const calc = calculateLineAmounts({
          qtyMilliUnits: qtyMilli,
          unitPricePaise,
          unitCostPaise: inv.purchasePricePaise,
          taxPercent: inv.taxPercent,
          taxMode: settings.taxMode,
        });
        lineCalcs.push(calc);
        resolvedLines.push({
          item: inv,
          qtyInput: dItem.qtyInput,
          qtyMilli,
          unitPricePaise,
          lineTotalPaise: calc.lineTotalPaise,
          taxAmountPaise: calc.taxAmountPaise,
        });
      } else {
        resolvedLines.push({
          item: inv,
          qtyInput: dItem.qtyInput,
          qtyMilli,
          unitPricePaise,
          lineTotalPaise: 0,
          taxAmountPaise: 0,
          error: err,
        });
      }
    }

    let discountVal = 0;
    try {
      if (draft.discountType === 'flat') {
        discountVal = rupeesToPaise(draft.discountValue || '0');
      } else {
        discountVal = Math.max(0, Math.min(100, Number(draft.discountValue || '0') || 0));
      }
    } catch {
      discountVal = 0;
    }

    const totals = calculateBillTotals({
      lines: lineCalcs,
      discountType: draft.discountType,
      discountValue: discountVal,
      enableAutoRounding: settings.enableAutoRounding,
    });

    return { resolvedLines, totals, discountVal };
  }, [draft.items, draft.discountType, draft.discountValue, itemMap, settings.taxMode, settings.enableAutoRounding]);

  const handleSaveBill = async () => {
    if (submitting) return;
    if (cartSummary.resolvedLines.length === 0) {
      showToast('Add at least one item to bill', 'error');
      return;
    }
    const lineWithErr = cartSummary.resolvedLines.find((l) => l.error);
    if (lineWithErr) {
      showToast(`${lineWithErr.item.name}: ${lineWithErr.error}`, 'error');
      return;
    }

    setSubmitting(true);
    try {
      const cashPaise = rupeesToPaise(draft.cashInput || '0');
      const upiPaise = rupeesToPaise(draft.upiInput || '0');
      const cardPaise = rupeesToPaise(draft.cardInput || '0');

      const result = await createSale(
        {
          idempotencyKey,
          customerId: draft.customerId,
          items: cartSummary.resolvedLines.map((l) => ({
            itemId: l.item.id!,
            qtyMilliUnits: l.qtyMilli,
            customUnitPricePaise:
              l.unitPricePaise !== l.item.sellingPricePaise ? l.unitPricePaise : undefined,
          })),
          discountType: draft.discountType,
          discountValue: cartSummary.discountVal,
          paymentMethod: draft.paymentMethod,
          paymentBreakdown: { cashPaise, upiPaise, cardPaise },
          notes: draft.notes,
        },
        role,
        db
      );

      if (result.shouldAutoSnapshot) {
        createRollingSnapshot('auto_bills', db).catch((err) => logAppError('AutoSnapshot', err));
      }

      setDraft(createEmptyBillingDraft());
      setIdempotencyKey(generateIdempotencyKey());
      triggerRefresh();
      showToast(`Bill ${result.sale.invoiceNumber} saved!`, 'success');
      openPrintModal(result.sale, result.items);
    } catch (err) {
      await logAppError('BillingPage.handleSaveBill', err);
      showToast((err as Error).message || 'Failed to save bill', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const cust = await createCustomer(
        { name: newCustName, phone: newCustPhone, address: '', gstin: '', notes: '' },
        role,
        db
      );
      setDraft((prev) => ({ ...prev, customerId: cust.id! }));
      setShowNewCustomer(false);
      setNewCustName('');
      setNewCustPhone('');
      triggerRefresh();
      showToast(`Customer "${cust.name}" added`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const grand = cartSummary.totals.grandTotalPaise;
  const paidEnteredPaise = (() => {
    try {
      return (
        rupeesToPaise(draft.cashInput || '0') +
        rupeesToPaise(draft.upiInput || '0') +
        rupeesToPaise(draft.cardInput || '0')
      );
    } catch {
      return 0;
    }
  })();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Fast Search + Item Picker */}
      <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Scan barcode / type SKU or name → press Enter (Press /)"
            className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="text-xs text-slate-500 flex items-center justify-between">
          <span>Click an item or press Enter to add</span>
          <span>{items.length} active SKUs</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[62vh] overflow-y-auto pr-1">
          {filteredItems.map((item) => {
            const outOfStock = item.stockMilliUnits <= 0;
            const lowStock = item.stockMilliUnits <= item.lowStockThresholdMilliUnits;
            return (
              <button
                key={item.id}
                type="button"
                disabled={outOfStock}
                onClick={() => addItemToCart(item)}
                className={`text-left p-3 rounded-xl border transition ${
                  outOfStock
                    ? 'bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed'
                    : 'bg-white border-slate-200 hover:border-blue-500 hover:bg-blue-50/40'
                }`}
              >
                <div className="flex justify-between items-start gap-2">
                  <span className="font-semibold text-sm text-slate-900 line-clamp-1">
                    {item.name}
                  </span>
                  <span className="font-bold text-sm text-blue-800 shrink-0">
                    {formatINR(item.sellingPricePaise, true)}
                  </span>
                </div>
                <div className="flex justify-between items-center mt-1 text-[11px]">
                  <span className="text-slate-500 font-mono">{item.sku}</span>
                  <span
                    className={`font-medium ${
                      outOfStock ? 'text-red-600' : lowStock ? 'text-amber-600' : 'text-emerald-700'
                    }`}
                  >
                    Stock: {formatQty(item.stockMilliUnits, item.unit)}
                  </span>
                </div>
              </button>
            );
          })}
          {filteredItems.length === 0 && (
            <div className="col-span-2 text-center py-8 text-sm text-slate-500 space-y-3">
              <p>
                {items.length === 0
                  ? 'Your store has 0 items yet.'
                  : 'No items match your search.'}
              </p>
              {items.length === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {FEATURES.enableDemoSeedButton && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await seedDemoData(db);
                          triggerRefresh();
                          showToast('Demo data loaded! (10 items, 5 customers, 9 bills)', 'success');
                        } catch (err) {
                          showToast((err as Error).message, 'error');
                        }
                      }}
                      className="px-3.5 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Load Sample Demo Data
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActivePage('inventory')}
                    className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold"
                  >
                    + Add Item in Inventory
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Cart + Customer + Payment */}
      <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col gap-4">
        {/* Top bar: Customer + Draft status */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2 flex-1 min-w-[220px]">
            <select
              value={draft.customerId ?? ''}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  customerId: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">Walk-in Customer (Cash/UPI/Card)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone}) {c.balancePaise > 0 ? `- Due ${formatINR(c.balancePaise, true)}` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowNewCustomer((v) => !v)}
              className="px-2.5 py-2 border border-slate-300 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              title="Quick add customer"
            >
              <UserPlus className="w-4 h-4" />
              New
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Draft Auto-Saved
            </span>
            {draft.items.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await clearBillingDraft(db);
                  setDraft(createEmptyBillingDraft());
                }}
                className="text-slate-500 hover:text-red-600 inline-flex items-center gap-1 px-2 py-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Inline Quick Customer Modal */}
        {showNewCustomer && (
          <form
            onSubmit={handleQuickAddCustomer}
            className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex flex-wrap gap-2 items-end"
          >
            <div className="flex-1 min-w-[140px]">
              <label className="block text-[11px] font-medium text-blue-900 mb-1">Name</label>
              <input
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-blue-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div className="flex-1 min-w-[130px]">
              <label className="block text-[11px] font-medium text-blue-900 mb-1">Phone</label>
              <input
                required
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="10 digits"
                className="w-full px-2.5 py-1.5 border border-blue-300 rounded-lg text-sm bg-white"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 bg-blue-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Save
            </button>
          </form>
        )}

        {/* Cart Items Table */}
        <div className="overflow-x-auto min-h-[180px] max-h-[34vh] overflow-y-auto border border-slate-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 sticky top-0">
              <tr>
                <th className="text-left p-2.5">Item</th>
                <th className="text-right p-2.5 w-24">Qty</th>
                <th className="text-right p-2.5 w-24">Rate</th>
                <th className="text-right p-2.5">Tax</th>
                <th className="text-right p-2.5">Total</th>
                <th className="p-2.5 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {cartSummary.resolvedLines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <ShoppingCart className="w-6 h-6 mx-auto mb-1 opacity-50" />
                    Cart is empty. Search or click items on the left.
                  </td>
                </tr>
              ) : (
                cartSummary.resolvedLines.map((line) => (
                  <tr key={line.item.id} className="border-t border-slate-100">
                    <td className="p-2.5">
                      <div className="font-medium text-slate-900">{line.item.name}</div>
                      <div className="text-[11px] text-slate-400">
                        Avail: {formatQty(line.item.stockMilliUnits, line.item.unit)}
                        {line.error && (
                          <span className="text-red-600 font-semibold ml-2">{line.error}</span>
                        )}
                      </div>
                    </td>
                    <td className="p-2.5 text-right">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={line.qtyInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            items: prev.items.map((it) =>
                              it.itemId === line.item.id ? { ...it, qtyInput: val } : it
                            ),
                          }));
                        }}
                        className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-right text-sm"
                      />
                    </td>
                    <td className="p-2.5 text-right font-medium">
                      {formatINR(line.unitPricePaise)}
                    </td>
                    <td className="p-2.5 text-right text-xs text-slate-500">
                      {line.item.taxPercent}%
                    </td>
                    <td className="p-2.5 text-right font-semibold text-slate-900">
                      {formatINR(line.lineTotalPaise)}
                    </td>
                    <td className="p-2.5 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            items: prev.items.filter((it) => it.itemId !== line.item.id),
                          }))
                        }
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Totals + Discount + Payment Mode */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
          {/* Payment Section */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-600 w-16">Discount:</label>
              <select
                value={draft.discountType}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, discountType: e.target.value as 'flat' | 'percent' }))
                }
                className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
              >
                <option value="flat">₹ Flat</option>
                <option value="percent">% Off</option>
              </select>
              <input
                type="number"
                min="0"
                step="any"
                value={draft.discountValue}
                onChange={(e) => setDraft((p) => ({ ...p, discountValue: e.target.value }))}
                placeholder="0"
                className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm text-right"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Payment Mode
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['cash', 'upi', 'card', 'split', 'partial', 'credit'] as PaymentMethod[]).map(
                  (m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, paymentMethod: m }))}
                      className={`py-1.5 px-2 rounded-lg text-xs font-semibold uppercase border transition ${
                        draft.paymentMethod === m
                          ? 'bg-blue-800 text-white border-blue-800'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {m === 'credit' ? 'Udhaar' : m}
                    </button>
                  )
                )}
              </div>
            </div>

            {(draft.paymentMethod === 'split' || draft.paymentMethod === 'partial') && (
              <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[10px] font-medium text-slate-500">Cash (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={draft.cashInput}
                    onChange={(e) => setDraft((p) => ({ ...p, cashInput: e.target.value }))}
                    placeholder="0"
                    className="w-full px-2 py-1 border border-slate-300 rounded-lg text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500">UPI (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={draft.upiInput}
                    onChange={(e) => setDraft((p) => ({ ...p, upiInput: e.target.value }))}
                    placeholder="0"
                    className="w-full px-2 py-1 border border-slate-300 rounded-lg text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500">Card (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={draft.cardInput}
                    onChange={(e) => setDraft((p) => ({ ...p, cardInput: e.target.value }))}
                    placeholder="0"
                    className="w-full px-2 py-1 border border-slate-300 rounded-lg text-xs bg-white"
                  />
                </div>
                <div className="col-span-3 text-[11px] flex justify-between text-slate-600 pt-1">
                  <span>Paid: {formatINR(paidEnteredPaise)}</span>
                  <span className="font-semibold text-amber-700">
                    {draft.paymentMethod === 'partial'
                      ? `Udhaar: ${formatINR(Math.max(0, grand - paidEnteredPaise))}`
                      : `Diff: ${formatINR(grand - paidEnteredPaise)}`}
                  </span>
                </div>
              </div>
            )}

            <input
              type="text"
              value={draft.notes}
              onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Optional bill notes..."
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
            />
          </div>

          {/* Summary Box */}
          <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 flex flex-col justify-between space-y-2">
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal (Ex-Tax)</span>
                <span>{formatINR(cartSummary.totals.subtotalPaise)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Tax (GST · {settings.taxMode})</span>
                <span>{formatINR(cartSummary.totals.taxTotalPaise)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount</span>
                <span>-{formatINR(cartSummary.totals.discountPaise)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Round Off</span>
                <span>{formatINR(cartSummary.totals.roundOffPaise)}</span>
              </div>
              <div className="flex justify-between text-lg font-bold text-slate-900 pt-2 border-t border-slate-300">
                <span>Grand Total</span>
                <span>{formatINR(grand)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting || cartSummary.resolvedLines.length === 0}
              onClick={handleSaveBill}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm transition"
            >
              <Printer className="w-4 h-4" />
              {submitting ? 'Saving Bill...' : 'Save & Print Bill'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
