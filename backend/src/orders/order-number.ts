import type { Prisma } from '@prisma/client';

const SHANGHAI_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Business dates are Beijing calendar dates. Using the server's local timezone
 * would produce 0001-style boundaries that differ between machines.
 */
export function shanghaiDateKey(now: Date = new Date()): string {
  const parts = SHANGHAI_DATE.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes): string => {
    const part = parts.find((candidate) => candidate.type === type);
    if (!part) throw new Error(`missing date part: ${type}`);
    return part.value;
  };
  return `${value('year')}${value('month')}${value('day')}`;
}

export function formatOrderNo(dateKey: string, sequence: number): string {
  if (!/^\d{8}$/.test(dateKey)) throw new Error('invalid date key');
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('invalid order sequence');
  return `ORD-${dateKey}-${String(sequence).padStart(4, '0')}`;
}

/**
 * Allocate the next display number for the Beijing business day.
 *
 * Call this inside the same transaction that inserts the order: the UPSERT's
 * row lock serialises concurrent callers, and a rollback also rolls back the
 * counter increment (leaving a gap is acceptable, a duplicate is not).
 */
export async function nextOrderNo(
  tx: Prisma.TransactionClient,
  now: Date = new Date(),
): Promise<string> {
  const dateKey = shanghaiDateKey(now);
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO "SequenceCounter" ("key", "value", "updatedAt")
    VALUES (${`order:${dateKey}`}, 1, NOW())
    ON CONFLICT ("key") DO UPDATE
    SET "value" = "SequenceCounter"."value" + 1, "updatedAt" = NOW()
    RETURNING "value"
  `;
  const sequence = rows[0]?.value;
  if (typeof sequence !== 'number') throw new Error('failed to allocate order number');
  return formatOrderNo(dateKey, sequence);
}
