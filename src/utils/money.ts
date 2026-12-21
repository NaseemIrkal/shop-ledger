import type { TaxMode } from '../types/domain';

export const MAX_PAISE = 100_000_000_00; // ₹100 Crore safety cap per entry

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/**
 * Formats integer paise to Indian Rupee string (e.g., ₹1,23,456.78).
 */
export function formatINR(paise: number, omitZeroDecimals = false): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  if (omitZeroDecimals && safe % 100 === 0) {
    return inrWholeFormatter.format(safe / 100);
  }
  return inrFormatter.format(safe / 100);
}

/**
 * Converts a user-entered rupee string/number to integer paise.
 * Throws if invalid or negative when allowNegative is false.
 */
export function rupeesToPaise(
  input: string | number,
  options: { allowNegative?: boolean; maxPaise?: number } = {}
): number {
  const { allowNegative = false, maxPaise = MAX_PAISE } = options;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error('Invalid amount');
    const paise = Math.round(input * 100);
    if (!allowNegative && paise < 0) throw new Error('Amount cannot be negative');
    if (Math.abs(paise) > maxPaise) throw new Error('Amount exceeds maximum allowed limit');
    return paise;
  }

  const trimmed = input.trim().replace(/,/g, '');
  if (!trimmed) return 0;
  if (!/^-?\d+(\.\d{1,4})?$/.test(trimmed)) {
    throw new Error(`Invalid rupee amount: "${input}"`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) throw new Error('Invalid amount');
  const paise = Math.round(num * 100);
  if (!allowNegative && paise < 0) throw new Error('Amount cannot be negative');
  if (Math.abs(paise) > maxPaise) throw new Error('Amount exceeds maximum allowed limit');
  return paise;
}

export function paiseToRupeesString(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  return (safe / 100).toFixed(2);
}

export interface LineCalcInput {
  qtyMilliUnits: number;
  unitPricePaise: number;
  unitCostPaise: number;
  taxPercent: number;
  taxMode: TaxMode;
}

export interface LineCalcResult {
  lineSubtotalPaise: number; // taxable base (ex-tax)
  taxAmountPaise: number;
  lineTotalPaise: number; // subtotal + tax
  lineCostPaise: number;
}

/**
 * Pure integer-paise line calculation.
 */
export function calculateLineAmounts(input: LineCalcInput): LineCalcResult {
  const { qtyMilliUnits, unitPricePaise, unitCostPaise, taxPercent, taxMode } = input;
  if (qtyMilliUnits <= 0) throw new Error('Quantity must be greater than zero');
  if (unitPricePaise < 0 || unitCostPaise < 0) throw new Error('Prices cannot be negative');
  if (taxPercent < 0 || taxPercent > 100) throw new Error('Tax % must be between 0 and 100');

  const grossAtRate = Math.round((qtyMilliUnits * unitPricePaise) / 1000);
  const lineCostPaise = Math.round((qtyMilliUnits * unitCostPaise) / 1000);

  if (taxPercent === 0) {
    return {
      lineSubtotalPaise: grossAtRate,
      taxAmountPaise: 0,
      lineTotalPaise: grossAtRate,
      lineCostPaise,
    };
  }

  if (taxMode === 'exclusive') {
    const lineSubtotalPaise = grossAtRate;
    const taxAmountPaise = Math.round((lineSubtotalPaise * taxPercent) / 100);
    return {
      lineSubtotalPaise,
      taxAmountPaise,
      lineTotalPaise: lineSubtotalPaise + taxAmountPaise,
      lineCostPaise,
    };
  }

  // Inclusive: selling price already includes GST
  const lineTotalPaise = grossAtRate;
  const lineSubtotalPaise = Math.round((lineTotalPaise * 100) / (100 + taxPercent));
  const taxAmountPaise = lineTotalPaise - lineSubtotalPaise;
  return {
    lineSubtotalPaise,
    taxAmountPaise,
    lineTotalPaise,
    lineCostPaise,
  };
}

export interface BillTotalsInput {
  lines: LineCalcResult[];
  discountType: 'flat' | 'percent';
  discountValue: number; // if percent: 0..100 (e.g., 10 for 10%); if flat: integer paise
  enableAutoRounding: boolean;
}

export interface BillTotalsResult {
  subtotalPaise: number;
  taxTotalPaise: number;
  discountPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  totalCostPaise: number;
}

/**
 * Computes bill-level totals in integer paise.
 * Discount applies to gross bill total; tax is adjusted proportionally only if % discount,
 * or flat cash discount reduces grand total cleanly without negative totals.
 */
export function calculateBillTotals(input: BillTotalsInput): BillTotalsResult {
  const subtotalPaise = input.lines.reduce((sum, l) => sum + l.lineSubtotalPaise, 0);
  const rawTaxPaise = input.lines.reduce((sum, l) => sum + l.taxAmountPaise, 0);
  const totalCostPaise = input.lines.reduce((sum, l) => sum + l.lineCostPaise, 0);
  const preDiscountGross = subtotalPaise + rawTaxPaise;

  let discountPaise = 0;
  if (input.discountType === 'percent') {
    if (input.discountValue < 0 || input.discountValue > 100) {
      throw new Error('Discount % must be between 0 and 100');
    }
    discountPaise = Math.round((preDiscountGross * input.discountValue) / 100);
  } else {
    if (input.discountValue < 0) {
      throw new Error('Discount cannot be negative');
    }
    discountPaise = Math.min(Math.round(input.discountValue), preDiscountGross);
  }

  // Proportionally scale tax when discount is given so GST stays accurate
  const ratio = preDiscountGross > 0 ? (preDiscountGross - discountPaise) / preDiscountGross : 1;
  const taxTotalPaise = Math.round(rawTaxPaise * ratio);

  const rawGrandTotal = Math.max(0, preDiscountGross - discountPaise);
  let roundOffPaise = 0;
  let grandTotalPaise = rawGrandTotal;

  if (input.enableAutoRounding) {
    const roundedRupeesPaise = Math.round(rawGrandTotal / 100) * 100;
    roundOffPaise = roundedRupeesPaise - rawGrandTotal;
    grandTotalPaise = roundedRupeesPaise;
  }

  return {
    subtotalPaise,
    taxTotalPaise,
    discountPaise,
    roundOffPaise,
    grandTotalPaise,
    totalCostPaise,
  };
}
