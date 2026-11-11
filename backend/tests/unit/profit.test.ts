import { describe, expect, it } from 'vitest';
import { computeProfit } from '../../src/orders/profit.js';

describe('computeProfit', () => {
  it('matches the A22 hand calculation exactly', () => {
    const profit = computeProfit({
      salesCents: 125_000,
      purchaseCents: 25_200,
      productionCents: 12_000,
    });
    expect(profit.grossProfitCents).toBe(87_800);
    expect(profit.grossMarginBasisPoints).toBe(7_024);
    expect(profit.grossMarginPercent).toBe(70.24);
  });

  it('keeps integer cents without floating tails', () => {
    const profit = computeProfit({ salesCents: 1, purchaseCents: 0, productionCents: 0 });
    expect(profit.grossProfitCents).toBe(1);
    expect(profit.grossMarginBasisPoints).toBe(10_000);
    expect(profit.grossMarginPercent).toBe(100);
  });

  it('returns a zero margin when sales are zero, not NaN', () => {
    const profit = computeProfit({ salesCents: 0, purchaseCents: 500, productionCents: 0 });
    expect(profit.grossProfitCents).toBe(-500);
    expect(profit.grossMarginBasisPoints).toBe(0);
    expect(profit.grossMarginPercent).toBe(0);
  });

  it('does not clamp a negative profit or its margin', () => {
    const profit = computeProfit({ salesCents: 100_000, purchaseCents: 110_000, productionCents: 0 });
    expect(profit.grossProfitCents).toBe(-10_000);
    expect(profit.grossMarginBasisPoints).toBe(-1_000);
    expect(profit.grossMarginPercent).toBe(-10);
  });
});
