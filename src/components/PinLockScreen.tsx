import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { UserRole } from '../types/domain';
import { verifyPin } from '../utils/crypto';

export function PinLockScreen() {
  const { settings, unlockWithRole } = useApp();
  const [selectedRole, setSelectedRole] = useState<UserRole>('owner');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  const hasStaffPin = Boolean(settings.staffPinHash);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (selectedRole === 'owner') {
        if (!settings.ownerPinHash) {
          unlockWithRole('owner');
          return;
        }
        const ok = await verifyPin(pin, settings.ownerPinHash);
        if (!ok) {
          setError('Incorrect Owner PIN');
          return;
        }
        unlockWithRole('owner');
      } else {
        if (!settings.staffPinHash) {
          unlockWithRole('staff');
          return;
        }
        const ok = await verifyPin(pin, settings.staffPinHash);
        if (!ok) {
          setError('Incorrect Staff PIN');
          return;
        }
        unlockWithRole('staff');
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="max-w-sm w-full bg-white rounded-2xl shadow-2xl p-6 space-y-5">
        <div className="text-center space-y-1">
          <div className="w-12 h-12 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center mx-auto mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">{settings.shopName}</h1>
          <p className="text-xs text-slate-500">Enter PIN to unlock POS & Ledger</p>
        </div>

        <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setSelectedRole('owner');
              setPin('');
              setError('');
            }}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition ${
              selectedRole === 'owner' ? 'bg-white shadow text-blue-900' : 'text-slate-600'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Owner
          </button>
          <button
            type="button"
            disabled={!hasStaffPin && Boolean(settings.ownerPinHash)}
            onClick={() => {
              setSelectedRole('staff');
              setPin('');
              setError('');
            }}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition disabled:opacity-40 ${
              selectedRole === 'staff' ? 'bg-white shadow text-blue-900' : 'text-slate-600'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            Staff
          </button>
        </div>

        <form onSubmit={handleUnlock} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              {selectedRole === 'owner' ? 'Owner PIN' : 'Staff PIN'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Enter 4–8 digit PIN"
              className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          {error && <p className="text-xs text-red-600 text-center font-medium">{error}</p>}
          <button
            type="submit"
            className="w-full py-2.5 bg-blue-800 text-white rounded-xl font-semibold text-sm hover:bg-blue-900 transition"
          >
            Unlock
          </button>
        </form>
      </div>
    </div>
  );
}
