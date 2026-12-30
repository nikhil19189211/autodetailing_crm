export interface CalculatedInvoice {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
}

export function calculateInvoiceTotals(
  items: { amount_cents: number }[],
  discountCents: number,
  taxCents: number,
): CalculatedInvoice {
  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.amount_cents)),
    0,
  );
  const safeDiscount = Math.max(0, Math.round(discountCents));
  const safeTax = Math.max(0, Math.round(taxCents));
  const totalCents = Math.max(0, subtotalCents - safeDiscount + safeTax);
  return {
    subtotalCents,
    discountCents: safeDiscount,
    taxCents: safeTax,
    totalCents,
  };
}

export function formatCents(cents: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}
