export function isLowStock(item: { quantity: number; low_stock_threshold: number }): boolean {
  return item.low_stock_threshold > 0 && item.quantity < item.low_stock_threshold;
}

export function formatQty(qty: number): string {
  return String(Math.round(qty * 100) / 100);
}
