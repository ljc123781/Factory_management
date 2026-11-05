import { describe, expect, it } from 'vitest';
import { canonicalize } from '../../src/common/json.js';
import {
  hashIdempotentRequest,
  normalizeIdempotencyKey,
  normalizeScope,
} from '../../src/common/idempotency.js';

describe('canonicalize', () => {
  it('ignores object key order at every depth', () => {
    expect(canonicalize({ b: 2, a: 1, nested: { z: true, y: null } })).toBe(
      canonicalize({ nested: { y: null, z: true }, a: 1, b: 2 }),
    );
  });

  it('keeps array order significant', () => {
    expect(canonicalize([1, 2, 3])).not.toBe(canonicalize([3, 2, 1]));
  });

  it('drops undefined object properties and normalizes undefined array items', () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalize([1, undefined, 2])).toBe('[1,null,2]');
  });

  it('escapes strings and supports dates', () => {
    expect(canonicalize({ text: 'a"b\n' })).toBe('{"text":"a\\"b\\n"}');
    expect(canonicalize(new Date('2026-11-05T00:00:00.000Z'))).toBe('"2026-11-05T00:00:00.000Z"');
  });

  it('rejects values that cannot be hashed deterministically', () => {
    expect(() => canonicalize(Number.NaN)).toThrow();
    expect(() => canonicalize(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => canonicalize(10n)).toThrow();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => canonicalize(circular)).toThrow(/circular/);
  });
});

describe('hashIdempotentRequest', () => {
  it('is stable across key order but changes with resource id or body', () => {
    const base = hashIdempotentRequest({ scope: 'orders', body: { a: 1, b: 2 } });
    expect(hashIdempotentRequest({ scope: 'orders', body: { b: 2, a: 1 } })).toBe(base);

    expect(hashIdempotentRequest({ scope: 'orders', resourceId: 'o-1', body: { a: 1, b: 2 } })).not.toBe(base);
    expect(hashIdempotentRequest({ scope: 'orders', body: { a: 1, b: 3 } })).not.toBe(base);
    expect(hashIdempotentRequest({ scope: 'arrivals', body: { a: 1, b: 2 } })).not.toBe(base);
  });

  it('returns a hex sha256', () => {
    expect(hashIdempotentRequest({ scope: 'orders', body: {} })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('normalizeIdempotencyKey', () => {
  it('accepts visible ASCII and trims surrounding spaces', () => {
    expect(normalizeIdempotencyKey('  key-123.abc  ')).toBe('key-123.abc');
  });

  it('rejects empty, whitespace, control characters and overlong keys', () => {
    for (const key of ['', '   ', 'has space', 'line\nbreak', 'x'.repeat(201)]) {
      expect(() => normalizeIdempotencyKey(key)).toThrow(/幂等键/);
    }
  });
});

describe('normalizeScope', () => {
  it('accepts route-like scopes and rejects invalid ones', () => {
    expect(normalizeScope('POST:/api/v1/orders')).toBe('POST:/api/v1/orders');
    expect(() => normalizeScope('bad scope')).toThrow(/scope/);
  });
});
