export interface ProfitInput {
  salesCents: number;
  purchaseCents: number;
  productionCents: number;
}

export interface ProfitResult extends ProfitInput {
  grossProfitCents: number;
  /** Percent with two decimals, expressed in basis points (70.24% => 7024). */
  grossMarginBasisPoints: number;
  grossMarginPercent: number;
}

/**
 * Gross profit is an order-level estimate, not a financial statement.
 * All money stays in integer cents; the only rounding is the margin, which is
 * stored as basis points so 70.24% never becomes 70.23999999999999.
 */
export function computeProfit(input: ProfitInput): ProfitResult {
  const salesCents = Math.trunc(input.salesCents);
  const purchaseCents = Math.trunc(input.purchaseCents);
  const productionCents = Math.trunc(input.productionCents);
  const grossProfitCents = salesCents - purchaseCents - productionCents;
  const grossMarginBasisPoints =
    salesCents === 0 ? 0 : Math.round((grossProfitCents * 10_000) / salesCents);

  return {
    salesCents,
    purchaseCents,
    productionCents,
    grossProfitCents,
    grossMarginBasisPoints,
    grossMarginPercent: grossMarginBasisPoints / 100,
  };
}
