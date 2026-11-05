import { describe, expect, it } from 'vitest';
import {
  COST_FIELDS,
  assertNoFields,
  projectFields,
  projectForRole,
  projectList,
} from '../../src/auth/projection.js';

const task = {
  id: 'task-1',
  orderNo: 'SO-001',
  productName: '支架',
  quantity: 100,
  purchasePriceCents: 25200,
  salePriceCents: 125000,
  profitCents: 87800,
  unitPriceVisible: false,
  processPriceCents: 120,
  item: { id: 'item-1', saleUnitPriceCents: 1250, name: '支架' },
};

describe('projectFields', () => {
  it('keeps only allowlisted keys and leaves the source untouched', () => {
    const result = projectFields(task, ['id', 'orderNo', 'quantity']);
    expect(result).toEqual({ id: 'task-1', orderNo: 'SO-001', quantity: 100 });
    expect(task.salePriceCents).toBe(125000);
  });

  it('preserves falsy values but omits missing optional keys', () => {
    const result = projectFields({ id: 'x', active: false, count: 0, note: null }, [
      'id',
      'active',
      'count',
      'note',
      'missing',
    ]);
    expect(result).toEqual({ id: 'x', active: false, count: 0, note: null });
    expect(Object.prototype.hasOwnProperty.call(result, 'missing')).toBe(false);
  });

  it('projects a list', () => {
    expect(projectList([{ id: 'a', price: 1 }, { id: 'b', price: 2 }], ['id'])).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('does not copy inherited properties', () => {
    const source = Object.create({ inherited: 'nope' }) as Record<string, unknown>;
    source.own = 'yes';
    expect(projectFields(source, ['inherited', 'own'])).toEqual({ own: 'yes' });
  });
});

describe('assertNoFields', () => {
  it('accepts a clean allowlisted payload', () => {
    const clean = {
      ...projectFields(task, ['id', 'orderNo', 'quantity']),
      item: projectFields(task.item, ['id', 'name']),
    };
    expect(() => assertNoFields(clean, COST_FIELDS)).not.toThrow();
  });

  it('rejects a top-level cost field and names its path', () => {
    expect(() => assertNoFields({ id: 'x', salePriceCents: 125000 }, COST_FIELDS)).toThrow(
      /forbidden field "salePriceCents" at \$\.salePriceCents/,
    );
  });

  it('finds nested and array elements', () => {
    const payload = { id: 'x', items: [{ id: 'i', nested: { profitCents: 1 } }] };
    expect(() => assertNoFields(payload, COST_FIELDS)).toThrow(/\$\.items\[0\]\.nested\.profitCents/);
  });

  it('ignores dates, buffers and repeated object references', () => {
    const shared = { id: 'x' };
    const payload = { at: new Date(0), buf: Buffer.from('x'), a: shared, b: shared };
    expect(() => assertNoFields(payload, COST_FIELDS)).not.toThrow();
  });
});

describe('projectForRole', () => {
  it('rejects an allowlist that accidentally includes a cost field', () => {
    expect(() => projectForRole(task, ['id', 'profitCents'])).toThrow(/forbidden field "profitCents"/);
  });

  it('allows an explicitly permitted process price', () => {
    const result = projectForRole(
      task,
      ['id', 'orderNo', 'processPriceCents'],
      COST_FIELDS.filter((field) => field !== 'processPriceCents'),
    );
    expect(result).toEqual({ id: 'task-1', orderNo: 'SO-001', processPriceCents: 120 });
  });
});
