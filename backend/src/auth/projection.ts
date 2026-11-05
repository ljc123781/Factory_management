/**
 * Field-level authorization helpers.
 *
 * Security rule from the architecture spec: serialize with an explicit
 * allowlist, never by recursively deleting a few known-bad names. A denylist
 * silently leaks every new price column somebody adds later; an allowlist fails
 * closed. `assertNoFields` is defence in depth for the cases where an allowlist
 * is built conditionally (for example the per-task "unit price visible" switch).
 */

/** Monetary / margin fields that site roles must not receive. */
export const COST_FIELDS = [
  'purchasePriceCents',
  'purchaseUnitPriceCents',
  'salePriceCents',
  'saleUnitPriceCents',
  'unitPriceCents',
  'processPriceCents',
  'costCents',
  'totalCostCents',
  'profitCents',
  'grossMarginBp',
] as const;

export type CostField = (typeof COST_FIELDS)[number];

/**
 * Copy only the allowed keys that actually exist on the source object.
 * Missing optional fields stay absent instead of becoming `undefined`, so the
 * JSON body matches the declared contract.
 */
export function projectFields<T extends object>(source: T, allowed: readonly string[]): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      result[key] = (source as Record<string, unknown>)[key];
    }
  }
  return result as Partial<T>;
}

/** Same as `projectFields`, for a list of rows. */
export function projectList<T extends object>(source: readonly T[], allowed: readonly string[]): Array<Partial<T>> {
  return source.map((row) => projectFields(row, allowed));
}

/**
 * Throw when any object in the payload (including nested arrays/objects) has a
 * forbidden key. This is a programming-error check: leaking a price is a bug,
 * so we want a 500 in tests rather than a quietly wrong 200 in production.
 */
export function assertNoFields(
  value: unknown,
  forbiddenKeys: readonly string[],
  path = '$',
  seen: WeakSet<object> = new WeakSet(),
): void {
  if (value === null || typeof value !== 'object') return;
  if (value instanceof Date || Buffer.isBuffer(value)) return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoFields(item, forbiddenKeys, `${path}[${index}]`, seen));
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKeys.includes(key)) {
      throw new Error(`forbidden field "${key}" at ${path}.${key}`);
    }
    assertNoFields(child, forbiddenKeys, `${path}.${key}`, seen);
  }
}

/**
 * Project with an allowlist and immediately verify that no forbidden field
 * slipped into the allowlist. Use for conditional field sets (for example a
 * production task whose process price may be shown only when its switch is on).
 */
export function projectForRole<T extends object>(
  source: T,
  allowed: readonly string[],
  forbiddenKeys: readonly string[] = COST_FIELDS,
): Partial<T> {
  const projected = projectFields(source, allowed);
  assertNoFields(projected, forbiddenKeys);
  return projected;
}
