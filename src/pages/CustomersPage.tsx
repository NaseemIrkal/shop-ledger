import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Edit3,
  IndianRupee,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import {
  createCustomer,
  getCustomerLedger,
  type LedgerEntry,
  recordCustomerPayment,
  softDeleteCustomer,
  updateCustomer,
} from '../services/customerService';
import type { Customer } from '../types/domain';
import { formatDateTimeDDMMYYYY } from '../utils/date';
import { formatINR, rupeesToPaise } from '../utils/money';

export function CustomersPage() {
  const { role, refreshCounter, triggerRefresh, showToast, openPrintModal } = useApp();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);

  // Customer form modal
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [gstin, setGstin] = useState('');
  const [notes, setNotes] = useState('');

  // Payment modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [payNotes, setPayNotes] = useState('');

  useEffect(() => {
    db.customers
      .filter((c) => !c.isDeleted)
      .sortBy('name')
      .then((list) => {
        setCustomers(list);
        if (selectedId && !list.some((c) => c.id === selectedId)) {
          setSelectedId(null);
        }
      });
  }, [refreshCounter, selectedId]);

  useEffect(() => {
    if (selectedId !== null) {
      getCustomerLedger(selectedId, db).then(setLedger);
    } else {
      setLedger([]);
    }
  }, [selectedId, refreshCounter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId]
  );

  const totalDues = useMemo(
    () => customers.reduce((sum, c) => sum + Math.max(0, c.balancePaise), 0),
    [customers]
  );

  const openAdd = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setAddress('');
    setGstin('');
    setNotes('');
    setShowForm(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setAddress(c.address);
    setGstin(c.gstin);
    setNotes(c.notes);
    setShowForm(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await updateCustomer(editing.id!, { name, phone, address, gstin, notes }, role, db);
        showToast('Customer updated', 'success');
      } else {
        const created = await createCustomer({ name, phone, address, gstin, notes }, role, db);
        setSelectedId(created.id!);
        showToast('Customer added', 'success');
      }
      setShowForm(false);
      triggerRefresh();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleDelete = async (c: Customer) => {
    if (!window.confirm(`Soft-delete customer "${c.name}"?`)) return;
    try {
      await softDeleteCustomer(c.id!, role, db);
      triggerRefresh();
      showToast('Customer deleted', 'info');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    try {
      const amountPaise = rupeesToPaise(payAmount);
      await recordCustomerPayment(
        {
          customerId: selectedCustomer.id!,
          amountPaise,
          method: payMethod,
          notes: payNotes,
        },
        role,
        db
      );
      setShowPayModal(false);
      setPayAmount('');
      setPayNotes('');
      triggerRefresh();
      showToast('Payment recorded against dues!', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Customer List */}
      <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Customers ({customers.length})</h2>
            <p className="text-xs text-amber-700 font-medium">
              Total Receivable Dues: {formatINR(totalDues)}
            </p>
          </div>
          <button
            onClick={openAdd}
            className="px-3 py-2 bg-blue-800 text-white rounded-xl text-xs font-semibold hover:bg-blue-900 inline-flex items-center gap-1"
          >
            <UserPlus className="w-4 h-4" /> Add Customer
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or phone..."
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-sm"
          />
        </div>

        <div className="space-y-1.5 max-h-[62vh] overflow-y-auto pr-1">
          {filtered.map((c) => {
            const active = c.id === selectedId;
            return (
              <div
                key={c.id}
                onClick={() => setSelectedId(c.id!)}
                className={`p-3 rounded-xl border cursor-pointer transition flex items-center justify-between ${
                  active
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="font-semibold text-sm text-slate-900">{c.name}</div>
                  <div className="text-xs text-slate-500">{c.phone}</div>
                </div>
                <div className="text-right">
                  <div
                    className={`text-sm font-bold ${
                      c.balancePaise > 0
                        ? 'text-amber-700'
                        : c.balancePaise < 0
                        ? 'text-emerald-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {formatINR(c.balancePaise)}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {c.balancePaise > 0 ? 'Udhaar Due' : 'Settled'}
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <p className="text-center text-xs text-slate-400 py-8">No customers found.</p>
          )}
        </div>
      </div>

      {/* Right: Customer Detail & Ledger */}
      <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        {!selectedCustomer ? (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-slate-400 text-sm">
            <BookOpen className="w-8 h-8 mb-2 opacity-50" />
            Select a customer to view full purchase & payment ledger
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{selectedCustomer.name}</h2>
                <p className="text-xs text-slate-500">
                  Ph: {selectedCustomer.phone}
                  {selectedCustomer.address ? ` · ${selectedCustomer.address}` : ''}
                  {selectedCustomer.gstin ? ` · GSTIN: ${selectedCustomer.gstin}` : ''}
                </p>
                {selectedCustomer.notes && (
                  <p className="text-xs text-slate-500 italic mt-1">{selectedCustomer.notes}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedCustomer.balancePaise > 0 && (
                  <button
                    onClick={() => {
                      setPayAmount((selectedCustomer.balancePaise / 100).toFixed(2));
                      setPayMethod('cash');
                      setPayNotes('');
                      setShowPayModal(true);
                    }}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <IndianRupee className="w-3.5 h-3.5" /> Record Payment
                  </button>
                )}
                <button
                  onClick={() => openEdit(selectedCustomer)}
                  className="p-2 border border-slate-300 rounded-xl text-slate-600 hover:bg-slate-50"
                  title="Edit"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
                {role === 'owner' && (
                  <button
                    onClick={() => handleDelete(selectedCustomer)}
                    className="p-2 border border-slate-300 rounded-xl text-slate-500 hover:text-red-600 hover:bg-red-50"
                    title="Delete Customer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 flex justify-between items-center">
              <span className="text-xs font-semibold text-amber-900">Outstanding Balance</span>
              <span className="text-lg font-bold text-amber-800">
                {formatINR(selectedCustomer.balancePaise)}
              </span>
            </div>

            <div className="overflow-x-auto max-h-[50vh] overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left p-2.5">Date</th>
                    <th className="text-left p-2.5">Ref</th>
                    <th className="text-left p-2.5">Details</th>
                    <th className="text-right p-2.5">Due (+)</th>
                    <th className="text-right p-2.5">Paid (-)</th>
                    <th className="text-right p-2.5">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="p-2.5 whitespace-nowrap text-slate-500">
                        {formatDateTimeDDMMYYYY(row.date)}
                      </td>
                      <td className="p-2.5 font-mono">
                        {row.rawSale ? (
                          <button
                            onClick={async () => {
                              const items = await db.saleItems
                                .where('saleId')
                                .equals(row.rawSale!.id!)
                                .toArray();
                              openPrintModal(row.rawSale!, items);
                            }}
                            className="text-blue-700 hover:underline font-semibold"
                          >
                            {row.reference}
                          </button>
                        ) : (
                          row.reference
                        )}
                      </td>
                      <td className="p-2.5 text-slate-700">{row.description}</td>
                      <td className="p-2.5 text-right text-amber-700 font-medium">
                        {row.debitPaise > 0 ? formatINR(row.debitPaise) : '-'}
                      </td>
                      <td className="p-2.5 text-right text-emerald-700 font-medium">
                        {row.creditPaise > 0 ? formatINR(row.creditPaise) : '-'}
                      </td>
                      <td className="p-2.5 text-right font-bold text-slate-900">
                        {formatINR(row.runningBalancePaise)}
                      </td>
                    </tr>
                  ))}
                  {ledger.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-slate-400">
                        No transactions for this customer yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Customer Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustomer}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              {editing ? `Edit ${editing.name}` : 'Add Customer'}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Name *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Phone *</label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Address</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">GSTIN (Optional)</label>
              <input
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="15-character GSTIN"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-blue-800 text-white rounded-xl text-sm font-semibold"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Payment Modal */}
      {showPayModal && selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordPayment}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Receive Due Payment — {selectedCustomer.name}
            </h3>
            <p className="text-xs text-slate-500">
              Current Due: <span className="font-bold text-amber-700">{formatINR(selectedCustomer.balancePaise)}</span>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Amount Received (₹) *</label>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Payment Method</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'cash' | 'upi' | 'card')}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              >
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="e.g. GPay ref / receipt no"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-sm font-semibold"
              >
                Save Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
