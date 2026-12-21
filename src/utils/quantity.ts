import type { ItemUnit } from '../types/domain';

const DECIMAL_UNITS = new Set<ItemUnit>(['kg', 'g', 'ltr', 'ml', 'mtr']);

export function unitAllowsDecimals(unit: ItemUnit): boolean {
  return DECIMAL_UNITS.has(unit);
}

/**
 * Converts quantity input (e.g., "1.25") into integer milli-units (1250).
 */
export function qtyToMilliUnits(input: string | number, unit: ItemUnit = 'kg'): number {
  const num = typeof input === 'number' ? input : Number(String(input).trim());
  if (!Number.isFinite(num)) throw new Error('Invalid quantity');
  const milli = Math.round(num * 1000);
  if (milli < 0) throw new Error('Quantity cannot be negative');
  if (!unitAllowsDecimals(unit) && milli % 1000 !== 0) {
    throw new Error(`Unit "${unit}" only supports whole numbers`);
  }
  return milli;
}

export function milliUnitsToNumber(milli: number): number {
  return Math.round(milli) / 1000;
}

export function formatQty(milli: number, unit?: ItemUnit): string {
  const val = Math.round(milli) / 1000;
  const formatted = Number.isInteger(val) ? String(val) : val.toFixed(3).replace(/\.?0+$/, '');
  return unit ? `${formatted} ${unit}` : formatted;
}
