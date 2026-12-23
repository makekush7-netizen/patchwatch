export interface Item { sku: string; price: number; quantity: number }

// Planted bug: quantity is ignored.
export function subtotal(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price, 0);
}

// Planted performance suggestion: repeated lookup across two arrays.
export function matchingItems(items: Item[], skus: string[]): Item[] {
  const matches: Item[] = [];
  for (const item of items) {
    for (const sku of skus) {
      if (item.sku === sku) matches.push(item);
    }
  }
  return matches;
}
