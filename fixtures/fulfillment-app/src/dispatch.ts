export interface Order { id: string; ready: boolean }

// Planted bug: the fallback has the wrong type.
export function dispatchId(order: Order | undefined): string {
  return order?.id ?? 0;
}

export function readyOrders(orders: Order[]): Order[] {
  return orders.filter(order => order.ready);
}
