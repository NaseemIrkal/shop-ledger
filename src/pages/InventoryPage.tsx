import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  Download,
  Edit3,
  FileSpreadsheet,
  PackagePlus,
  Plus,
  Search,
  Trash2,
  Truck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import {
  adjustInventoryStock,
  createInventoryItem,
  importInventoryItemsFromCsv,
  recordPurchaseStockIn,
  softDeleteInventoryItem,
  updateInventoryItem,
  type CsvImportResult,
} from '../services/inventoryService';
import type { InventoryItem, ItemUnit, StockMovement } from '../types/domain';
import { formatDateTimeDDMMYYYY, toLocalDateKey } from '../utils/date';
import { formatINR, paiseToRupeesString, rupeesToPaise } from '../utils/money';
import { formatQty, qtyToMilliUnits } from '../utils/quantity';

const UNITS: ItemUnit[] = ['pcs', 'kg', 'g', 'ltr', 'ml', 'box', 'pack', 'mtr', 'bag'];

export function InventoryPage() {
  const { role, refreshCounter, triggerRefresh, showToast } = useApp();
  const [subTab, setSubTab] = useState<'items' | 'purchase' | 'movements'>('items');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [csvResult, setCsvResult] = useState<CsvImportResult | null>(null);

  // Add/Edit Modal
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [showItemForm, setShowItemForm] = useState(false);
  const [formName, setFormName] = useState('');
  const [formSku, setFormSku] = useState('');
  const [formCategory, setFormCategory] = useState('General');
  const [formUnit, setFormUnit] = useState<ItemUnit>('pcs');
  const [formBuyPrice, setFormBuyPrice] = useState('0');
  const [formSellPrice, setFormSellPrice] = useState('0');
  const [formTax, setFormTax] = useState('5');
  const [formStock, setFormStock] = useState('0');
  const [formThreshold, setFormThreshold] = useState('5');

  // Stock Adjustment Modal
  const [adjustTarget, setAdjustTarget] = useState<InventoryItem | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Purchase / Stock-In State
  const [supplierName, setSupplierName] = useState('');
  const [supplierInv, setSupplierInv] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => toLocalDateKey());
  const [purchaseNotes, setPurchaseNotes] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<
    Array<{ itemId: number; qty: string; cost: string }>
  >([]);

  useEffect(() => {
    Promise.all([
      db.inventory.filter((i) => !i.isDeleted).sortBy('name'),
      db.stockMovements.orderBy('id').reverse().limit(250).toArray(),
    ]).then(([inv, mov]) => {
      setItems(inv);
      setMovements(mov);
    });
  }, [refreshCounter]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (lowOnly && i.stockMilliUnits > i.lowStockThresholdMilliUnits) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
      );
    });
  }, [items, search, lowOnly]);

  const handleDownloadCsvTemplate = () => {
    const csvContent = [
      'Name,SKU,Category,Unit,Purchase Price,Selling Price,GST %,Opening Stock,Low Stock Threshold',
      'Basmati Rice 25kg,RICE-25KG,Grains,bag,1850,2100,5,40,10',
      'Toor Dal 1kg,DAL-1KG,Pulses,kg,135,160,0,100,20',
      'Sunflower Oil 1L,OIL-1L,Oils,ltr,118,135,5,60,15',
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'shopledger-inventory-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const result = await importInventoryItemsFromCsv(buffer, role, db);
      setCsvResult(result);
      triggerRefresh();
      if (result.importedCount > 0) {
        showToast(
          `Imported ${result.importedCount} item(s)${result.skippedCount > 0 ? ` (${result.skippedCount} skipped)` : ''}`,
          'success'
        );
      } else {
        showToast('No valid rows imported. Check CSV format.', 'error');
      }
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const openCreateModal = () => {
    setEditingItem(null);
    setFormName('');
    setFormSku('');
    setFormCategory('General');
    setFormUnit('pcs');
    setFormBuyPrice('');
    setFormSellPrice('');
    setFormTax('5');
    setFormStock('0');
    setFormThreshold('5');
    setShowItemForm(true);
  };

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setFormName(item.name);
    setFormSku(item.sku);
    setFormCategory(item.category);
    setFormUnit(item.unit);
    setFormBuyPrice(paiseToRupeesString(item.purchasePricePaise));
    setFormSellPrice(paiseToRupeesString(item.sellingPricePaise));
    setFormTax(String(item.taxPercent));
    setFormStock(String(item.stockMilliUnits / 1000));
    setFormThreshold(String(item.lowStockThresholdMilliUnits / 1000));
    setShowItemForm(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: formName,
        sku: formSku,
        category: formCategory,
        unit: formUnit,
        purchasePricePaise: rupeesToPaise(formBuyPrice || '0'),
        sellingPricePaise: rupeesToPaise(formSellPrice || '0'),
        taxPercent: Number(formTax || '0'),
        lowStockThresholdMilliUnits: qtyToMilliUnits(formThreshold || '0', formUnit),
      };

      if (editingItem) {
        await updateInventoryItem(editingItem.id!, payload, role, db);
        showToast(`Updated "${formName}"`, 'success');
      } else {
        await createInventoryItem(
          {
            ...payload,
            stockMilliUnits: qtyToMilliUnits(formStock || '0', formUnit),
          },
          role,
          db
        );
        showToast(`Added "${formName}"`, 'success');
      }
      setShowItemForm(false);
      triggerRefresh();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleDeleteItem = async (item: InventoryItem) => {
    if (!window.confirm(`Soft-delete "${item.name}"? Past bills remain intact.`)) return;
    try {
      await softDeleteInventoryItem(item.id!, role, db);
      triggerRefresh();
      showToast(`Deleted "${item.name}"`, 'info');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    try {
      const num = Number(adjustDelta);
      if (!Number.isFinite(num) || num === 0) throw new Error('Enter non-zero adjustment');
      const deltaMilli = Math.round(num * 1000);
      await adjustInventoryStock(
        { itemId: adjustTarget.id!, deltaMilliUnits: deltaMilli, reason: adjustReason },
        role,
        db
      );
      setAdjustTarget(null);
      setAdjustDelta('');
      setAdjustReason('');
      triggerRefresh();
      showToast('Stock adjusted', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handlePurchaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const mapped = purchaseLines.map((l) => {
        const inv = items.find((i) => i.id === l.itemId);
        if (!inv) throw new Error('Select a valid item');
        return {
          itemId: inv.id!,
          qtyMilliUnits: qtyToMilliUnits(l.qty, inv.unit),
          unitCostPaise: rupeesToPaise(l.cost),
        };
      });
      await recordPurchaseStockIn(
        {
          supplierName,
          supplierInvoiceNo: supplierInv,
          purchaseDate,
          notes: purchaseNotes,
          items: mapped,
        },
        role,
        db
      );
      setSupplierName('');
      setSupplierInv('');
      setPurchaseNotes('');
      setPurchaseLines([]);
      triggerRefresh();
      showToast('Purchase stock-in recorded!', 'success');
      setSubTab('items');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex bg-white border border-slate-200 rounded-xl p-1 gap-1 text-xs font-semibold">
          <button
            onClick={() => setSubTab('items')}
            className={`px-3 py-1.5 rounded-lg ${
              subTab === 'items' ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Stock Items ({items.length})
          </button>
          <button
            onClick={() => setSubTab('purchase')}
            className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1 ${
              subTab === 'purchase' ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Truck className="w-3.5 h-3.5" /> Purchase / Stock-In
          </button>
          <button
            onClick={() => setSubTab('movements')}
            className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1 ${
              subTab === 'movements' ? 'bg-blue-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ArrowDownUp className="w-3.5 h-3.5" /> Movement Log
          </button>
        </div>

        {subTab === 'items' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleCsvFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleDownloadCsvTemplate}
              className="px-3 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
              title="Download sample CSV format"
            >
              <Download className="w-3.5 h-3.5" /> Sample CSV
            </button>
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="px-3.5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" /> Import CSV
            </button>
            <button
              onClick={openCreateModal}
              className="px-4 py-2 bg-blue-800 text-white rounded-xl text-sm font-semibold hover:bg-blue-900 inline-flex items-center gap-1.5"
            >
              <PackagePlus className="w-4 h-4" /> Add Item
            </button>
          </div>
        )}
      </div>

      {subTab === 'items' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          {csvResult && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">
                  CSV Import Summary: {csvResult.importedCount} added, {csvResult.skippedCount} skipped
                </span>
                <button
                  type="button"
                  onClick={() => setCsvResult(null)}
                  className="text-slate-500 hover:text-slate-800 underline"
                >
                  Dismiss
                </button>
              </div>
              {csvResult.errors.length > 0 && (
                <ul className="list-disc pl-5 text-amber-800 space-y-0.5 max-h-28 overflow-y-auto">
                  {csvResult.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search item name, SKU/barcode, or category..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={lowOnly}
                onChange={(e) => setLowOnly(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Low-Stock Only
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="text-left p-2.5">Item / SKU</th>
                  <th className="text-left p-2.5">Category</th>
                  {role === 'owner' && <th className="text-right p-2.5">Buy Cost</th>}
                  <th className="text-right p-2.5">Sell Price</th>
                  <th className="text-right p-2.5">GST %</th>
                  <th className="text-right p-2.5">Stock</th>
                  <th className="text-right p-2.5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((it) => {
                  const isLow = it.stockMilliUnits <= it.lowStockThresholdMilliUnits;
                  return (
                    <tr key={it.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                      <td className="p-2.5">
                        <div className="font-semibold text-slate-900">{it.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{it.sku}</div>
                      </td>
                      <td className="p-2.5 text-xs text-slate-600">{it.category}</td>
                      {role === 'owner' && (
                        <td className="p-2.5 text-right text-slate-600">
                          {formatINR(it.purchasePricePaise)}
                        </td>
                      )}
                      <td className="p-2.5 text-right font-semibold text-slate-900">
                        {formatINR(it.sellingPricePaise)}
                      </td>
                      <td className="p-2.5 text-right text-xs text-slate-600">{it.taxPercent}%</td>
                      <td className="p-2.5 text-right">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                            isLow
                              ? 'bg-red-100 text-red-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isLow && <AlertTriangle className="w-3 h-3" />}
                          {formatQty(it.stockMilliUnits, it.unit)}
                        </span>
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          onClick={() => {
                            setAdjustTarget(it);
                            setAdjustDelta('');
                            setAdjustReason('');
                          }}
                          className="px-2 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-100"
                          title="Adjust Stock"
                        >
                          Adjust
                        </button>
                        <button
                          onClick={() => openEditModal(it)}
                          className="p-1.5 text-slate-600 hover:text-blue-700"
                          title="Edit Item"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {role === 'owner' && (
                          <button
                            onClick={() => handleDeleteItem(it)}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                            title="Delete Item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center py-8 text-slate-400">
                      No inventory items found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'purchase' && (
        <form
          onSubmit={handlePurchaseSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <h2 className="text-base font-bold text-slate-900">Purchase / Stock-In Entry</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Name *</label>
              <input
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="e.g. Metro Wholesale"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Invoice No *</label>
              <input
                required
                value={supplierInv}
                onChange={(e) => setSupplierInv(e.target.value)}
                placeholder="e.g. SUP-1042"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Purchase Date *</label>
              <input
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Purchased Items</span>
              <button
                type="button"
                onClick={() => {
                  const first = items[0];
                  if (!first) {
                    showToast('Add inventory items first', 'error');
                    return;
                  }
                  setPurchaseLines((p) => [
                    ...p,
                    {
                      itemId: first.id!,
                      qty: '1',
                      cost: paiseToRupeesString(first.purchasePricePaise),
                    },
                  ]);
                }}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Line
              </button>
            </div>

            {purchaseLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-xl">
                <select
                  value={line.itemId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    const inv = items.find((i) => i.id === id);
                    setPurchaseLines((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? {
                              ...row,
                              itemId: id,
                              cost: inv ? paiseToRupeesString(inv.purchasePricePaise) : row.cost,
                            }
                          : row
                      )
                    );
                  }}
                  className="sm:col-span-6 px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({it.sku}) - {it.unit}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  required
                  value={line.qty}
                  onChange={(e) =>
                    setPurchaseLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                    )
                  }
                  placeholder="Qty"
                  className="sm:col-span-2 px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                />
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={line.cost}
                  onChange={(e) =>
                    setPurchaseLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, cost: e.target.value } : row))
                    )
                  }
                  placeholder="Cost ₹"
                  className="sm:col-span-3 px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                />
                <button
                  type="button"
                  onClick={() => setPurchaseLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 text-red-600 flex justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <input
            value={purchaseNotes}
            onChange={(e) => setPurchaseNotes(e.target.value)}
            placeholder="Optional purchase notes..."
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
          />

          <button
            type="submit"
            disabled={purchaseLines.length === 0}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-sm font-semibold"
          >
            Save Purchase & Update Stock
          </button>
        </form>
      )}

      {subTab === 'movements' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Item</th>
                <th className="text-left p-2.5">Type</th>
                <th className="text-right p-2.5">Change</th>
                <th className="text-right p-2.5">Balance After</th>
                <th className="text-left p-2.5">Reason / Ref</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className="p-2.5 whitespace-nowrap text-slate-500">
                    {formatDateTimeDDMMYYYY(m.createdAt)}
                  </td>
                  <td className="p-2.5 font-medium text-slate-900">{m.itemName}</td>
                  <td className="p-2.5 uppercase font-semibold">{m.type}</td>
                  <td
                    className={`p-2.5 text-right font-bold ${
                      m.deltaMilliUnits >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {m.deltaMilliUnits >= 0 ? '+' : ''}
                    {m.deltaMilliUnits / 1000}
                  </td>
                  <td className="p-2.5 text-right">{m.balanceAfterMilliUnits / 1000}</td>
                  <td className="p-2.5 text-slate-600">{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Item Add/Edit Modal */}
      {showItemForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveItem}
            className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              {editingItem ? `Edit ${editingItem.name}` : 'Add Inventory Item'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Item Name *</label>
                <input
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">SKU / Barcode *</label>
                <input
                  required
                  value={formSku}
                  onChange={(e) => setFormSku(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                <input
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Unit</label>
                <select
                  value={formUnit}
                  onChange={(e) => setFormUnit(e.target.value as ItemUnit)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">GST / Tax %</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={formTax}
                  onChange={(e) => setFormTax(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Purchase Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  disabled={Boolean(editingItem && role === 'staff')}
                  value={formBuyPrice}
                  onChange={(e) => setFormBuyPrice(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Selling Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  disabled={Boolean(editingItem && role === 'staff')}
                  value={formSellPrice}
                  onChange={(e) => setFormSellPrice(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                />
              </div>
              {!editingItem && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Opening Stock</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formStock}
                    onChange={(e) => setFormStock(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Low-Stock Threshold
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={formThreshold}
                  onChange={(e) => setFormThreshold(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowItemForm(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-blue-800 text-white rounded-xl text-sm font-semibold"
              >
                Save Item
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Adjust Stock: {adjustTarget.name}
            </h3>
            <p className="text-xs text-slate-500">
              Current Stock: {formatQty(adjustTarget.stockMilliUnits, adjustTarget.unit)}. Use
              negative number for damage/loss (e.g., -2) or positive for found stock.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Quantity Change ({adjustTarget.unit}) *
              </label>
              <input
                type="number"
                step="any"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="e.g. -2 or +5"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Mandatory Reason (Damage / Loss / Audit) *
              </label>
              <input
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Torn bag / Expired item"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-amber-600 text-white rounded-xl text-sm font-semibold"
              >
                Apply Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}