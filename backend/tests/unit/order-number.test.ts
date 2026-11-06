import { describe, expect, it } from 'vitest';
import { formatOrderNo, shanghaiDateKey } from '../../src/orders/order-number.js';

describe('order number formatting', () => {
  it('uses the Beijing calendar day at the UTC boundary', () => {
    expect(shanghaiDateKey(new Date('2026-11-05T15:59:59.000Z'))).toBe('20261105');
    expect(shanghaiDateKey(new Date('2026-11-05T16:00:00.000Z'))).toBe('20261106');
  });

  it('pads the daily sequence to four digits', () => {
    expect(formatOrderNo('20261106', 1)).toBe('ORD-20261106-0001');
    expect(formatOrderNo('20261106', 42)).toBe('ORD-20261106-0042');
    expect(formatOrderNo('20261106', 12345)).toBe('ORD-20261106-12345');
  });

  it('rejects malformed date keys and sequences', () => {
    expect(() => formatOrderNo('2026-11-06', 1)).toThrow('invalid date key');
    expect(() => formatOrderNo('20261106', 0)).toThrow('invalid order sequence');
    expect(() => formatOrderNo('20261106', 1.5)).toThrow('invalid order sequence');
  });
});
