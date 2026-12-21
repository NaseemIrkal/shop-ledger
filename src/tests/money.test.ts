import { describe, expect, it } from 'vitest';
import {
  calculateBillTotals,
  calculateLineAmounts,
  formatINR,
  rupeesToPaise,
} from '../utils/money';
import { formatQty, qtyToMilliUnits } from '../utils/quantity';

describe('Money & Quantity Utilities (Integer Paise)', () => {
  it('converts rupees to exact integer paise without floating point drift', () => {
    expect(rupeesToPaise('19.99')).toBe(1999);
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise('1,25,000.50')).toBe(12500050);
    expect(() => rupeesToPaise('-5')).toThrow();
    expect(() => rupeesToPaise('abc')).toThrow();
  });

  it('formats INR with Indian comma grouping', () => {
    expect(formatINR(12345678)).toBe('₹1,23,456.78');
    expect(formatINR(50000, true)).toBe('₹500');
  });

  it('calculates GST exclusive and inclusive line totals accurately', () => {
    const excl = calculateLineAmounts({
      qtyMilliUnits: 2000, // 2 units
      unitPricePaise: 10000, // ₹100
      unitCostPaise: 7500, // ₹75
      taxPercent: 18,
      taxMode: 'exclusive',
    });
    expect(excl.lineSubtotalPaise).toBe(20000);
    expect(excl.taxAmountPaise).toBe(3600);
    expect(excl.lineTotalPaise).toBe(23600);
    expect(excl.lineCostPaise).toBe(15000);

    const incl = calculateLineAmounts({
      qtyMilliUnits: 1000,
      unitPricePaise: 11800, // ₹118 incl 18% GST
      unitCostPaise: 8000,
      taxPercent: 18,
      taxMode: 'inclusive',
    });
    expect(incl.lineTotalPaise).toBe(11800);
    expect(incl.lineSubtotalPaise).toBe(10000);
    expect(incl.taxAmountPaise).toBe(1800);
  });

  it('calculates bill discount and auto round-off to nearest rupee', () => {
    const line = calculateLineAmounts({
      qtyMilliUnits: 1500, // 1.5 kg
      unitPricePaise: 10300, // ₹103/kg
      unitCostPaise: 8000,
      taxPercent: 5,
      taxMode: 'exclusive',
    });
    const totals = calculateBillTotals({
      lines: [line],
      discountType: 'flat',
      discountValue: 100, // ₹1 flat discount
      enableAutoRounding: true,
    });
    expect(totals.grandTotalPaise % 100).toBe(0);
  });

  it('enforces unit precision rules for milli-units', () => {
    expect(qtyToMilliUnits('2.5', 'kg')).toBe(2500);
    expect(formatQty(2500, 'kg')).toBe('2.5 kg');
    expect(() => qtyToMilliUnits('1.5', 'pcs')).toThrow();
    expect(qtyToMilliUnits('3', 'pcs')).toBe(3000);
  });
});
