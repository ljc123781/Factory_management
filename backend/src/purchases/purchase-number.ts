import type { Prisma } from '@prisma/client';
import { shanghaiDateKey } from '../orders/order-number.js';

export function formatPurchaseNo(dateKey: string, sequence: number): string {
  if (!/^\d{8}$/.test(dateKey)) throw new Error('invalid date key');
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error('invalid purchase sequence');
  }
  return `PO-${dateKey}-${String(sequence).padStart(4, '0')}`;
}

/**
 * Allocate a purchase display number in the same transaction as the insert.
 * The same daily counter table is used, keyed separately from sales orders.
 */
export async function nextPurchaseNo(
  tx: Prisma.TransactionClient,
  now: Date = new Date(),
): Promise<string> {
  const dateKey = shanghaiDateKey(now);
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO "SequenceCounter" ("key", "value", "updatedAt")
    VALUES (${`purchase:${dateKey}`}, 1, NOW())
    ON CONFLICT ("key") DO UPDATE
    SET "value" = "SequenceCounter"."value" + 1, "updatedAt" = NOW()
    RETURNING "value"
  `;
  const sequence = rows[0]?.value;
  if (typeof sequence !== 'number') throw new Error('failed to allocate purchase number');
  return formatPurchaseNo(dateKey, sequence);
}
