import { describe, expect, it } from 'vitest';
import {
  MAX_LINE_QUANTITY,
  MAX_UNIT_PRICE_CENTS,
  MoneyRangeError,
  formatCents,
  formatYuan,
  grossMarginBp,
  multiplyCents,
  sumCents,
  yuanToCents,
} from '../../src/common/money.js';

describe('yuanToCents', () => {
  it('parses whole and fractional yuan exactly', () => {
    expect(yuanToCents('0')).toBe(0);
    expect(yuanToCents('0.1')).toBe(10);
    expect(yuanToCents('19.99')).toBe(1999);
    expect(yuanToCents('1234.5')).toBe(123450);
    expect(yuanToCents(' 12.34 ')).toBe(1234);
    expect(yuanToCents('+1.20')).toBe(120);
    expect(yuanToCents('-2.5')).toBe(-250);
  });

  it('accepts numbers that have an exact two-decimal representation', () => {
    expect(yuanToCents(19.99)).toBe(1999);
    expect(yuanToCents(0.1)).toBe(10);
  });

  it('rejects ambiguous or malformed amounts instead of rounding', () => {
    expect(() => yuanToCents('1.005')).toThrow();
    expect(() => yuanToCents(1.005)).toThrow();
    expect(() => yuanToCents('1,234.56')).toThrow();
    expect(() => yuanToCents('')).toThrow();
    expect(() => yuanToCents('abc')).toThrow();
    expect(() => yuanToCents('-')).toThrow();
    expect(() => yuanToCents(Number.NaN)).toThrow();
    expect(() => yuanToCents(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => yuanToCents('999999999999999999')).toThrow();
  });
});

describe('formatCents', () => {
  it('formats cents with grouping and two decimals', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(5)).toBe('0.05');
    expect(formatCents(1999)).toBe('19.99');
    expect(formatCents(123456789)).toBe('1,234,567.89');
    expect(formatCents(-123456)).toBe('-1,234.56');
    expect(formatYuan(1999)).toBe('¥19.99');
  });

  it('rejects non-integer cents', () => {
    expect(() => formatCents(1.5)).toThrow();
    expect(() => formatCents(Number.NaN)).toThrow();
  });
});

describe('arithmetic', () => {
  it('multiplies unit price by quantity and rejects overflow', () => {
    expect(multiplyCents(1999, 3)).toBe(5997);
    expect(multiplyCents(100, 0)).toBe(0);
    expect(() => multiplyCents(100, -1)).toThrow();
    expect(() => multiplyCents(100, 1.5)).toThrow();
    expect(() => multiplyCents(Number.MAX_SAFE_INTEGER, 2)).toThrow();
  });

  it('sums cents with safe-integer checks', () => {
    expect(sumCents([100, 250, 0])).toBe(350);
    expect(sumCents([])).toBe(0);
    expect(() => sumCents([Number.MAX_SAFE_INTEGER, 1])).toThrow(MoneyRangeError);
  });

  it('keeps the validated quantity and price ceilings safe when multiplied', () => {
    const total = multiplyCents(MAX_UNIT_PRICE_CENTS, MAX_LINE_QUANTITY);
    expect(Number.isSafeInteger(total)).toBe(true);
    expect(total).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it('computes gross margin in basis points', () => {
    expect(grossMarginBp(10_000, 8_000)).toBe(2_000);
    expect(grossMarginBp(10_000, 10_000)).toBe(0);
    expect(grossMarginBp(10_000, 12_000)).toBe(-2_000);
    expect(grossMarginBp(0, 100)).toBeNull();
    expect(grossMarginBp(3, 2)).toBe(3_333);
  });
});
