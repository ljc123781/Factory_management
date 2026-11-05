import { createHash } from 'node:crypto';

/**
 * Deterministic JSON serialization used for idempotency hashes.
 *
 * Object keys are sorted recursively; arrays keep their order. Unlike
 * JSON.stringify, `undefined` object properties are dropped and `undefined`
 * array elements become `null`, so a request cannot change its meaning just
 * because a client re-serialized it with a different key order.
 */
export function canonicalize(value: unknown): string {
  const seen = new WeakSet<object>();

  function walk(current: unknown): string {
    if (current === null) return 'null';

    switch (typeof current) {
      case 'string':
        return JSON.stringify(current);
      case 'number':
        if (!Number.isFinite(current)) {
          throw new TypeError('canonicalize: numbers must be finite');
        }
        // JSON.stringify(-0) === "0"; keep that so -0 and 0 agree.
        return JSON.stringify(current);
      case 'boolean':
        return current ? 'true' : 'false';
      case 'bigint':
        throw new TypeError('canonicalize: bigint is not supported');
      case 'undefined':
      case 'function':
      case 'symbol':
        throw new TypeError(`canonicalize: unsupported type ${typeof current}`);
      case 'object':
        break;
      default:
        throw new TypeError(`canonicalize: unsupported type ${typeof current}`);
    }

    if (current instanceof Date) {
      return JSON.stringify(current.toISOString());
    }

    if (seen.has(current)) {
      throw new TypeError('canonicalize: circular reference');
    }
    seen.add(current);

    let serialized: string;
    if (Array.isArray(current)) {
      serialized = `[${current.map((item) => (item === undefined ? 'null' : walk(item))).join(',')}]`;
    } else {
      const record = current as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
      serialized = `{${keys.map((key) => `${JSON.stringify(key)}:${walk(record[key])}`).join(',')}}`;
    }

    seen.delete(current);
    return serialized;
  }

  return walk(value);
}

export function hashPayload(value: unknown): string {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}
