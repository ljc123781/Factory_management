/**
 * Money helpers. All amounts are integer cents (RMB), never floating point.
 *
 * Prefer passing strings at API boundaries ("19.99"): numbers with more than
 * two decimal places are rejected rather than silently rounded, because
 * 1.005 * 100 !== 100.5 in IEEE-754 arithmetic.
 */

const YUAN_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/;

/** PostgreSQL/Prisma `Int` is signed 32-bit. */
export const DB_INT_MAX = 2_147_483_647;

/**
 * A line quantity is capped at one million pieces. Combined with the 32-bit
 * price ceiling below this keeps `quantity * unitPriceCents` inside
 * Number.MAX_SAFE_INTEGER (1e6 * 2,147,483,647 < 9e15).
 */
export const MAX_LINE_QUANTITY = 1_000_000;

export const MAX_UNIT_PRICE_CENTS = DB_INT_MAX;

export class MoneyRangeError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyRangeError';
  }
}

export function assertIntegerCents(value: number, label = 'cents'): void {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyRangeError(`${label} must be a safe integer number of cents`);
  }
}

/** Parse a yuan amount into integer cents. Throws on malformed or unsafe input. */
export function yuanToCents(input: string | number): number {
  let text: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new RangeError('amount must be a finite number');
    }
    text = String(input);
  } else if (typeof input === 'string') {
    text = input;
  } else {
    throw new TypeError('amount must be a string or number');
  }

  const match = YUAN_PATTERN.exec(text.trim());
  if (!match) {
    throw new RangeError(`invalid yuan amount: "${String(input)}" (expected e.g. "19.99")`);
  }

  const [, sign, integerPart, fractionPart = ''] = match;
  if (integerPart === undefined) {
    throw new RangeError(`invalid yuan amount: "${String(input)}"`);
  }

  const cents = Number(integerPart) * 100 + Number(fractionPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) {
    throw new MoneyRangeError('amount is too large to represent as integer cents');
  }

  return sign === '-' ? -cents : cents;
}

/** Format integer cents as "1,234.56" (no currency symbol, always two decimals). */
export function formatCents(cents: number): string {
  assertIntegerCents(cents);
  const negative = cents < 0;
  const absolute = Math.abs(cents);
  const yuan = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  const grouped = String(yuan).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${fraction}`;
}

/** Format integer cents as "¥1,234.56". */
export function formatYuan(cents: number): string {
  return `¥${formatCents(cents)}`;
}

/** Unit price (cents) times a non-negative integer quantity, with overflow checks. */
export function multiplyCents(unitCents: number, quantity: number): number {
  assertIntegerCents(unitCents);
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new MoneyRangeError('quantity must be a non-negative integer');
  }
  const total = unitCents * quantity;
  if (!Number.isSafeInteger(total)) {
    throw new MoneyRangeError('amount is too large to represent as integer cents');
  }
  return total;
}

/** Sum integer cents, rejecting any intermediate value outside the safe range. */
export function sumCents(values: readonly number[], label = 'amount'): number {
  let total = 0;
  for (const value of values) {
    assertIntegerCents(value, label);
    total += value;
    assertIntegerCents(total, label);
  }
  return total;
}

/** Gross margin in basis points (1 bp = 0.01%). Returns null when revenue <= 0. */
export function grossMarginBp(revenueCents: number, costCents: number): number | null {
  assertIntegerCents(revenueCents, 'revenueCents');
  assertIntegerCents(costCents, 'costCents');
  if (revenueCents <= 0) return null;
  return Math.round(((revenueCents - costCents) / revenueCents) * 10_000);
}
